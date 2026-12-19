// Sparring partners for the arena. Each plays one recognisable human style.
import { Board } from '../src/board.ts';
import { computerTurn } from '../src/computer.ts';
import { legalMoves, targetsOf, wallDistance, wallError, type GameState, type Turn, type Wall } from '../src/game.ts';
import { hardComputerTurn } from '../src/hard.ts';
import { legacyHardTurn } from './legacy-hard.ts';

/** `history`: positionKey of every position so far, as the server passes it. */
export type Bot = (s: GameState, seat: number, random: () => number, history?: readonly string[]) => Turn;

const dist = (s: GameState, seat: number, walls = s.walls) =>
  s.pawns[seat] ? wallDistance(s.size, walls, s.pawns[seat]!, targetsOf(s, seat)) : Infinity;
const rivalsOf = (s: GameState, seat: number) => s.pawns.flatMap((p, i) => (p && i !== seat ? [i] : []));
const closest = (s: GameState, seat: number, walls = s.walls) => Math.min(...rivalsOf(s, seat).map((r) => dist(s, r, walls)));

/** A step along a shortest path, ties at random. */
function stride(s: GameState, seat: number, random: () => number): Turn {
  const moves = legalMoves(s, seat);
  if (!moves.length) return computerTurn(s, seat, random);
  const d = moves.map((to) => wallDistance(s.size, s.walls, to, targetsOf(s, seat)));
  const best = Math.min(...d);
  const pick = moves.filter((_, i) => d[i] === best);
  return { type: 'move', to: pick[Math.floor(random() * pick.length)] };
}

/** The wall that adds most to the closest rival's route net of our own, with its net gain. */
function sharpestWall(s: GameState, seat: number): { wall: Wall; gain: number } | null {
  if (s.wallsLeft[seat] <= 0) return null;
  const mine = dist(s, seat);
  const theirs = closest(s, seat);
  let best: { wall: Wall; gain: number } | null = null;
  for (let x = 0; x < s.size - 1; x++) {
    for (let y = 0; y < s.size - 1; y++) {
      for (const o of ['h', 'v'] as const) {
        const wall = { x, y, o };
        if (wallError(s, seat, wall)) continue;
        const walls = [...s.walls, wall];
        const gain = closest(s, seat, walls) - theirs - (dist(s, seat, walls) - mine);
        if (!best || gain > best.gain) best = { wall, gain };
      }
    }
  }
  return best;
}

/** 纯竞速: never walls. */
export const racer: Bot = (s, seat, random) => stride(s, seat, random);

/** 连续放墙: walls whenever any wall gains, otherwise steps. */
export const spammer: Bot = (s, seat, random) => {
  const w = sharpestWall(s, seat);
  return w && w.gain >= 1 ? { type: 'wall', wall: w.wall } : stride(s, seat, random);
};

/** 囤墙抢节奏: races while ahead, and walls only once a rival would arrive first. */
export const hoarder: Bot = (s, seat, random) => {
  const behind = closest(s, seat) < dist(s, seat); // we move first, so a tie is ours
  const w = behind ? sharpestWall(s, seat) : null;
  return w && w.gain >= 1 ? { type: 'wall', wall: w.wall } : stride(s, seat, random);
};

/** 组合墙: also places walls that add nothing yet but set up a damaging next wall, and guards its own route the same way. */
export const schemer: Bot = (s, seat, random) => {
  if (s.wallsLeft[seat] <= 0) return stride(s, seat, random);
  const rival = rivalsOf(s, seat).reduce((a, r) => (dist(s, r) < dist(s, a) ? r : a));
  const measure = (walls: Wall[]) => {
    const b = new Board({ ...s, walls });
    const maps = b.maps();
    if (!maps) return null;
    const route = (i: number) => maps[i][b.pawns[i]];
    return route(rival) - route(seat) + 0.5 * (b.threat(rival, maps[rival]) - b.threat(seat, maps[seat]));
  };
  const now = measure(s.walls)!;
  let best: { wall: Wall; gain: number } | null = null;
  for (let x = 0; x < s.size - 1; x++) {
    for (let y = 0; y < s.size - 1; y++) {
      for (const o of ['h', 'v'] as const) {
        const wall = { x, y, o };
        if (wallError(s, seat, wall)) continue;
        const m = measure([...s.walls, wall]);
        if (m !== null && (!best || m - now > best.gain)) best = { wall, gain: m - now };
      }
    }
  }
  return best && best.gain >= 1.5 ? { type: 'wall', wall: best.wall } : stride(s, seat, random);
};

export const normal: Bot = computerTurn;
export const legacy: Bot = legacyHardTurn;
export const hard = (budgetMs: number, maxDepth?: number, onDepth?: (depth: number) => void): Bot => (s, seat, random, history) =>
  hardComputerTurn(s, seat, random, { budgetMs: budgetMs || undefined, maxDepth, history, onDepth }); // budget 0: the shipped one
