import { describe, expect, it } from 'vitest';
import {
  applyTurn, createGame, forfeit, homesOf, legalMoves, targetsOf, wallError,
  type GameState, type Pos, type Turn, type Wall,
} from './game.ts';

const sorted = (ps: Pos[]) => [...ps].sort((a, b) => a.y - b.y || a.x - b.x);
const ok = (r: GameState | { error: string }): GameState => {
  if ('error' in r) throw new Error(r.error);
  return r;
};
const place = (s: GameState, pawns: (Pos | null)[][]): GameState => ({ ...s, pawns });

describe('setup', () => {
  it('puts one pawn at each edge midpoint by default (spec: column 5 of rows 1 and 9)', () => {
    const g = createGame({ players: 2 });
    expect(g.size).toBe(9);
    expect(g.pawns).toEqual([[{ x: 4, y: 8 }], [{ x: 4, y: 0 }]]);
    expect(targetsOf(g, 0)).toEqual([{ x: 4, y: 0 }]);
    expect(g.wallsLeft).toEqual([7, 7]);
  });

  it('spreads two pawns to midpoint ±2 on the edge', () => {
    expect(homesOf(2, 9, 2)).toEqual([{ x: 2, y: 0 }, { x: 6, y: 0 }]);
    expect(homesOf(1, 11, 2)).toEqual([{ x: 0, y: 3 }, { x: 0, y: 7 }]);
  });

  it('gives three players an 11×11 board where the empty right edge is still the left seat\'s target', () => {
    const g = createGame({ players: 3 });
    expect(g.size).toBe(11);
    expect(g.sides).toEqual([0, 1, 2]);
    expect(targetsOf(g, 1)).toEqual(homesOf(3, 11, 1));
  });

  it('targets the centre in centre mode, and forces opposite mode for two players', () => {
    expect(targetsOf(createGame({ players: 4, mode: 'center' }), 2)).toEqual([{ x: 5, y: 5 }]);
    expect(createGame({ players: 2, mode: 'center' }).config.mode).toBe('opposite');
  });
});

describe('moves', () => {
  const open = (at: Pos, others: Pos[] = []) =>
    place(createGame({ players: 2 }), [[at], others.length ? others : [{ x: 0, y: 0 }]]);

  it('moves exactly two orthogonally or one diagonally', () => {
    expect(sorted(legalMoves(open({ x: 4, y: 4 }), 0, 0))).toEqual(sorted([
      { x: 6, y: 4 }, { x: 2, y: 4 }, { x: 4, y: 6 }, { x: 4, y: 2 },
      { x: 5, y: 5 }, { x: 5, y: 3 }, { x: 3, y: 5 }, { x: 3, y: 3 },
    ]));
  });

  it('cannot step off the board or stop one short of the edge', () => {
    const m = legalMoves(open({ x: 0, y: 4 }), 0, 0);
    expect(m).not.toContainEqual({ x: -2, y: 4 });
    expect(legalMoves(open({ x: 7, y: 4 }), 0, 0)).not.toContainEqual({ x: 8, y: 4 });
  });

  it('jumps a pawn in the way and steps once when the pawn is two away', () => {
    expect(legalMoves(open({ x: 4, y: 4 }, [{ x: 5, y: 4 }]), 0, 0)).toContainEqual({ x: 6, y: 4 });
    const m = legalMoves(open({ x: 4, y: 4 }, [{ x: 6, y: 4 }]), 0, 0);
    expect(m).toContainEqual({ x: 5, y: 4 });
    expect(m).not.toContainEqual({ x: 6, y: 4 });
  });

  it('cannot jump through a wall', () => {
    const g = { ...open({ x: 4, y: 4 }, [{ x: 5, y: 4 }]), walls: [{ x: 5, y: 3, o: 'v' as const }] };
    expect(legalMoves(g, 0, 0)).not.toContainEqual({ x: 6, y: 4 });
  });

  it('is stopped by a wall on either step', () => {
    const g = { ...open({ x: 4, y: 4 }), walls: [{ x: 3, y: 2, o: 'h' as const }] }; // between rows 2 and 3
    expect(legalMoves(g, 0, 0)).not.toContainEqual({ x: 4, y: 2 });
  });

  it('moves diagonally when one corner path is open, not when both are walled', () => {
    const oneSide = { ...open({ x: 4, y: 4 }), walls: [{ x: 4, y: 4, o: 'v' as const }] }; // blocks (4,4)→(5,4) only
    expect(legalMoves(oneSide, 0, 0)).toContainEqual({ x: 5, y: 3 });
    const both = { ...oneSide, walls: [...oneSide.walls, { x: 3, y: 3, o: 'h' as const }] };
    expect(legalMoves(both, 0, 0)).not.toContainEqual({ x: 5, y: 3 });
  });

  it('takes a single step onto its own target and may land on a pawn sitting there', () => {
    const g = open({ x: 4, y: 1 }, [{ x: 4, y: 0 }]);
    expect(legalMoves(g, 0, 0)).toContainEqual({ x: 4, y: 0 });
    const won = ok(applyTurn(g, 0, { move: { pawn: 0, to: { x: 4, y: 0 } }, wall: null }));
    expect(won.winner).toBe(0);
    expect(won.pawns[1]).toEqual([null]);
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

  it('never seals a pawn off from its target', () => {
    // A barrier between rows 7 and 8 (1-indexed) over columns 2–9, with column 1 left as the last gap.
    const s = {
      ...g,
      walls: [...[1, 3, 5, 7].map((x): Wall => ({ x, y: 6, o: 'h' })), { x: 0, y: 6, o: 'v' } as Wall],
    };
    expect(wallError(s, 1, { x: 0, y: 7, o: 'h' })).toBe('sealsPath');
    expect(wallError(s, 1, { x: 0, y: 0, o: 'h' })).toBeNull();
  });

  it('may wall off one target as long as every pawn still reaches another', () => {
    // Three players, two pawns: the empty right edge's upper home (11,4) gets boxed in with its neighbour.
    const g3 = { ...createGame({ players: 3, pawns: 2 }), walls: [{ x: 9, y: 2, o: 'h' }, { x: 9, y: 3, o: 'h' }] as Wall[] };
    expect(wallError(g3, 0, { x: 8, y: 2, o: 'v' })).toBeNull();
  });
});

describe('turns', () => {
  const step: Turn = { move: { pawn: 0, to: { x: 4, y: 6 } }, wall: { x: 0, y: 0, o: 'h' } };

  it('moves, places a wall, spends it and passes the turn', () => {
    const s = ok(applyTurn(createGame({ players: 2 }), 0, step));
    expect(s.pawns[0]).toEqual([{ x: 4, y: 6 }]);
    expect(s.wallsLeft).toEqual([6, 7]);
    expect(s.turn).toBe(1);
  });

  it('refuses out-of-turn play, a missing wall, and illegal moves', () => {
    const g = createGame({ players: 2 });
    expect(applyTurn(g, 1, step)).toEqual({ error: 'notYourTurn' });
    expect(applyTurn(g, 0, { ...step, wall: null })).toEqual({ error: 'wallRequired' });
    expect(applyTurn(g, 0, { ...step, move: { pawn: 0, to: { x: 4, y: 7 } } })).toEqual({ error: 'illegalMove' });
    expect(applyTurn(g, 0, { ...step, move: null })).toEqual({ error: 'moveRequired' });
  });

  it('lets a player with no walls left just move', () => {
    const g = { ...createGame({ players: 2 }), wallsLeft: [0, 7] };
    expect(ok(applyTurn(g, 0, { ...step, wall: null })).turn).toBe(1);
  });

  it('skips forfeited seats and declares the last one standing the winner', () => {
    let g = createGame({ players: 3 });
    g = forfeit(g, 1);
    expect(g.pawns[1]).toEqual([null]);
    g = ok(applyTurn(g, 0, { move: { pawn: 0, to: { x: 5, y: 8 } }, wall: { x: 0, y: 0, o: 'h' } }));
    expect(g).toMatchObject({ turn: 2 });
    expect(forfeit(g, 2).winner).toBe(0);
  });
});
