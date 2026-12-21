import { Board } from './board.ts';
import { computerTurn } from './computer.ts';
import { solveRace } from './endgame.ts';
import { legalMoves, mustPass, wallError, type GameState, type Turn } from './game.ts';
import { clock, contenders, Duel, rivalsOf, Timeout, tuning, WIN, type Move, type Tuning } from './search.ts';
import { Table, type Option } from './table.ts';

// Hard difficulty (docs/spec.md). With two pawns in play: alpha-beta search under a time budget
// (search.ts), and an exact solution once neither side has a wall left (endgame.ts). With three or
// four: simulated rounds in which every rival plays for itself (table.ts).

export type HardOptions = {
  /** Who is thinking; plain hard when left out. Anything else is for two players (see STYLES). */
  level?: HardLevel;
  /** Evaluation weights to try on top of the level's (search.ts tuning), for this turn only: for the bench. */
  tuning?: Partial<Tuning>;
  budgetMs?: number;
  maxDepth?: number;
  /** positionKey of every position so far this game; choices that repeat one are marked down. */
  history?: readonly string[];
  /** Diagnostics: each finished depth with every root choice's value (an upper bound below the best). */
  onDepth?: (depth: number, choices: { turn: Turn; value: number }[]) => void;
};

const REPEAT = 0.75; // per earlier visit of the position a choice leads to

/** The hard computer's players: plain hard, and for two players expert and three named players. */
export type HardLevel = 'hard' | 'expert' | 'alan' | 'grace' | 'ada';

/**
 * The named players: expert's thinking time, each with evaluation weights of its own (search.ts tuning), so
 * they play differently rather than better. Scores are against expert in 200 paired games at 2.6 s a turn,
 * with the walls each side still held at turn 32:
 * - Grace keeps walls in hand (decay 1.1): 49.0% (95% interval 41.6-56.4%), 5.3 walls to expert's 2.6. From the
 *   early positions of three games a person won by keeping walls until the computer had none (96 games a
 *   pairing), she beat expert 69% attacking, where expert against itself scored 52%; defending against a
 *   wall-keeping trap-setter she held 42%, where expert held 26%.
 * - Alan counts on his own best two walls in a row, as if the rival stood still between them, with every wall
 *   in hand worth the same: 53.0% (46.3-59.7%), 2.4 walls to expert's 3.7. With Grace's decay he played like
 *   her (48.0%, 5.3 walls), so he has his own.
 * - Ada spends walls early (decay 0.9): 32.0% (25.8-38.2%), 1.6 walls to expert's 5.2.
 * Counting the rival's pairs against us held no better against the trap-setter than expert did (26-30%).
 */
export const STYLES: Partial<Record<HardLevel, Partial<Tuning>>> = {
  alan: { decay: 1, net: 1, pairAttack: 1, pairReply: 0 },
  grace: { decay: 1.1 },
  ada: { decay: 0.9 },
};

/**
 * Thinking time per turn. Expert, two players only, is the same search given four times as long: it
 * scored 63% (95% interval 57-69%) against hard in 200 paired games; twice as long scored only 56%
 * (51-61%). With three or four pawns the table search usually finishes inside hard's time: one hard
 * computer given four times as long among plain ones scored 30.8% in 120 games of three (fair share
 * 33.3%) and 31.7% in 120 of four (25%), neither interval clear of its share, so expert stops at two.
 */
export function thinkingMs(players: number, level: HardLevel = 'hard'): number {
  if (players !== 2) return 750;
  return level === 'hard' ? 650 : 2600;
}

/** Identifies a whole position: pawns, walls, walls in hand, and whose turn it is. */
export function positionKey(game: GameState): string {
  return keyOf(new Board(game), game.turn);
}

function keyOf(b: Board, turn: number): string {
  return `${b.pawns.join(',')}|${b.walls().join(',')}|${b.left.join(',')}|${turn}`;
}

/** The hard computer's whole turn for `seat`. Always legal. */
export function hardComputerTurn(game: GameState, seat: number, random: () => number = Math.random, options: HardOptions = {}): Turn {
  const style = game.config.players === 2 ? STYLES[options.level ?? 'hard'] : undefined;
  if (!style && !options.tuning) return think(game, seat, random, options);
  const shipped = { ...tuning };
  Object.assign(tuning, style, options.tuning);
  try {
    return think(game, seat, random, options);
  } finally {
    Object.assign(tuning, shipped);
  }
}

function think(game: GameState, seat: number, random: () => number, options: HardOptions): Turn {
  if (mustPass(game, seat)) return { type: 'pass' };
  const start = clock();
  const deadline = start + (options.budgetMs ?? thinkingMs(game.config.players, options.level));
  const b = new Board(game);
  const maps = b.maps()!;
  const turnOf = (m: Move): Turn =>
    m.wall < 0 ? { type: 'move', to: { x: m.to % b.n, y: Math.floor(m.to / b.n) } } : { type: 'wall', wall: b.wall(m.wall) };
  const checked = (turn: Turn): Turn => {
    const legal = turn.type === 'move'
      ? legalMoves(game, seat).some((p) => p.x === turn.to.x && p.y === turn.to.y)
      : turn.type === 'wall' && !wallError(game, seat, turn.wall);
    return legal ? turn : computerTurn(game, seat, random);
  };

  const win = b.steps(seat).find((to) => maps[seat][to] === 0);
  if (win !== undefined) return checked(turnOf({ seat, to: win, wall: -1 }));

  // Choices that bring back an earlier position are marked down, so a stand-off can't loop forever.
  const seen = new Map<string, number>();
  for (const k of options.history ?? []) seen.set(k, (seen.get(k) ?? 0) + 1);
  const rivals = rivalsOf(b, seat);
  // Moving rivals mask a shuttle in the whole position key, so also count the turns we have wasted on
  // this wall layout. Every one beyond the first marks down steps that don't advance, without limit, so
  // waiting about can't outvalue moving on for long. Walls only go up, so a new wall starts the count
  // again, and there are only so many walls.
  let delay = 0;
  if (options.history) delay = Math.max(0, wasted(b, maps[seat], seat, options.history) - 1);
  const penalty = (m: Move): number => {
    if (!seen.size || m.wall >= 0) return 0; // a wall always makes a new position
    const from = b.pawns[seat];
    b.pawns[seat] = m.to;
    const times = seen.get(keyOf(b, rivals[0])) ?? 0;
    b.pawns[seat] = from;
    const advancing = maps[seat][m.to] < maps[seat][from];
    return REPEAT * Math.max(times, advancing ? 0 : delay);
  };

  const best = rivals.length === 1
    ? duel(b, maps, seat, rivals[0], deadline, penalty, options, turnOf)
    : table(b, maps, seat, deadline, penalty);
  if (!best.length) return computerTurn(game, seat, random); // only walls the search doesn't list are left
  // Only pick at random within one kind: swapping a wall for a step is the costly mistake. With two pawns, a
  // step that ties keeps the wall in hand; the search found nothing the wall buys. Taking the first choice's
  // kind instead spent walls on setups that only looked equal: the step rule scored 55.9% and 58.0% against
  // it in two runs of 400 paired games (bench/arena.ts pair).
  const kind = rivals.length === 1 && best.some((m) => m.wall < 0) ? false : best[0].wall >= 0;
  let pool = best.filter((m) => (m.wall >= 0) === kind);
  // The rival can keep moving while we retrace our steps, so no whole position repeats.
  // Break search ties by progress along the current maze, including necessary detours.
  if (!kind && pool.length > 1 && rivals.length === 1) {
    const shortest = Math.min(...pool.map((m) => maps[seat][m.to]));
    pool = pool.filter((m) => maps[seat][m.to] === shortest);
  }
  return checked(turnOf(pool[Math.floor(random() * pool.length)]));
}

/**
 * Turns `seat` has wasted on the current wall layout, by `history`: the turns it has had since the
 * layout began, less the steps its route has shrunk by. A shuttle that later reaches a new best
 * route still counts, or the next shuttle would start from nothing.
 */
function wasted(b: Board, map: Int16Array, seat: number, history: readonly string[]): number {
  const layout = b.walls().join(',');
  const routes: number[] = [];
  // The server's history already ends with the position being decided; count that once, below.
  const last = history[history.length - 1] === keyOf(b, seat) ? history.length - 2 : history.length - 1;
  for (let i = last; i >= 0; i--) {
    const [pawns, walls, , turn] = history[i].split('|');
    if (walls !== layout) break;
    if (Number(turn) === seat) routes.push(map[Number(pawns.split(',')[seat])]);
  }
  const first = routes.length ? routes[routes.length - 1] : map[b.pawns[seat]]; // walked back, so the oldest is last
  return Math.max(0, routes.length - (first - map[b.pawns[seat]]));
}

/** The best choices against one rival, tied. */
function duel(
  b: Board, maps: Int16Array[], seat: number, rival: number, deadline: number,
  penalty: (m: Move) => number, options: HardOptions, turnOf: (m: Move) => Turn,
): Move[] {
  const search = new Duel(b, seat, rival);
  let root = search.children(maps, true, true, true, 0);
  if (!root.length) return [];
  for (const c of root) c.score = search.exact(c, 1) - penalty(c);
  root.sort((a, c) => c.score - a.score);

  // No walls left on either side: the race is solved exactly. Keep every choice that does best.
  if (b.left[seat] === 0 && b.left[rival] === 0) {
    const race = solveRace(b, [seat, rival]);
    const after = (m: Move) => -race.value(m.to, b.pawns[rival], 1); // the rival moves next
    const rank = (v: number) => (v > 0 ? 2 * WIN - v : v < 0 ? -2 * WIN - v : 0); // quick wins, slow losses, draws between
    const top = Math.max(...root.map((c) => rank(after(c))));
    root = root.filter((c) => rank(after(c)) === top);
    if (top !== 0) return root;
  }

  let best: Move[] = root.filter((c) => c.score >= root[0].score - 1e-9);
  search.deadline = deadline;
  for (let depth = 2; depth <= (options.maxDepth ?? 12) && root.length > 1; depth += 2) {
    const values = new Map<Move, number>();
    let top = -Infinity;
    const tied: Move[] = [];
    try {
      for (const c of root) {
        // Search ties exactly, so equal choices can be picked at random.
        const floor = top - 1e-6;
        const mark = penalty(c);
        const v = search.score(c, depth - 1, floor + mark, Infinity, 1) - mark;
        values.set(c, v);
        if (v <= floor) continue;
        if (v > top + 1e-9) { top = v; tied.length = 0; }
        tied.push(c);
      }
    } catch (e) {
      if (e instanceof Timeout) break;
      throw e;
    }
    best = tied;
    root.sort((a, c) => values.get(c)! - values.get(a)!);
    options.onDepth?.(depth, root.map((c) => ({ turn: turnOf(c), value: values.get(c)! })));
    if (Math.abs(top) > WIN / 2) break;
  }
  return best;
}

/** The best choices with two or more rivals, tied. */
function table(b: Board, maps: Int16Array[], seat: number, deadline: number, penalty: (m: Move) => number): Move[] {
  const search = new Table(b, seat);
  const rivals = rivalsOf(b, seat);
  const root = search.options(maps, seat, contenders(b, maps, rivals), true, true);
  if (!root.length) return [];
  search.deadline = deadline;
  const pick = (values: Map<Option, number>): Move[] => {
    const top = Math.max(...values.values());
    return [...values].filter(([, v]) => v >= top - 1e-9).map(([m]) => m);
  };
  const once = new Map<Option, number>();
  try {
    for (const m of root) once.set(m, search.value(m, 1) - penalty(m));
  } catch (e) {
    if (!(e instanceof Timeout)) throw e;
    // Out of time in the first pass: anything unvalued counts as nothing.
    if (!once.size) return root.slice(0, 1);
    return pick(once);
  }
  // A second round for the best few, while time allows.
  const ranked = [...once].sort((a, c) => c[1] - a[1]).slice(0, 6).map(([m]) => m);
  const twice = new Map<Option, number>();
  try {
    for (const m of ranked) twice.set(m, search.value(m, 2) - penalty(m));
  } catch (e) {
    if (!(e instanceof Timeout)) throw e;
    return pick(once);
  }
  return pick(twice);
}
