import { describe, expect, it } from 'vitest';
import { computerTurn, selfPlay } from './computer.ts';
import { createGame, type Config } from './game.ts';

function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('computer', () => {
  const tables: (Partial<Config> & { players: 2 | 3 | 4 })[] = [
    { players: 2 }, { players: 2, pawns: 2 },
    { players: 3 }, { players: 4, pawns: 2 },
    { players: 3, mode: 'center' }, { players: 4, mode: 'center', pawns: 2 },
  ];

  it.each(tables)('finishes a legal game against itself: %o', (config) => {
    for (let seed = 1; seed <= 3; seed++) {
      expect(selfPlay(createGame(config), seeded(seed)).winner).not.toBeNull();
    }
  });

  it('takes a winning step when one is there', () => {
    const g = { ...createGame({ players: 2 }), pawns: [[{ x: 4, y: 2 }], [{ x: 0, y: 8 }]] };
    expect(computerTurn(g, 0, seeded(1))).toEqual({ move: { pawn: 0, to: { x: 4, y: 0 } }, wall: null });
  });
});
