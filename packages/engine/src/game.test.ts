import { describe, expect, it } from 'vitest';
import {
  applyTurn, createGame, edgeCells, forfeit, legalMoves, mustPass, targetsOf, wallError,
  type GameState, type Pos, type Turn, type Wall,
} from './game.ts';

const sorted = (ps: Pos[]) => [...ps].sort((a, b) => a.y - b.y || a.x - b.x);
const ok = (r: GameState | { error: string }): GameState => {
  if ('error' in r) throw new Error(r.error);
  return r;
};
const place = (s: GameState, pawns: (Pos | null)[]): GameState => ({ ...s, pawns });

describe('setup', () => {
  it('puts each pawn at its edge midpoint (spec: column 5 of rows 1 and 9) with 10 walls for two players', () => {
    const g = createGame({ players: 2 });
    expect(g.size).toBe(9);
    expect(g.pawns).toEqual([{ x: 4, y: 8 }, { x: 4, y: 0 }]);
    expect(g.wallsLeft).toEqual([10, 10]);
  });

  it('targets every square of the far edge', () => {
    const g = createGame({ players: 2 });
    expect(targetsOf(g, 0)).toEqual(edgeCells(2, 9));
    expect(targetsOf(g, 0)).toHaveLength(9);
  });

  it('gives three players an 11×11 board, 7 walls each, and the empty right edge as the left seat\'s target', () => {
    const g = createGame({ players: 3 });
    expect(g.size).toBe(11);
    expect(g.sides).toEqual([0, 1, 2]);
    expect(g.wallsLeft).toEqual([7, 7, 7]);
    expect(targetsOf(g, 1)).toEqual(edgeCells(3, 11));
  });

  it('targets the centre in centre mode, and forces opposite mode for two players', () => {
    expect(targetsOf(createGame({ players: 4, mode: 'center' }), 2)).toEqual([{ x: 5, y: 5 }]);
    expect(createGame({ players: 2, mode: 'center' }).config.mode).toBe('opposite');
  });
});

describe('moves', () => {
  const at = (me: Pos, other: Pos = { x: 0, y: 0 }) => place(createGame({ players: 2 }), [me, other]);

  it('steps one square orthogonally, never diagonally', () => {
    expect(sorted(legalMoves(at({ x: 4, y: 4 }), 0))).toEqual(sorted([
      { x: 5, y: 4 }, { x: 3, y: 4 }, { x: 4, y: 5 }, { x: 4, y: 3 },
    ]));
  });

  it('cannot step off the board or through a wall', () => {
    expect(legalMoves(at({ x: 0, y: 4 }), 0)).not.toContainEqual({ x: -1, y: 4 });
    const g = { ...at({ x: 4, y: 4 }), walls: [{ x: 3, y: 3, o: 'h' as const }] }; // between rows 3 and 4
    expect(legalMoves(g, 0)).not.toContainEqual({ x: 4, y: 3 });
  });

  it('jumps straight over an adjacent pawn', () => {
    const m = legalMoves(at({ x: 4, y: 4 }, { x: 5, y: 4 }), 0);
    expect(m).toContainEqual({ x: 6, y: 4 });
    expect(m).not.toContainEqual({ x: 5, y: 4 });
    expect(m).not.toContainEqual({ x: 5, y: 3 });
  });

  it('jumps to either side when a wall is behind the pawn', () => {
    const g = { ...at({ x: 4, y: 4 }, { x: 5, y: 4 }), walls: [{ x: 5, y: 3, o: 'v' as const }] };
    const m = legalMoves(g, 0);
    expect(m).not.toContainEqual({ x: 6, y: 4 });
    expect(m).toContainEqual({ x: 5, y: 3 });
    expect(m).toContainEqual({ x: 5, y: 5 });
  });

  it('jumps to either side at the board edge, but not through a wall beside the pawn', () => {
    const g = { ...at({ x: 4, y: 1 }, { x: 4, y: 0 }), walls: [{ x: 4, y: 0, o: 'v' as const }] }; // walls off (4,0)→(5,0)
    const m = legalMoves(g, 0);
    expect(m).toContainEqual({ x: 3, y: 0 });
    expect(m).not.toContainEqual({ x: 5, y: 0 });
  });

  it('jumps to either side when another pawn is behind', () => {
    const g = place(createGame({ players: 3 }), [{ x: 5, y: 5 }, { x: 5, y: 4 }, { x: 5, y: 3 }]);
    const m = legalMoves(g, 0);
    expect(m).toContainEqual({ x: 4, y: 4 });
    expect(m).toContainEqual({ x: 6, y: 4 });
    expect(m).not.toContainEqual({ x: 5, y: 3 });
  });

  it('wins by reaching any square of the far edge', () => {
    const g = at({ x: 1, y: 1 }, { x: 8, y: 8 });
    const won = ok(applyTurn(g, 0, { type: 'move', to: { x: 1, y: 0 } }));
    expect(won.winner).toBe(0);
  });
});

describe('walls', () => {
  const g = createGame({ players: 2 });

  it('rejects overlapping and crossing walls', () => {
    const s = { ...g, walls: [{ x: 3, y: 3, o: 'h' as const }] };
    expect(wallError(s, 0, { x: 4, y: 3, o: 'h' })).toBe('overlaps');
    expect(wallError(s, 0, { x: 3, y: 3, o: 'v' })).toBe('overlaps');
    expect(wallError(s, 0, { x: 5, y: 3, o: 'h' })).toBeNull();
    expect(wallError(s, 0, { x: 3, y: 4, o: 'v' })).toBeNull();
  });

  it('rejects walls off the groove grid', () => {
    expect(wallError(g, 0, { x: 8, y: 0, o: 'h' })).toBe('outOfBounds');
    expect(wallError(g, 0, { x: -1, y: 0, o: 'v' })).toBe('outOfBounds');
  });

  it('never seals a pawn off from its target edge', () => {
    // A barrier between rows 7 and 8 (1-indexed) over columns 2–9, with column 1 left as the last gap.
    const s = {
      ...g,
      walls: [...[1, 3, 5, 7].map((x): Wall => ({ x, y: 6, o: 'h' })), { x: 0, y: 6, o: 'v' } as Wall],
    };
    expect(wallError(s, 1, { x: 0, y: 7, o: 'h' })).toBe('sealsPath');
    expect(wallError(s, 1, { x: 0, y: 0, o: 'h' })).toBeNull();
  });
});

describe('turns', () => {
  const step: Turn = { type: 'move', to: { x: 4, y: 7 } };
  const wall: Turn = { type: 'wall', wall: { x: 0, y: 0, o: 'h' } };

  it('a step passes the turn without spending a wall', () => {
    const s = ok(applyTurn(createGame({ players: 2 }), 0, step));
    expect(s.pawns[0]).toEqual({ x: 4, y: 7 });
    expect(s.wallsLeft).toEqual([10, 10]);
    expect(s.turn).toBe(1);
  });

  it('a wall spends one and leaves the pawn where it is', () => {
    const s = ok(applyTurn(createGame({ players: 2 }), 0, wall));
    expect(s.pawns[0]).toEqual({ x: 4, y: 8 });
    expect(s.wallsLeft).toEqual([9, 10]);
    expect(s.walls).toHaveLength(1);
    expect(s.turn).toBe(1);
  });

  it('refuses out-of-turn play, illegal steps, walls once spent, and needless passes', () => {
    const g = createGame({ players: 2 });
    expect(applyTurn(g, 1, step)).toEqual({ error: 'notYourTurn' });
    expect(applyTurn(g, 0, { type: 'move', to: { x: 4, y: 6 } })).toEqual({ error: 'illegalMove' });
    expect(applyTurn({ ...g, wallsLeft: [0, 10] }, 0, wall)).toEqual({ error: 'noWallsLeft' });
    expect(applyTurn(g, 0, { type: 'pass' })).toEqual({ error: 'cannotPass' });
  });

  it('passes only when the pawn is boxed in and no wall can be placed', () => {
    // A contrived corner: walled on the right, and the pawn above has a wall behind and beside it.
    const walls: Wall[] = [{ x: 0, y: 7, o: 'v' }, { x: 0, y: 6, o: 'h' }];
    const g = { ...place(createGame({ players: 2 }), [{ x: 0, y: 8 }, { x: 0, y: 7 }]), walls, wallsLeft: [0, 10] };
    expect(legalMoves(g, 0)).toEqual([]);
    expect(mustPass(g, 0)).toBe(true);
    expect(ok(applyTurn(g, 0, { type: 'pass' })).turn).toBe(1);
  });

  it('skips forfeited seats and declares the last one standing the winner', () => {
    let g = createGame({ players: 3 });
    g = forfeit(g, 1);
    expect(g.pawns[1]).toBeNull();
    g = ok(applyTurn(g, 0, { type: 'move', to: { x: 5, y: 9 } }));
    expect(g).toMatchObject({ turn: 2 });
    expect(forfeit(g, 2).winner).toBe(0);
  });
});
