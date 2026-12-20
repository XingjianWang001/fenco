import { Board, FAR } from './board.ts';

// Shared by the hard computer's two searches: the static evaluation, wall candidates, and the
// two-pawn alpha-beta search (Duel). The three- and four-pawn search is in table.ts.

export const WIN = 1e5;
export const TEMPO = 0.5; // moving next is worth half a step in a race
/**
 * Evaluation weights, set from arena runs against the old hard computer (bench/arena.ts, which can
 * override them with ARENA_TUNING). A wall in hand at 0.4 steps won 73% of 120 games; 0.8 won 83%.
 * Scaling a wall's worth by the damage it could do now lost badly (22%): that damage is spent by one wall.
 * Letting the rival jam our best threat in lastReply (all guards, or only those stopping the walls behind
 * that threat) scored 49-50% in 400 paired games (arena pair suite) and didn't cut setup walls, so it isn't in.
 * Neither did scoring each side's narrowest line of crossings to goal: 49.5% at 0.25 a crossing, falling to 42% at 1.
 * Out of time part way through a depth, taking a choice that had beaten the last best there scored 52.8% in 400
 * paired games (95% interval 48.7-56.8%); with that, 30% more time once the last best dropped a step deeper
 * down scored 51.5% in 800 (48.5-54.5%). Neither held up, so both are out.
 * Each wall in hand beyond the last worth `decay` times the one before: 1.05 scored 55.5%, 57.1% and 56.1% against
 * a flat 0.8 in 400, 800 and 800 paired games (each 95% interval above 50%), and 16/80 to 12/80 against Blocade's
 * Euler and Turing (not significant). 1.1 hoarded walls it never used (54.5%, 49.5-59.5%); 0.9, spending walls
 * sooner, lost badly (36.8%).
 * At 2.6 s a turn against the same search: threats net of their placer's own detour (`net`) scored 53.0% in 400
 * paired games (48.7-57.3%). Counting the rival's best two walls in a row against us (`pairDefend` 0.5) scored
 * 41.3% (36.7-45.8%) with us standing still between them and 37.0% of 200 with a reply; counting our own pairs
 * too (`pairAttack`), 44.5% and 50.0% of 200. All four kept walls back and fell behind in the race. None is in
 * hard or expert; the named players use some (hard.ts STYLES), where playing differently is the point.
 */
export const tuning = {
  wall: 0.8, // the last wall in hand, in steps
  later: 0.5, // a wall threat the other side must answer first counts this much
  threats: 1, // weight of both sides' best wall threat
  decay: 1.05, // each further wall in hand is worth this many times the one before it
  // The rest are off in the plain hard computer; its styles (hard.ts) turn them on. Two pawns only.
  net: 0, // 1: a wall threat counts net of the detour the same wall forces on its placer (Board.netThreat)
  pairDefend: 0, // weight of the rival's best two walls in a row against us (Board.doubleThreat)
  pairAttack: 0, // weight of our best two walls in a row against the rival
  pairWidth: 6, // first walls tried for a pair, those cutting the most shortest paths: more costs search depth
  pairReply: 1, // 1: the target answers the first wall of a pair, staying or stepping on
};
export type Tuning = typeof tuning;

/**
 * What `k` walls in hand are worth, in steps: `wall` for the last one, times `decay` for each one beyond it.
 * Only with two pawns in play: with more, the multi suite did no better for it (127/320 against 140/320 flat).
 */
function worth(k: number, duel: boolean): number {
  const { wall } = tuning;
  const decay = duel ? tuning.decay : 1;
  let sum = 0;
  for (let i = 0, w = wall; i < k; i++, w *= decay) sum += w;
  return sum;
}

export const clock = Date.now; // taken at load, so fake test timers can't stop it
export class Timeout extends Error {}

/** A turn in board terms: a step to square `to` (`wall` -1), or wall key `wall` (`to` -1). */
export type Move = { seat: number; to: number; wall: number };

/** Plays `m`; returns what `revert` needs. */
export function apply(b: Board, m: Move): number {
  if (m.wall >= 0) {
    b.place(m.wall);
    b.left[m.seat]--;
    return -1;
  }
  const from = b.pawns[m.seat];
  b.pawns[m.seat] = m.to;
  return from;
}

export function revert(b: Board, m: Move, from: number): void {
  if (m.wall >= 0) {
    b.lift(m.wall);
    b.left[m.seat]++;
  } else {
    b.pawns[m.seat] = from;
  }
}

/** Seats still in play other than `seat`, in turn order after it. */
export function rivalsOf(b: Board, seat: number): number[] {
  const n = b.pawns.length;
  return Array.from({ length: n - 1 }, (_, i) => (seat + 1 + i) % n).filter((s) => b.pawns[s] >= 0);
}

/** True when the seat can step onto its goal right now. */
export function canWin(b: Board, maps: Int16Array[], seat: number): boolean {
  return b.steps(seat).some((to) => maps[seat][to] === 0);
}

/**
 * Higher is better for `me`: the race against its closest rival, walls in hand, tempo, and with `threats`
 * the best wall each side could still cash in (counted in full for the side to move). The tuning's `net`
 * and `pair` weights, for two pawns, refine those threats.
 */
export function staticValue(b: Board, maps: Int16Array[], me: number, rivals: number[], meNext: boolean, threats: boolean, atLeast = Infinity): number {
  const mine = maps[me][b.pawns[me]];
  let lead = FAR;
  let leader = rivals[0];
  let sum = 0;
  for (const r of rivals) {
    const d = maps[r][b.pawns[r]];
    sum += d;
    if (d < lead || (d === lead && b.left[r] > b.left[leader])) { lead = d; leader = r; }
  }
  const { later } = tuning;
  const duel = rivals.length === 1;
  let value = lead - mine + (meNext ? TEMPO : -TEMPO) + worth(b.left[me], duel) - worth(b.left[leader], duel);
  if (rivals.length > 1) value += 0.01 * sum;
  if (!threats) return value;
  // Placing a wall costs a turn and the wall: what the placer's walls in hand lose by it.
  const cash = (seat: number) => {
    const k = Math.max(1, b.left[seat]);
    return 1 + worth(k, duel) - worth(k - 1, duel);
  };
  const net = duel && tuning.net > 0;
  const threat = (seat: number, placer: number) => (net ? b.netThreat(seat, maps[seat], placer, maps[placer]) : b.threat(seat, maps[seat]));
  let exposed = rivals.some((r) => b.left[r] > 0) ? Math.max(0, threat(me, leader) - cash(leader)) : 0;
  // Two walls in a row cost their placer two turns and two walls.
  const pair = (seat: number, placer: number) => {
    const k = b.left[placer];
    return b.doubleThreat(seat, maps[seat], placer, maps[placer], tuning.pairWidth, tuning.pairReply > 0) - 2 - worth(k, duel) + worth(k - 2, duel);
  };
  if (duel && tuning.pairDefend > 0 && b.left[leader] >= 2) exposed = Math.max(exposed, tuning.pairDefend * pair(me, leader));
  // Our threat only adds: when the value is at least `atLeast` without it, that bound will do.
  const low = value - tuning.threats * (meNext ? later * exposed : exposed);
  if (low >= atLeast) return low;
  let attack = b.left[me] > 0 ? Math.max(0, threat(leader, me) - cash(me)) : 0;
  if (duel && tuning.pairAttack > 0 && b.left[me] >= 2) attack = Math.max(attack, tuning.pairAttack * pair(leader, me));
  return value + tuning.threats * (meNext ? attack - later * exposed : later * attack - exposed);
}

/** The rivals within two steps of the closest one: the ones worth walling. */
export function contenders(b: Board, maps: Int16Array[], rivals: number[]): number[] {
  const d = (r: number) => maps[r][b.pawns[r]];
  const lead = Math.min(...rivals.map(d));
  return rivals.filter((r) => d(r) <= lead + 2);
}

/**
 * Walls worth trying for `seat`: across the targets' shortest paths, those cutting the most paths first
 * (and across near-shortest paths too when `wide`), then with `guard` the walls that jam a cut of the
 * seat's own paths before a rival can make it.
 */
export function wallKeys(b: Board, maps: Int16Array[], seat: number, targets: number[], guard: boolean, wide: boolean): number[] {
  const keys = new Set<number>();
  for (const t of targets) {
    for (const k of b.cutOrder(t, maps[t])) keys.add(k);
    if (wide) b.cutters(t, maps[t], keys, 2);
  }
  if (guard) {
    const threats = new Set<number>();
    b.cutters(seat, maps[seat], threats);
    for (const k of threats) for (const j of b.blockers(k)) if (!threats.has(j)) keys.add(j);
  }
  return [...keys];
}

type Choice = Move & { maps: Int16Array[]; score: number; exact?: number };

/** A searched position: its value to `depth`, whether that is exact or a bound, and the best move found. */
type Entry = { depth: number; value: number; bound: 'exact' | 'lower' | 'upper'; best: number };
const code = (m: Move) => (m.wall >= 0 ? m.wall : -1 - m.to);

/** Alpha-beta search for two pawns. Values are always from the root's side. */
export class Duel {
  deadline = Infinity; // set once the root choices are listed, which must finish
  private nodes = 0;
  private readonly b: Board;
  private readonly root: number;
  private readonly rival: number;
  // Transposition table: walls placed in another order, or a deeper iteration, meet the same positions.
  private readonly table = new Map<string, Entry>();
  private replyBest = -1; // the refutation lastReply found, for the table

  constructor(b: Board, root: number, rival: number) {
    this.b = b;
    this.root = root;
    this.rival = rival;
  }

  private tick(): void {
    if ((++this.nodes & 15) === 0 && clock() > this.deadline) throw new Timeout();
  }

  /** A side about to move that can step onto its goal has won; otherwise the static value. */
  private leaf(maps: Int16Array[], rootNext: boolean, ply: number, threats = true, atLeast = Infinity): number {
    if (canWin(this.b, maps, rootNext ? this.root : this.rival)) return rootNext ? WIN - ply : ply - WIN;
    return staticValue(this.b, maps, this.root, [this.rival], rootNext, threats, atLeast);
  }

  private choice(m: Move, maps: Int16Array[], ply: number): Choice {
    const from = apply(this.b, m);
    const score = this.leaf(maps, m.seat !== this.root, ply + 1, false);
    revert(this.b, m, from);
    return { ...m, maps, score };
  }

  /** The full static value after choice `c`. */
  exact(c: Choice, ply: number): number {
    if (c.exact !== undefined) return c.exact;
    const from = apply(this.b, c);
    try {
      return (c.exact = this.leaf(c.maps, c.seat !== this.root, ply));
    } finally {
      revert(this.b, c, from);
    }
  }

  /** Every step and the walls worth trying for the side to move (see wallKeys). */
  children(maps: Int16Array[], rootMoves: boolean, guard: boolean, wide: boolean, ply: number): Choice[] {
    const b = this.b;
    const seat = rootMoves ? this.root : this.rival;
    const out = b.steps(seat).map((to) => this.choice({ seat, to, wall: -1 }, maps, ply));
    if (b.left[seat] <= 0) return out;
    for (const wall of wallKeys(b, maps, seat, [rootMoves ? this.rival : this.root], guard, wide)) {
      this.tick();
      if (!b.fits(wall)) continue;
      b.place(wall);
      const next = b.maps();
      b.lift(wall);
      if (next) out.push(this.choice({ seat, to: -1, wall }, next, ply));
    }
    return out;
  }

  /** The root's value after choice `c`, searched `depth` more plies. */
  score(c: Choice, depth: number, alpha: number, beta: number, ply: number): number {
    const from = apply(this.b, c);
    try {
      return this.value(c.maps, depth, alpha, beta, c.seat !== this.root, ply);
    } finally {
      revert(this.b, c, from);
    }
  }

  private key(rootMoves: boolean): string {
    const b = this.b;
    return `${b.wallsKey()},${b.pawns[this.root]},${b.pawns[this.rival]},${b.left[this.root]},${b.left[this.rival]},${rootMoves ? 1 : 0}`;
  }

  private value(maps: Int16Array[], depth: number, alpha: number, beta: number, rootMoves: boolean, ply: number): number {
    this.tick();
    if (depth === 0) return this.leaf(maps, rootMoves, ply);
    // Above the leaves only a win matters here, and the static value's threats are its dear part.
    if (canWin(this.b, maps, rootMoves ? this.root : this.rival)) return rootMoves ? WIN - ply : ply - WIN;
    const key = this.key(rootMoves);
    const hit = this.table.get(key);
    if (hit && hit.depth >= depth) {
      if (hit.bound === 'exact') return hit.value;
      if (hit.bound === 'lower' && hit.value >= beta) return hit.value;
      if (hit.bound === 'upper' && hit.value <= alpha) return hit.value;
    }
    const [alpha0, beta0] = [alpha, beta];
    let best = -1;
    if (depth === 1 && !rootMoves) {
      beta = this.lastReply(maps, alpha, beta, ply, hit?.best ?? -1);
      best = this.replyBest;
    } else {
      const list = this.children(maps, rootMoves, depth >= 2, ply <= 1, ply);
      if (!list.length) return this.value(maps, depth - 1, alpha, beta, !rootMoves, ply + 1); // a forced pass
      list.sort((a, c) => (rootMoves ? c.score - a.score : a.score - c.score));
      const first = hit ? list.findIndex((c) => code(c) === hit.best) : -1;
      if (first > 0) list.unshift(...list.splice(first, 1));
      for (const c of list) {
        const v = depth === 1 ? this.exact(c, ply + 1) : this.score(c, depth - 1, alpha, beta, ply + 1);
        if (rootMoves ? v > alpha : v < beta) best = code(c);
        if (rootMoves) alpha = Math.max(alpha, v);
        else beta = Math.min(beta, v);
        if (alpha >= beta) break;
      }
    }
    const value = rootMoves ? alpha : beta;
    if (this.table.size > 300_000) this.table.clear();
    const bound = value <= alpha0 ? 'upper' : value >= beta0 ? 'lower' : 'exact';
    this.table.set(key, { depth, value, bound, best });
    return value;
  }

  /**
   * The rival's last reply before the leaves: try the walls that cut most of our shortest paths first,
   * then steps, and stop at the first reply that refutes our move.
   */
  private lastReply(maps: Int16Array[], alpha: number, beta: number, ply: number, tryFirst: number): number {
    const b = this.b;
    const seat = this.rival;
    let any = false;
    this.replyBest = -1;
    const consider = (m: Move, next: Int16Array[]) => {
      any = true;
      // Only a reply worth less than beta matters, so a bound at or above it will do.
      const from = apply(b, m);
      const v = this.leaf(next, true, ply + 1, true, beta);
      revert(b, m, from);
      if (v < beta) { beta = v; this.replyBest = code(m); }
      return alpha >= beta;
    };
    const steps = b.steps(seat);
    if (tryFirst < -1 && steps.includes(-1 - tryFirst) && consider({ seat, to: -1 - tryFirst, wall: -1 }, maps)) return beta;
    if (b.left[seat] > 0) {
      const walls = wallKeys(b, maps, seat, [this.root], false, ply <= 1);
      if (tryFirst >= 0 && walls.includes(tryFirst)) walls.unshift(...walls.splice(walls.indexOf(tryFirst), 1));
      for (const wall of walls) {
        this.tick();
        if (!b.fits(wall)) continue;
        b.place(wall);
        const next = b.maps();
        b.lift(wall);
        if (next && consider({ seat, to: -1, wall }, next)) return beta;
      }
    }
    for (const to of steps) if (consider({ seat, to, wall: -1 }, maps)) return beta;
    return any ? beta : this.value(maps, 0, alpha, beta, true, ply + 1); // a forced pass
  }
}
