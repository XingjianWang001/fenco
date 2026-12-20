import { describe, expect, it } from 'vitest';
import { Board } from './board.ts';
import { computerTurn } from './computer.ts';
import { solveRace } from './endgame.ts';
import { applyTurn, createGame, legalMoves, targetsOf, wallDistance, wallError, type Config, type GameState, type Turn, type Wall } from './game.ts';
import { hardComputerTurn, positionKey, STYLES, thinkingMs } from './hard.ts';
import { tuning } from './search.ts';

function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Positions from games between normal computers, a few plies apart. */
function positions(config: Partial<Config> & { players: 2 | 3 | 4 }, seed: number): GameState[] {
  const random = seeded(seed);
  const out: GameState[] = [];
  let s = createGame(config);
  while (s.winner === null && s.turns < 200) {
    if (s.turns % 3 === 0) out.push(s);
    const next = applyTurn(s, s.turn, computerTurn(s, s.turn, random));
    if ('error' in next) throw new Error(next.error);
    s = next;
  }
  return out;
}

const tables: (Partial<Config> & { players: 2 | 3 | 4 })[] = [
  { players: 2 }, { players: 3 }, { players: 4 }, { players: 4, mode: 'center' },
];
const exact = { budgetMs: 1e9 }; // fixed depth, so results don't depend on machine speed
const dist = (s: GameState, seat: number) => wallDistance(s.size, s.walls, s.pawns[seat]!, targetsOf(s, seat));

describe('search board', () => {
  it.each(tables)('steps exactly like legalMoves: %o', (config) => {
    for (const s of positions(config, 3)) {
      const b = new Board(s);
      for (let seat = 0; seat < s.pawns.length; seat++) {
        const fast = b.steps(seat).map((i) => ({ x: i % b.n, y: Math.floor(i / b.n) }));
        const sorted = (ps: { x: number; y: number }[]) => [...ps].sort((p, q) => p.y - q.y || p.x - q.x);
        expect(sorted(fast)).toEqual(sorted(legalMoves(s, seat)));
      }
    }
  });

  it.each(tables)('measures the worst single wall like trying every wall: %o', (config) => {
    for (const s of positions(config, 5).filter((_, i) => i % 3 === 0)) {
      const b = new Board(s);
      const maps = b.maps()!;
      const open = { ...s, wallsLeft: s.wallsLeft.map(() => 10) };
      for (let seat = 0; seat < s.pawns.length; seat++) {
        if (!s.pawns[seat]) continue;
        let worst = 0;
        for (let x = 0; x < s.size - 1; x++) {
          for (let y = 0; y < s.size - 1; y++) {
            for (const o of ['h', 'v'] as const) {
              const wall = { x, y, o };
              if (wallError(open, seat, wall)) continue;
              worst = Math.max(worst, dist({ ...s, walls: [...s.walls, wall] }, seat) - dist(s, seat));
            }
          }
        }
        expect(b.threat(seat, maps[seat])).toBe(worst);
      }
    }
  });
});

describe('net wall threat', () => {
  it('measures the best wall net of the placer\'s detour like trying every wall', () => {
    for (const s of positions({ players: 2 }, 5)) {
      const b = new Board(s);
      const maps = b.maps()!;
      const open = { ...s, wallsLeft: [10, 10] };
      for (const [seat, placer] of [[0, 1], [1, 0]]) {
        let best = 0;
        for (let x = 0; x < s.size - 1; x++) {
          for (let y = 0; y < s.size - 1; y++) {
            for (const o of ['h', 'v'] as const) {
              const wall = { x, y, o };
              if (wallError(open, placer, wall)) continue;
              const after = { ...s, walls: [...s.walls, wall] };
              best = Math.max(best, dist(after, seat) - dist(s, seat) - (dist(after, placer) - dist(s, placer)));
            }
          }
        }
        expect(b.netThreat(seat, maps[seat], placer, maps[placer])).toBe(best);
        expect(b.netThreat(seat, maps[seat], placer, maps[placer])).toBeLessThanOrEqual(b.threat(seat, maps[seat]));
      }
    }
  });

  it('measures two walls in a row at least as one, and no more than any first wall then the best second', () => {
    let more = 0;
    for (const s of positions({ players: 2 }, 5).filter((_, i) => i % 2 === 0)) {
      const b = new Board(s);
      const maps = b.maps()!;
      for (const [seat, placer] of [[0, 1], [1, 0]]) {
        const from = b.pawns[seat], at = b.pawns[placer];
        let best = 0;
        for (let key = 0; key < 2 * b.m * b.m; key++) {
          if (!b.fits(key)) continue;
          b.place(key);
          const after = b.maps();
          if (after) {
            const first = after[seat][from] - maps[seat][from] - (after[placer][at] - maps[placer][at]);
            best = Math.max(best, first + b.netThreat(seat, after[seat], placer, after[placer]));
          }
          b.lift(key);
        }
        const one = b.netThreat(seat, maps[seat], placer, maps[placer]);
        const two = b.doubleThreat(seat, maps[seat], placer, maps[placer]);
        expect(two).toBeGreaterThanOrEqual(one);
        expect(two).toBeLessThanOrEqual(best);
        if (two > one) more++;
        // A fresh board, as a pair is cached by its position: a reply between the walls can only help the seat.
        const fresh = new Board(s);
        expect(fresh.doubleThreat(seat, maps[seat], placer, maps[placer], Infinity, true)).toBeLessThanOrEqual(two);
      }
    }
    expect(more).toBeGreaterThan(0);
  });
});

describe('named players', () => {
  it('think as long as expert, each with weights the plain search knows', () => {
    expect([thinkingMs(2), thinkingMs(2, 'expert'), thinkingMs(2, 'alan'), thinkingMs(3, 'alan')]).toEqual([650, 2600, 2600, 750]);
    for (const style of Object.values(STYLES)) for (const weight of Object.keys(style)) expect(tuning).toHaveProperty(weight);
    expect(Object.keys(STYLES).sort()).toEqual(['ada', 'alan', 'grace']);
  });

  it('play a legal turn and leave the plain weights as they were', () => {
    const shipped = { ...tuning };
    for (const level of ['alan', 'grace', 'ada'] as const) {
      for (const s of positions({ players: 2 }, 11).filter((_, i) => i % 9 === 4)) {
        const next = applyTurn(s, s.turn, hardComputerTurn(s, s.turn, seeded(3), { level, budgetMs: 30 }));
        expect('error' in next).toBe(false);
        expect(tuning).toEqual(shipped);
      }
    }
  });
});

describe('two-pawn race solver', () => {
  it('agrees with one-step lookahead everywhere', () => {
    for (const s of positions({ players: 2 }, 7).filter((_, i) => i % 6 === 3)) {
      const b = new Board(s);
      const race = solveRace(b, [0, 1]);
      const cells = b.n * b.n;
      for (let a = 0; a < cells; a += 7) {
        for (let c = 1; c < cells; c += 5) {
          if (a === c) continue;
          for (const mover of [0, 1] as const) {
            b.pawns[0] = a;
            b.pawns[1] = c;
            const steps = b.steps(mover);
            if (steps.some((to) => b.targets[mover].includes(to))) {
              expect(race.value(a, c, mover)).toBe(1);
              continue;
            }
            const after = steps.length
              ? steps.map((to) => race.value(mover ? a : to, mover ? to : c, (1 - mover) as 0 | 1))
              : [race.value(a, c, (1 - mover) as 0 | 1)];
            const v = race.value(a, c, mover);
            if (v > 0) expect(Math.max(...after.filter((w) => w < 0).map((w) => w))).toBe(-(v - 1));
            else if (v < 0) expect(Math.max(...after)).toBe(-v - 1), expect(after.every((w) => w > 0)).toBe(true);
            else expect(after.some((w) => w < 0) || after.every((w) => w > 0)).toBe(false);
          }
        }
      }
    }
  });
});

describe('hard computer', () => {
  it('escapes the two-square shuttle while the opponent keeps advancing', () => {
    // After ply 54. The rival still has five walls and walks down the right edge.
    let s: GameState = {
      ...createGame({ players: 2 }), turns: 54, turn: 1, wallsLeft: [5, 0],
      pawns: [{ x: 6, y: 4 }, { x: 2, y: 1 }],
      walls: [
        ...[[3, 1], [4, 2], [6, 2], [2, 0], [7, 0], [4, 6], [6, 6], [6, 4], [7, 3], [1, 1]]
          .map(([x, y]) => ({ x, y, o: 'h' as const })),
        ...[[7, 1], [3, 3], [3, 5], [7, 5], [5, 4]].map(([x, y]) => ({ x, y, o: 'v' as const })),
      ],
    };
    const history = [positionKey(s)];
    const random = seeded(1);
    for (const [x, y] of [[7, 4], [8, 4], [8, 5], [8, 6], [8, 7], [7, 7]]) {
      const turn = hardComputerTurn(s, 1, random, { ...exact, maxDepth: 4, history });
      s = applyTurn(s, 1, turn) as GameState;
      history.push(positionKey(s));
      s = applyTurn(s, 0, { type: 'move', to: { x, y } }) as GameState;
      history.push(positionKey(s));
    }
    expect(dist(s, 1)).toBeLessThan(10);
  });

  it('advances instead of wandering on tied evaluations at ply 43', () => {
    const g: GameState = {
      ...createGame({ players: 2 }), turns: 42, turn: 1, wallsLeft: [6, 0],
      pawns: [{ x: 2, y: 5 }, { x: 7, y: 5 }],
      walls: [
        ...[[3, 1], [3, 6], [5, 6], [2, 5], [4, 5], [3, 2], [1, 2], [0, 1], [5, 2], [7, 1], [5, 1]]
          .map(([x, y]) => ({ x, y, o: 'h' as const })),
        { x: 6, y: 3, o: 'v' }, { x: 0, y: 2, o: 'v' }, { x: 0, y: 4, o: 'v' },
      ],
    };
    const turn = hardComputerTurn(g, 1, () => 0.999, { ...exact, maxDepth: 6 });
    expect(turn).toEqual({ type: 'move', to: { x: 7, y: 6 } });
  });

  it('takes a winning jump and blocks a rival one step from winning', () => {
    const g = { ...createGame({ players: 2 }), pawns: [{ x: 4, y: 2 }, { x: 4, y: 1 }] };
    expect(hardComputerTurn(g, 0, seeded(1), exact)).toEqual({ type: 'move', to: { x: 4, y: 0 } });
    const threatened = { ...g, pawns: [{ x: 4, y: 5 }, { x: 2, y: 7 }] };
    const turn = hardComputerTurn(threatened, 0, seeded(1), { ...exact, maxDepth: 2 });
    expect(turn.type).toBe('wall');
    const after = applyTurn(threatened, 0, turn) as GameState;
    expect(dist(after, 1)).toBeGreaterThan(1);
  });

  it('steps rather than spend a wall when the search ties a step with a wall', () => {
    let ties = 0;
    for (const seed of [11, 12, 13]) {
      for (const s of positions({ players: 2 }, seed)) {
        let last: { turn: Turn; value: number }[] = [];
        const turn = hardComputerTurn(s, s.turn, seeded(seed), { ...exact, maxDepth: 2, onDepth: (_, choices) => { last = choices; } });
        if (!last.length) continue;
        const top = Math.max(...last.map((c) => c.value));
        const tied = last.filter((c) => Math.abs(c.value - top) < 1e-9);
        if (!tied.some((c) => c.turn.type === 'move')) continue;
        if (tied.some((c) => c.turn.type === 'wall')) ties++;
        expect(turn.type).toBe('move');
      }
    }
    expect(ties).toBeGreaterThan(0); // the rule was exercised
  });

  it('does not hand the rival a winning jump', () => {
    const g = { ...createGame({ players: 2 }), pawns: [{ x: 4, y: 8 }, { x: 4, y: 6 }], wallsLeft: [0, 10] };
    expect(hardComputerTurn(g, 0, seeded(1), { ...exact, maxDepth: 2 })).not.toEqual({ type: 'move', to: { x: 4, y: 7 } });
  });

  // The group-chat screenshot: both pawns boxed in; the only exit faces White's goal and Black is the computer.
  const box: Wall[] = [
    { x: 4, y: 0, o: 'h' }, { x: 3, y: 1, o: 'h' }, { x: 0, y: 2, o: 'h' }, { x: 1, y: 3, o: 'v' },
    { x: 2, y: 4, o: 'h' }, { x: 4, y: 4, o: 'h' }, { x: 5, y: 3, o: 'v' },
  ];
  const boxed: GameState = { ...createGame({ players: 2 }), pawns: [{ x: 4, y: 3 }, { x: 3, y: 4 }], walls: box, wallsLeft: [5, 8], turn: 1, turns: 14 };

  it('answers the box by jamming the exit, not by stepping about inside it', () => {
    const b = new Board(boxed);
    const before = b.threat(1, b.maps()![1]); // White's best wall now
    const turn = hardComputerTurn(boxed, 1, seeded(1), { ...exact, maxDepth: 2 });
    expect(turn.type).toBe('wall');
    const after = new Board(applyTurn(boxed, 1, turn) as GameState);
    expect(after.threat(1, after.maps()![1])).toBeLessThan(before);
  });

  it('turns away from a position that keeps coming back', () => {
    const g = createGame({ players: 2 });
    const forward = { type: 'move', to: { x: 4, y: 7 } } as const;
    expect(hardComputerTurn(g, 0, seeded(1), { ...exact, maxDepth: 2 })).toEqual(forward);
    const again = positionKey(applyTurn(g, 0, forward) as GameState);
    const history = [again, again, again, again, again];
    expect(hardComputerTurn(g, 0, seeded(1), { ...exact, maxDepth: 2, history })).not.toEqual(forward);
  });

  it('keys a position by pawns, walls, walls in hand and the side to move', () => {
    const g = createGame({ players: 2 });
    expect(positionKey(g)).toBe(positionKey({ ...g }));
    expect(positionKey(g)).not.toBe(positionKey({ ...g, turn: 1 }));
    expect(positionKey(g)).not.toBe(positionKey({ ...g, wallsLeft: [9, 10] }));
    expect(positionKey({ ...g, walls: [{ x: 0, y: 0, o: 'h' }, { x: 3, y: 3, o: 'v' }] }))
      .toBe(positionKey({ ...g, walls: [{ x: 3, y: 3, o: 'v' }, { x: 0, y: 0, o: 'h' }] }));
  });

  it.each(tables)('finishes a legal game against itself quickly: %o', (config) => {
    const random = seeded(11);
    let s = createGame(config);
    const history: string[] = [positionKey(s)];
    while (s.winner === null && s.turns < 300) {
      const next = applyTurn(s, s.turn, hardComputerTurn(s, s.turn, random, { budgetMs: 40, history }));
      if ('error' in next) throw new Error(next.error);
      s = next;
      history.push(positionKey(s));
    }
    expect(s.winner).not.toBeNull();
  }, 60_000);

  it('keeps to its time budget', () => {
    const s = positions({ players: 4 }, 2)[6];
    const t0 = Date.now();
    hardComputerTurn(s, s.turn, seeded(1), { budgetMs: 100 });
    expect(Date.now() - t0).toBeLessThan(400);
  });
});
