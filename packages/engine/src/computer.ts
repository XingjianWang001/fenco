import { applyTurn, legalMoves, targetsOf, wallDistance, wallError, type GameState, type Pos, type Turn, type Wall } from './game.ts';

// shortcut: one greedy strength (race by wall-only distance, wall the leader); tune and add strengths with self-play later.

/** A seat's distance to its nearest target over its best pawn (wall-only, 4-neighbour). */
export function raceDistance(state: GameState, seat: number, walls = state.walls): number {
  const targets = targetsOf(state, seat);
  return Math.min(...state.pawns[seat].map((p) => (p ? wallDistance(state.size, walls, p, targets) : Infinity)));
}

const pick = <T>(items: T[], random: () => number): T => items[Math.floor(random() * items.length)];

/** The computer's whole turn for `seat`. Always legal: the server also uses it when a player's clock runs out. */
export function computerTurn(state: GameState, seat: number, random: () => number = Math.random): Turn {
  const targets = targetsOf(state, seat);
  let best: { pawn: number; to: Pos }[] = [];
  let bestDist = Infinity;
  for (let pawn = 0; pawn < state.pawns[seat].length; pawn++) {
    for (const to of legalMoves(state, seat, pawn)) {
      if (targets.some((t) => t.x === to.x && t.y === to.y)) return { move: { pawn, to }, wall: null };
      const moved = { ...state, pawns: state.pawns.map((ps, s) => (s === seat ? ps.map((p, i) => (i === pawn ? to : p)) : ps)) };
      const d = raceDistance(moved, seat);
      if (d < bestDist) [best, bestDist] = [[{ pawn, to }], d];
      else if (d === bestDist) best.push({ pawn, to });
    }
  }
  const move = best.length ? pick(best, random) : null;
  const afterMove = move ? applyMoveOnly(state, seat, move) : state;
  return { move, wall: state.wallsLeft[seat] > 0 ? chooseWall(afterMove, seat, random) : null };
}

function applyMoveOnly(state: GameState, seat: number, move: { pawn: number; to: Pos }): GameState {
  return { ...state, pawns: state.pawns.map((ps, s) => (s === seat ? ps.map((p, i) => (i === move.pawn ? move.to : p)) : ps)) };
}

// Score a wall by how much it slows the closest rival minus how much it slows us.
function chooseWall(state: GameState, seat: number, random: () => number): Wall | null {
  const rivals = state.pawns.flatMap((ps, s) => (s !== seat && ps.some(Boolean) ? [s] : []));
  const score = (walls: Wall[]) => Math.min(...rivals.map((s) => raceDistance(state, s, walls))) - raceDistance(state, seat, walls);
  let best: Wall[] = [];
  let bestScore = -Infinity;
  for (let x = 0; x < state.size - 1; x++) {
    for (let y = 0; y < state.size - 1; y++) {
      for (const o of ['h', 'v'] as const) {
        const wall = { x, y, o };
        if (wallError(state, seat, wall)) continue;
        const s = score([...state.walls, wall]);
        if (s > bestScore) [best, bestScore] = [[wall], s];
        else if (s === bestScore) best.push(wall);
      }
    }
  }
  return best.length ? pick(best, random) : null;
}

/** Plays computers against each other until someone wins or `maxTurns` pass; for tests and tuning. */
export function selfPlay(state: GameState, random: () => number = Math.random, maxTurns = 400): GameState {
  let s = state;
  while (s.winner === null && s.turns < maxTurns) {
    const next = applyTurn(s, s.turn, computerTurn(s, s.turn, random));
    if ('error' in next) throw new Error(`computer made an illegal turn: ${next.error}`);
    s = next;
  }
  return s;
}
