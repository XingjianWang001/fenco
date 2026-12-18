import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DISCONNECT_GRACE_MS, TURN_TIMEOUT_MS } from '@fenco/shared';
import type { Turn } from '@fenco/engine';
import { Room, type RoomOptions } from './room.ts';

const hooks = () => ({ onChange: vi.fn(), onEmpty: vi.fn(), onRemoved: vi.fn() });
const rooms: Room[] = [];
const newRoom = (h = hooks(), options: RoomOptions = {}) => {
  const r = new Room('ABC123', h, { computerDelayMs: 100, random: () => 0, ...options });
  rooms.push(r);
  return r;
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  for (const r of rooms.splice(0)) r.dispose();
  vi.useRealTimers();
});

describe('Room', () => {
  it('starts a two-player game with the host to move first', () => {
    const room = newRoom();
    const a = room.addHuman('Ann', 's1');
    room.addHuman('Bo', 's2');
    room.start(a.id);
    const v = room.view();
    expect(v.game?.size).toBe(9);
    expect(v.seats.map((s) => s.name)).toEqual(['Ann', 'Bo']);
    expect(v.remainingMs).toBe(TURN_TIMEOUT_MS);
  });

  it('refuses a start by a guest and with one player', () => {
    const room = newRoom();
    const a = room.addHuman('Ann', 's1');
    expect(() => room.start(a.id)).toThrow('minimumPlayers');
    const b = room.addHuman('Bo', 's2');
    expect(() => room.start(b.id)).toThrow('hostOnly');
  });

  it('plays a turn for a human whose clock runs out, then counts down the next', () => {
    const room = newRoom();
    const a = room.addHuman('Ann', 's1');
    room.addHuman('Bo', 's2');
    room.start(a.id);
    vi.advanceTimersByTime(TURN_TIMEOUT_MS);
    const g = room.view().game!;
    expect(g.turn).toBe(1);
    expect(g.turns).toBe(1);
    expect(room.view().remainingMs).toBe(TURN_TIMEOUT_MS);
  });

  it('uses hard strategy for computers only, even in a hard room', () => {
    const room = newRoom();
    room.startSolo('s1', 2, { mode: 'opposite', difficulty: 'hard' });
    room.game!.pawns = [{ x: 4, y: 8 }, { x: 4, y: 6 }];
    vi.advanceTimersByTime(TURN_TIMEOUT_MS);
    expect(room.game!.pawns[0]).toEqual({ x: 4, y: 7 }); // normal timeout allows the jump
    vi.advanceTimersByTime(100);
    expect(room.game!.winner).toBe(1);
  });

  it('uses the selected strategy for a computer in the lobby', () => {
    const room = newRoom();
    const host = room.addHuman('Ann', 's1');
    room.addComputer(host.id);
    room.setOptions(host.id, { mode: 'opposite', difficulty: 'hard' });
    room.start(host.id);
    room.game!.pawns = [{ x: 4, y: 3 }, { x: 4, y: 0 }];
    room.playTurn(host.id, { type: 'move', to: { x: 4, y: 2 } });
    vi.advanceTimersByTime(100);
    expect(room.game!.turn).toBe(0);
    expect(room.game!.pawns[1]).not.toEqual({ x: 4, y: 1 }); // the normal strategy would hand seat 0 a winning jump
  });

  it('plays what a hard computer thought only once the delay is up, with the game so far', async () => {
    let answer: (turn: Turn) => void = () => {};
    const think = vi.fn(() => new Promise<Turn>((resolve) => { answer = resolve; }));
    const room = newRoom(hooks(), { think });
    const host = room.addHuman('Ann', 's1');
    room.addComputer(host.id);
    room.setOptions(host.id, { mode: 'opposite', difficulty: 'hard' });
    room.start(host.id);
    room.playTurn(host.id, { type: 'move', to: { x: 4, y: 7 } });
    expect(think).toHaveBeenCalledTimes(1);
    expect((think.mock.calls[0] as unknown[])[2]).toHaveLength(2); // the start and after the host's step
    answer({ type: 'move', to: { x: 4, y: 1 } });
    await vi.advanceTimersByTimeAsync(50);
    expect(room.game!.turn).toBe(1);
    await vi.advanceTimersByTimeAsync(50);
    expect(room.game!.pawns[1]).toEqual({ x: 4, y: 1 });
  });

  it('falls back to the normal strategy when a hard computer fails to think', async () => {
    const room = newRoom(hooks(), { think: () => Promise.reject(new Error('worker died')) });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const host = room.addHuman('Ann', 's1');
    room.addComputer(host.id);
    room.setOptions(host.id, { mode: 'opposite', difficulty: 'hard' });
    room.start(host.id);
    room.playTurn(host.id, { type: 'move', to: { x: 4, y: 7 } });
    await vi.advanceTimersByTimeAsync(100);
    expect(room.game!.turn).toBe(0);
  });

  it('lets computers move on their own after a short delay', () => {
    const room = newRoom();
    const me = room.startSolo('s1', 3, { mode: 'center' });
    expect(room.view().game?.size).toBe(11);
    room.playTurn(me.id, { type: 'move', to: { x: 5, y: 9 } });
    expect(room.view().game!.turn).toBe(1);
    vi.advanceTimersByTime(250);
    expect(room.view().game!.turn).toBe(0);
  });

  it('pauses a disconnected player\'s clock and forfeits them after the grace period', () => {
    const h = hooks();
    const room = newRoom(h);
    const a = room.addHuman('Ann', 's1');
    const b = room.addHuman('Bo', 's2');
    room.addHuman('Cy', 's3');
    room.start(a.id);
    vi.advanceTimersByTime(10_000);
    room.disconnect(a.id, 's1');
    expect(room.view().remainingMs).toBeNull();
    vi.advanceTimersByTime(DISCONNECT_GRACE_MS - 1);
    room.join('', 's1b', { id: a.id, secret: a.secret });
    expect(room.view().remainingMs).toBe(TURN_TIMEOUT_MS - 10_000);

    room.disconnect(b.id, 's2');
    vi.advanceTimersByTime(DISCONNECT_GRACE_MS);
    expect(h.onRemoved).toHaveBeenCalledWith(room, expect.objectContaining({ id: b.id }));
    expect(room.view().game!.pawns[1]).toBeNull();
    expect(room.view().game!.winner).toBeNull();
  });

  it('declares the last player standing the winner and keeps the score', () => {
    const room = newRoom();
    const a = room.addHuman('Ann', 's1');
    const b = room.addHuman('Bo', 's2');
    room.start(a.id);
    room.leave(b.id);
    expect(room.view().game!.winner).toBe(0);
    expect(room.view().players[0].score).toBe(1);
  });

  it('starts a rematch once every human asks, with the next seat moving first', () => {
    const room = newRoom();
    const a = room.addHuman('Ann', 's1');
    room.addComputer(a.id);
    room.start(a.id);
    room.game = { ...room.game!, winner: 1 }; // skip to the end of the game
    room.rematch(a.id);
    expect(room.view().gameNumber).toBe(2);
    expect(room.view().game!.turn).toBe(1);
  });

  it('forgets the room when its last human leaves', () => {
    const h = hooks();
    const room = newRoom(h);
    const a = room.addHuman('Ann', 's1');
    room.addComputer(a.id);
    room.leave(a.id);
    expect(h.onEmpty).toHaveBeenCalled();
  });

  it('refuses joining a solo room or a full one', () => {
    const solo = newRoom();
    solo.startSolo('s1', 2, { mode: 'opposite' });
    expect(() => solo.join('Eve', 's9')).toThrow('roomNotFound');
    const full = newRoom();
    const a = full.addHuman('A', 's1');
    for (let i = 0; i < 3; i++) full.addComputer(a.id);
    expect(() => full.join('Eve', 's9')).toThrow('roomFull');
  });
});
