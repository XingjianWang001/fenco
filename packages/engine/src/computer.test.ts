import { describe, expect, it } from 'vitest';
import { hardComputerTurn } from './hard.ts';
import { computerTurn, selfPlay } from './computer.ts';
import { createGame, type Config, type Wall } from './game.ts';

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
    { players: 2 }, { players: 3 }, { players: 4 },
    { players: 3, mode: 'center' }, { players: 4, mode: 'center' },
  ];

  it.each(tables)('finishes a legal game against itself: %o', (config) => {
    for (let seed = 1; seed <= 3; seed++) {
      expect(selfPlay(createGame(config), seeded(seed)).winner).not.toBeNull();
    }
  });

  it('takes a winning step when one is there', () => {
    const g = { ...createGame({ players: 2 }), pawns: [{ x: 2, y: 1 }, { x: 0, y: 8 }] };
    expect(computerTurn(g, 0, seeded(1))).toEqual({ type: 'move', to: { x: 2, y: 0 } });
  });

  // Walls spent, so only the step choice is under test.
  const stepping = (me: { x: number; y: number }, rival: { x: number; y: number }, walls: Wall[] = []) =>
    ({ ...createGame({ players: 2 }), pawns: [me, rival], walls, wallsLeft: [0, 10] });

  it('heads for the nearest square of the far edge, not its middle', () => {
    expect(computerTurn(stepping({ x: 0, y: 4 }, { x: 8, y: 1 }), 0, seeded(1))).toEqual({ type: 'move', to: { x: 0, y: 3 } });
  });

  it('jumps straight over a pawn in its way', () => {
    expect(computerTurn(stepping({ x: 4, y: 5 }, { x: 4, y: 4 }), 0, seeded(1))).toEqual({ type: 'move', to: { x: 4, y: 3 } });
  });

  it('jumps to the open side when a wall stands behind the pawn', () => {
    const g = stepping({ x: 4, y: 5 }, { x: 4, y: 4 }, [{ x: 4, y: 3, o: 'h' }]); // between rows 4 and 5 (1-indexed) over columns 5–6
    expect(computerTurn(g, 0, seeded(1))).toEqual({ type: 'move', to: { x: 3, y: 4 } });
  });

  it('walls a rival who is about to win', () => {
    const g = { ...createGame({ players: 2 }), pawns: [{ x: 4, y: 8 }, { x: 4, y: 7 }] };
    expect(computerTurn(g, 0, seeded(1)).type).toBe('wall');
  });
});

describe('hard computer', () => {
  it('avoids handing the opponent a winning jump', () => {
    const g = { ...createGame({ players: 2 }), pawns: [{ x: 4, y: 8 }, { x: 4, y: 6 }] };
    expect(hardComputerTurn(g, 0, () => 0)).toEqual({ type: 'move', to: { x: 5, y: 8 } });
  });

  it('sets up a long barrier when it can extend it, but saves its last wall', () => {
    const g = { ...createGame({ players: 2 }), pawns: [{ x: 4, y: 6 }, { x: 4, y: 1 }] };
    expect(hardComputerTurn(g, 1, () => 0)).toEqual({ type: 'wall', wall: { x: 3, y: 0, o: 'h' } });
    expect(hardComputerTurn({ ...g, wallsLeft: [10, 1] }, 1).type).toBe('move');
  });

  it('takes a winning jump and blocks a rival one step from winning', () => {
    const g = { ...createGame({ players: 2 }), pawns: [{ x: 4, y: 2 }, { x: 4, y: 1 }] };
    expect(hardComputerTurn(g, 0)).toEqual({ type: 'move', to: { x: 4, y: 0 } });
    expect(hardComputerTurn({ ...g, pawns: [{ x: 4, y: 5 }, { x: 2, y: 7 }] }, 0).type).toBe('wall');
  });
});
