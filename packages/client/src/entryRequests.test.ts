import { describe, expect, it } from 'vitest';
import type { ClientIntent } from '@fenco/shared';
import { createEntryRequests, type JoinIntent } from './entryRequests.ts';

const create = { type: 'createRoom', name: 'Ada' } as const;
const join = { type: 'joinRoom', name: 'Ada', roomCode: 'ABC123' } as const;
const rejoin = { type: 'joinRoom', name: '-', roomCode: 'DEF456', playerId: 'p', secret: 's' } as const;

function page(restoring = false) {
  let online = false;
  let busy = restoring;
  const sent: ClientIntent[] = [];
  const entry = createEntryRequests(restoring, (intent) => {
    if (online) sent.push(intent);
    return online;
  }, (value) => { busy = value; });
  return {
    entry, sent,
    get busy() { return busy; },
    connect(way: JoinIntent | null = null) { online = true; entry.connected(way); },
    drop() { online = false; return entry.disconnected(); },
  };
}

describe('entry requests', () => {
  it('holds a request made offline and sends it once on connecting', async () => {
    const p = page();
    await p.entry.submit(() => create);
    expect(p.busy).toBe(true);
    expect(p.sent).toEqual([]);
    p.connect();
    expect(p.sent).toEqual([create]);
    expect(p.busy).toBe(true);
  });

  it('forgets a held request on Back', async () => {
    const p = page();
    await p.entry.submit(() => create);
    p.entry.cancel();
    p.connect();
    expect(p.busy).toBe(false);
    expect(p.sent).toEqual([]);
  });

  it('takes one request at a time, and Back cannot recall one already sent', async () => {
    const p = page();
    p.connect();
    await Promise.all([p.entry.submit(async () => join), p.entry.submit(async () => create)]);
    p.entry.cancel();
    await p.entry.submit(() => create);
    expect(p.sent).toEqual([join]);
    expect(p.entry.finish()).toEqual({ restoring: false, roomCode: 'ABC123' });
    expect(p.busy).toBe(false);
  });

  it('ignores a nickname that arrives after Back', async () => {
    const p = page();
    p.connect();
    const old = p.entry.submit(async () => create);
    p.entry.cancel();
    await p.entry.submit(() => join);
    await old;
    expect(p.sent).toEqual([join]);
  });

  it('can be retried when building the request fails', async () => {
    const p = page();
    p.connect();
    await expect(p.entry.submit(async () => { throw new Error('no nickname'); })).rejects.toThrow('no nickname');
    expect(p.busy).toBe(false);
    await p.entry.submit(() => create);
    expect(p.sent).toEqual([create]);
  });

  it('lets the way back to your seat win, and does not send the held request afterwards', async () => {
    const p = page();
    await p.entry.submit(() => create);
    p.connect(rejoin);
    expect(p.entry.finish()).toEqual({ restoring: true, roomCode: null });
    p.connect();
    expect(p.sent).toEqual([rejoin]);
  });

  it('is busy from the start while a seat is waiting, whatever is tapped', async () => {
    const p = page(true);
    p.entry.cancel();
    await p.entry.submit(() => { throw new Error('should not ask'); });
    p.connect(rejoin);
    expect(p.drop()).toBe(false); // the next connection tries again
    p.connect(rejoin);
    expect(p.busy).toBe(true);
    expect(p.sent).toEqual([rejoin, rejoin]);
  });

  it('never replays a request that may have reached the server', async () => {
    const p = page();
    p.connect();
    await p.entry.submit(() => create);
    expect(p.drop()).toBe(true);
    expect(p.busy).toBe(false);
    p.connect();
    expect(p.sent).toEqual([create]);
  });
});
