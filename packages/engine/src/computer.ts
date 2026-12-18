import { applyTurn, legalMoves, mustPass, targetsOf, wallDistance, wallError, type GameState, type Turn, type Wall } from './game.ts';

// shortcut: one greedy strength (step along the shortest path, or wall the leader when that gains more); tune and add strengths with self-play later.

/** A seat's wall-only distance from its pawn to its nearest target; Infinity once the seat is out. */
export function raceDistance(state: GameState, seat: number, walls = state.walls): number {
  const p = state.pawns[seat];
  return p ? wallDistance(state.size, walls, p, targetsOf(state, seat)) : Infinity;
}

const pick = <T>(items: T[], random: () => number): T => items[Math.floor(random() * items.length)];

/** The computer's whole turn for `seat`. Always legal: the server also uses it when a player's clock runs out. */
export function computerTurn(state: GameState, seat: number, random: () => number = Math.random): Turn {
  if (mustPass(state, seat)) return { type: 'pass' };
  const rivals = state.pawns.flatMap((p, s) => (s !== seat && p ? [s] : []));
  const n = state.sides.length;
  const nextUp = [...Array(n).keys()].map((i) => (seat + 1 + i) % n).find((s) => s !== seat && !state.out[s]);
  // Higher is better: how far the closest rival is behind us, with total rival distance as a tiebreak,
  // and a heavy penalty for leaving the next player one step from winning.
  const score = (s: GameState) => {
    const ds = rivals.map((r) => raceDistance(s, r));
    const threat = nextUp !== undefined && raceDistance(s, nextUp) <= 1 ? 100 : 0;
    return Math.min(...ds) - raceDistance(s, seat) + ds.reduce((a, b) => a + b, 0) / 1000 - threat;
  };

  let best: Turn[] = [];
  let bestScore = -Infinity;
  const consider = (turn: Turn, s: number) => {
    if (s > bestScore + 1e-9) [best, bestScore] = [[turn], s];
    else if (s > bestScore - 1e-9) best.push(turn);
  };

  const targets = targetsOf(state, seat);
  for (const to of legalMoves(state, seat)) {
    if (targets.some((t) => t.x === to.x && t.y === to.y)) return { type: 'move', to };
    consider({ type: 'move', to }, score({ ...state, pawns: state.pawns.map((p, s) => (s === seat ? to : p)) }));
  }
  const moveScore = bestScore;

  if (state.wallsLeft[seat] > 0) {
    // While ahead, a wall must beat the best step outright so walls aren't spent idly.
    // While behind (the closest rival, moving next, gets there no later than us), ties go to walling.
    const losing = moveScore < 0.5;
    const walls: { wall: Wall; s: number }[] = [];
    for (let x = 0; x < state.size - 1; x++) {
      for (let y = 0; y < state.size - 1; y++) {
        for (const o of ['h', 'v'] as const) {
          const wall = { x, y, o };
          if (wallError(state, seat, wall)) continue;
          walls.push({ wall, s: score({ ...state, walls: [...state.walls, wall] }) });
        }
      }
    }
    const top = Math.max(...walls.map((w) => w.s));
    if (walls.length && (top > moveScore + (losing ? -0.5 : 0.5) || best.length === 0)) {
      return { type: 'wall', wall: pick(walls.filter((w) => w.s > top - 1e-9), random).wall };
    }
  }
  return pick(best, random);
}

/** Plays computers against each other until someone wins or `maxTurns` pass; for tests and tuning. */
export function selfPlay(state: GameState, random: () => number = Math.random, maxTurns = 600): GameState {
  let s = state;
  while (s.winner === null && s.turns < maxTurns) {
    const next = applyTurn(s, s.turn, computerTurn(s, s.turn, random));
    if ('error' in next) throw new Error(`computer made an illegal turn: ${next.error}`);
    s = next;
  }
  return s;
}
