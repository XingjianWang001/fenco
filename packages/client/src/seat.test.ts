import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSeat, SESSION_KEY } from './seat.ts';

const a = { roomCode: 'AAAAAA', playerId: 'a', secret: 's' };
const b = { roomCode: 'BBBBBB', playerId: 'b', secret: 't' };
let disk: Map<string, string>;
const storedPlayer = () => (JSON.parse(disk.get(SESSION_KEY) ?? 'null') as { playerId: string } | null)?.playerId ?? null;

beforeEach(() => {
  disk = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => disk.get(k) ?? null,
    setItem: (k: string, v: string) => void disk.set(k, v),
    removeItem: (k: string) => void disk.delete(k),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('seat', () => {
  it('goes back to the stored seat after a refresh', () => {
    createSeat(null).take(a);
    expect(createSeat(null).rejoin()).toEqual({ type: 'joinRoom', name: '-', ...a });
    expect(createSeat('AAAAAA').rejoin()?.playerId).toBe('a');
  });

  it('puts an invite link to another room first, without forgetting the seat', () => {
    createSeat(null).take(a);
    expect(createSeat('CCCCCC').rejoin()).toBeNull();
    expect(storedPlayer()).toBe('a');
  });

  it('leaves the seat to the tab that took it over', () => {
    const old = createSeat(null);
    old.take(a);
    const next = createSeat(null);
    old.release(true);
    old.touch();
    expect(old.rejoin()).toBeNull();
    expect(storedPlayer()).toBe('a');
    next.release();
    expect(storedPlayer()).toBeNull();
  });

  it("neither rejoins with nor wipes another tab's seat", () => {
    const one = createSeat(null);
    const two = createSeat(null);
    one.take(a);
    two.take(b);
    one.touch();
    expect(one.rejoin()?.playerId).toBe('a');
    one.release();
    expect(storedPlayer()).toBe('b');
  });

  it('does not try a seat from long ago, but keeps one it is sitting in', () => {
    vi.useFakeTimers();
    const seat = createSeat(null);
    seat.take(a);
    vi.advanceTimersByTime(31 * 60_000);
    expect(createSeat(null).rejoin()).toBeNull();
    expect(seat.rejoin()?.playerId).toBe('a');
  });
});
