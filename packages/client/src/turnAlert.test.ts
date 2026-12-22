import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoomView } from '@fenco/shared';
import { ownClock, showTitle } from './turnAlert.tsx';

describe('your own clock', () => {
  const room = (turn: number, over: { winner?: number; local?: boolean } = {}) => ({
    local: over.local,
    seats: [{ id: 'a', isComputer: false }, { id: 'b', isComputer: false }],
    game: { turn, winner: over.winner ?? null },
  }) as unknown as RoomView;

  it('runs only on your turn in a live game', () => {
    expect(ownClock(room(0), 'a', 5000)).toBe(5000);
    expect(ownClock(room(1), 'a', 5000)).toBeNull();
    expect(ownClock(room(0, { winner: 1 }), 'a', 5000)).toBeNull();
    expect(ownClock({ ...room(0), game: null }, 'a', 5000)).toBeNull();
    expect(ownClock(null, null, null)).toBeNull();
  });

  it('never runs in Pass and Play, where the server sends no deadline', () => {
    expect(ownClock(room(0, { local: true }), 'a', null)).toBeNull();
  });
});

describe('tab title', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const page = (hidden: boolean) => {
    const doc = Object.assign(new EventTarget(), { hidden, title: '' });
    const show = (visible: boolean) => {
      doc.hidden = !visible;
      doc.dispatchEvent(new Event('visibilitychange'));
    };
    return { doc, show, start: (alert: string | null) => showTitle('Fenco', alert, doc as unknown as Document) };
  };

  it('alternates once a second while hidden', () => {
    const { doc, start } = page(true);
    start('Your turn');
    const seen = [doc.title];
    for (let i = 0; i < 3; i++) {
      vi.advanceTimersByTime(1000);
      seen.push(doc.title);
    }
    expect(seen).toEqual(['Your turn', 'Fenco', 'Your turn', 'Fenco']);
  });

  it('leaves a visible page alone, starts when it is hidden and stops at once when it is shown', () => {
    const { doc, show, start } = page(false);
    start('Your turn');
    vi.advanceTimersByTime(3000);
    expect(doc.title).toBe('Fenco');
    show(false);
    expect(doc.title).toBe('Your turn');
    show(true);
    expect(doc.title).toBe('Fenco');
  });

  it('goes back to the plain title when the turn passes', () => {
    const { doc, show, start } = page(true);
    const stop = start('Your turn');
    stop();
    start(null);
    vi.advanceTimersByTime(3000);
    show(false);
    expect(doc.title).toBe('Fenco');
  });
});
