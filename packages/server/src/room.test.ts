import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DISCONNECT_GRACE_MS, TURN_TIMEOUT_MS } from '@fenco/shared';
import { legalMoves, type Turn } from '@fenco/engine';
import { pickQuickJoinRoom, Room, type RoomHooks, type RoomOptions } from './room.ts';

const hooks = () => ({ onChange: vi.fn(), onEmpty: vi.fn(), onRemoved: vi.fn() });
const rooms: Room[] = [];
const newRoom = (h: RoomHooks = hooks(), options: RoomOptions = {}) => {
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

  it('tells the search which computer is playing', () => {
    const flags: Record<string, unknown> = {};
    for (const difficulty of ['hard', 'expert', 'alan'] as const) {
      const think = vi.fn(() => new Promise<Turn>(() => {}));
      const room = newRoom(hooks(), { think });
      const host = room.addHuman('Ann', 's1');
      room.addComputer(host.id);
      room.setOptions(host.id, { mode: 'opposite', difficulty });
      room.start(host.id);
      room.playTurn(host.id, { type: 'move', to: { x: 4, y: 7 } });
      expect(think).toHaveBeenCalledTimes(1);
      flags[difficulty] = (think.mock.calls[0] as unknown[])[3];
    }
    expect(flags).toEqual({ hard: 'hard', expert: 'expert', alan: 'alan' });
  });

  it('plays a two-player pick as hard once a room has three players, and keeps it hard', () => {
    for (const difficulty of ['expert', 'grace'] as const) {
      const solo = newRoom();
      solo.startSolo('s1', 3, { mode: 'opposite', difficulty });
      expect(solo.options.difficulty).toBe('hard');
    }

    const room = newRoom();
    const host = room.addHuman('Ann', 's1');
    room.addComputer(host.id);
    room.setOptions(host.id, { mode: 'opposite', difficulty: 'expert' });
    expect(room.options.difficulty).toBe('expert');
    const third = room.addHuman('Bo', 's2');
    expect(room.options.difficulty).toBe('hard');
    room.setOptions(host.id, { mode: 'opposite', difficulty: 'expert' });
    expect(room.options.difficulty).toBe('hard');
    room.removePlayer(host.id, third.id);
    expect(room.options.difficulty).toBe('hard');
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
    full.addHuman('A', 's1');
    for (const name of ['B', 'C', 'D']) full.addHuman(name, name);
    expect(() => full.join('Eve', 's9')).toThrow('roomFull');
  });
});

describe('open rooms and Quick Join', () => {
  const lobby = (open: boolean, ...names: string[]) => {
    const room = newRoom();
    room.open = open;
    for (const name of names) room.addHuman(name, `${name}-socket`);
    return room;
  };
  const offline = (room: Room, i: number) => room.disconnect(room.players[i].id, room.players[i].socketId);

  it('picks only open lobbies where someone is online and a human can still sit down', () => {
    const closed = lobby(false, 'Ann');
    const away = lobby(true, 'Ann');
    offline(away, 0);
    const full = lobby(true, 'A', 'B', 'C', 'D');
    const playing = lobby(true, 'Ann', 'Bo');
    playing.start(playing.hostId);
    const finished = lobby(true, 'Ann', 'Bo', 'Cy');
    finished.start(finished.hostId);
    finished.game = { ...finished.game!, winner: 0 };
    expect(pickQuickJoinRoom([closed, away, full, playing, finished])).toBeUndefined();

    const computers = lobby(true, 'Ann');
    for (let i = 0; i < 3; i++) computers.addComputer(computers.hostId);
    expect(pickQuickJoinRoom([closed, away, full, playing, finished, computers])).toBe(computers);
  });

  it('prefers the most humans, then the oldest, and never a room that removed them', () => {
    const one = lobby(true, 'A');
    one.addComputer(one.hostId);
    one.addComputer(one.hostId);
    const two = lobby(true, 'B', 'C');
    const twoLater = new Room('DEF456', hooks());
    twoLater.open = true;
    twoLater.addHuman('D', 's1');
    twoLater.addHuman('E', 's2');
    expect(pickQuickJoinRoom([one, two, twoLater])).toBe(two);
    expect(pickQuickJoinRoom([one, two, twoLater], new Set([two.code]))).toBe(twoLater);
  });

  it('lets only the host open or close the room, and tells the table', () => {
    const h = hooks();
    const room = newRoom(h);
    const a = room.addHuman('Ann', 's1');
    const b = room.addHuman('Bo', 's2');
    expect(room.view().open).toBe(false);
    h.onChange.mockClear();
    room.setOpen(a.id, true);
    expect(h.onChange).toHaveBeenCalledTimes(1);
    expect(room.view().open).toBe(true);
    expect(pickQuickJoinRoom([room])).toBe(room);
    expect(() => room.setOpen(b.id, false)).toThrow('hostOnly');
    room.start(a.id);
    expect(() => room.setOpen(a.id, false)).toThrow('gameAlreadyStarted');
  });

  it('gives an arriving human the seat of the last computer added, and keeps the level a table of four can play', () => {
    const room = lobby(true, 'Ann');
    room.addComputer(room.hostId);
    room.setOptions(room.hostId, { mode: 'opposite', difficulty: 'expert' });
    room.addComputer(room.hostId);
    room.addComputer(room.hostId);
    room.join('Bo', 's2');
    expect(room.view().players.map((p) => p.name)).toEqual(['Ann', '1', '2', 'Bo']);
    expect(room.options.difficulty).toBe('hard');
    room.join('Cy', 's3');
    room.join('Di', 's4');
    expect(room.view().players.map((p) => p.name)).toEqual(['Ann', 'Bo', 'Cy', 'Di']);
    expect(() => room.join('Ed', 's5')).toThrow('roomFull');
  });

  it('hands the start to the next human online as soon as the host drops, and does not hand it back', () => {
    const room = newRoom();
    const a = room.addHuman('Ann', 's1');
    room.addComputer(a.id);
    const b = room.addHuman('Bo', 's2');
    const c = room.addHuman('Cy', 's3');
    offline(room, 2); // Bo
    room.disconnect(a.id, 's1');
    expect(room.hostId).toBe(c.id);
    room.join('', 's1b', { id: a.id, secret: a.secret });
    room.join('', 's2b', { id: b.id, secret: b.secret });
    expect(room.hostId).toBe(c.id);
    expect(() => room.start(a.id)).toThrow('hostOnly');
    room.start(c.id);
    expect(room.game).not.toBeNull();
  });

  it('keeps a host with nobody to hand over to, until someone is online first', () => {
    const room = newRoom();
    const a = room.addHuman('Ann', 's1');
    room.disconnect(a.id, 's1');
    expect(room.hostId).toBe(a.id);
    room.join('', 's1b', { id: a.id, secret: a.secret });
    expect(room.hostId).toBe(a.id);
    room.disconnect(a.id, 's1b');
    const { player: b } = room.join('Bo', 's2');
    expect(room.hostId).toBe(b.id);
  });

  it('passes over an offline heir when the host leaves', () => {
    const room = lobby(false, 'Ann', 'Bo', 'Cy');
    const [a, , c] = room.players;
    offline(room, 1);
    room.leave(a.id);
    expect(room.hostId).toBe(c.id);
  });

  it('takes a player left alone after a game back to the lobby when they ask for a rematch', () => {
    const room = lobby(true, 'Ann', 'Bo');
    const [a, b] = room.players;
    room.start(a.id);
    room.leave(b.id);
    expect(room.view().game!.winner).toBe(0); // the result stays up until they ask
    room.rematch(a.id);
    expect(room.view()).toMatchObject({ game: null, seats: [], log: [] });
    expect(pickQuickJoinRoom([room])).toBe(room);
    room.join('Cy', 's3');
    room.start(a.id);
    expect(room.view().seats.map((s) => s.name)).toEqual(['Ann', 'Cy']);
    expect(room.view().players[0].score).toBe(1);
  });

  it('does the same when they had already asked and the other player then leaves or stays away', () => {
    for (const go of [(room: Room, id: string) => room.leave(id), (room: Room, id: string) => {
      room.disconnect(id, 'Bo-socket');
      vi.advanceTimersByTime(DISCONNECT_GRACE_MS);
    }]) {
      const room = lobby(true, 'Ann', 'Bo');
      const [a, b] = room.players;
      room.start(a.id);
      room.game = { ...room.game!, winner: 1 };
      room.rematch(a.id);
      expect(room.view().game).not.toBeNull();
      go(room, b.id);
      expect(room.view().game).toBeNull();
    }
  });
});

describe('Pass and Play', () => {
  it('lets one device play every human seat with no clock, and computers still move', () => {
    const room = newRoom();
    const device = room.startLocal('s1', [true, false, true], { mode: 'opposite' });
    const v = room.view();
    expect(v.local).toBe(true);
    expect(v.seats.map((s) => s.isComputer)).toEqual([false, true, false]);
    expect(v.remainingMs).toBeNull();
    room.playTurn(device.id, { type: 'move', to: { x: 5, y: 9 } });
    vi.advanceTimersByTime(100); // the computer in seat 1
    expect(room.game!.turn).toBe(2);
    vi.advanceTimersByTime(TURN_TIMEOUT_MS * 2);
    expect(room.game!.turn).toBe(2); // nobody plays a human's turn for them
    room.playTurn(device.id, { type: 'move', to: legalMoves(room.game!, 2)[0] });
    expect(room.game!.turn).toBe(0);
  });

  it('refuses a device turn while a computer is to move', () => {
    const room = newRoom();
    const device = room.startLocal('s1', [true, true, false], { mode: 'opposite' });
    room.playTurn(device.id, { type: 'move', to: { x: 5, y: 9 } });
    room.playTurn(device.id, { type: 'move', to: { x: 1, y: 5 } });
    expect(() => room.playTurn(device.id, { type: 'pass' })).toThrow('illegalTurn');
  });

  it('needs two humans', () => {
    expect(() => newRoom().startLocal('s1', [true, false], { mode: 'opposite' })).toThrow('illegalIntent');
  });

  it('starts a rematch with one tap and keeps each seat\'s score', () => {
    const room = newRoom();
    const device = room.startLocal('s1', [true, true], { mode: 'opposite' });
    room.game = { ...room.game!, pawns: [{ x: 4, y: 1 }, { x: 0, y: 0 }] };
    room.playTurn(device.id, { type: 'move', to: { x: 4, y: 0 } });
    expect(room.view().players.map((p) => p.score)).toEqual([1, 0]);
    room.rematch(device.id);
    expect(room.view().gameNumber).toBe(2);
    expect(room.game!.turn).toBe(1);
  });

  it('comes back after a refresh, and closes without forfeits when the device leaves or stays away', () => {
    const h = hooks();
    const room = newRoom(h);
    const device = room.startLocal('s1', [true, true], { mode: 'opposite' });
    room.disconnect(device.id, 's1');
    expect(room.view().players.every((p) => !p.connected)).toBe(true);
    room.join('', 's2', { id: device.id, secret: device.secret });
    expect(room.view().players.every((p) => p.connected)).toBe(true);
    room.disconnect(device.id, 's2');
    vi.advanceTimersByTime(DISCONNECT_GRACE_MS);
    expect(h.onEmpty).toHaveBeenCalledTimes(1);
    expect(room.view().log).toEqual([]);

    const h2 = hooks();
    const other = newRoom(h2);
    other.leave(other.startLocal('s3', [true, true, true], { mode: 'opposite' }).id);
    expect(h2.onEmpty).toHaveBeenCalledTimes(1);
  });

  it('gives the other humans no credentials of their own', () => {
    const room = newRoom();
    room.startLocal('s1', [true, true], { mode: 'opposite' });
    const second = room.players[1];
    expect(() => room.join('', 's9', { id: second.id, secret: '' })).toThrow('roomNotFound');
  });
});

describe('game record', () => {
  it('records each turn with its seat, a timeout, and a seat that leaves', () => {
    const h = hooks();
    const onLog = vi.fn();
    const room = newRoom({ ...h, onLog });
    const a = room.addHuman('Ann', 's1');
    const b = room.addHuman('Bo', 's2');
    room.addHuman('Cy', 's3');
    room.start(a.id);
    expect(room.view().log).toEqual([]);
    room.playTurn(a.id, { type: 'move', to: { x: 5, y: 9 } });
    room.playTurn(b.id, { type: 'wall', wall: { x: 3, y: 4, o: 'v' } });
    vi.advanceTimersByTime(TURN_TIMEOUT_MS); // Cy's clock runs out
    room.leave(b.id);
    const log = room.view().log;
    expect(log.slice(0, 2)).toEqual([
      { type: 'move', seat: 0, from: { x: 5, y: 10 }, to: { x: 5, y: 9 } },
      { type: 'wall', seat: 1, wall: { x: 3, y: 4, o: 'v' } },
    ]);
    expect(log[2]).toMatchObject({ seat: 2, timedOut: true });
    expect(log[3]).toEqual({ type: 'forfeit', seat: 1 });
    const lines = onLog.mock.calls.map(([, line]) => line as string);
    expect(lines[0]).toBe('#1 start 3p opposite normal: 0:"Ann" 1:"Bo" 2:"Cy"');
    expect(lines[1]).toBe('#1 1 0:"Ann" m5,9 from 5,10');
    expect(lines[2]).toBe('#1 2 1:"Bo" w3,4v');
    expect(lines[3]).toMatch(/^#1 3 2:"Cy" \S+.* timeout$/);
    expect(lines[4]).toBe('#1 4 1:"Bo" forfeit');
  });

  it('logs the result and starts a fresh record for a rematch', () => {
    const onLog = vi.fn();
    const room = newRoom({ ...hooks(), onLog });
    const a = room.addHuman('Ann', 's1');
    room.addComputer(a.id);
    room.start(a.id);
    room.game!.pawns = [{ x: 4, y: 1 }, { x: 0, y: 0 }];
    room.playTurn(a.id, { type: 'move', to: { x: 4, y: 0 } });
    expect(room.view().log).toHaveLength(1);
    expect(onLog.mock.calls.at(-1)![1]).toBe('#1 won by 0:"Ann" after 1 turns');
    room.rematch(a.id);
    expect(room.view().log).toEqual([]);
    expect(onLog.mock.calls.at(-1)![1]).toBe('#2 start 2p opposite normal: 0:"Ann" 1:"1"(cpu)');
  });
});
