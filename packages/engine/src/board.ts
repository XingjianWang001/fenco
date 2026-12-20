import { targetsOf, type GameState, type Wall } from './game.ts';

// A mutable, array-backed copy of the rules for the hard computer's search.
// Squares are indexed y * n + x. Walls are keyed `slot * 2 + (vertical ? 1 : 0)`, slot = y * (n - 1) + x.

export const FAR = 9999; // distance from a square that can't reach the goal
const E = 0, W = 1, S = 2;

// Zobrist numbers per wall key, from a fixed seed so runs repeat. The generator must not be linear (as
// xorshift is): the second table would then be a function of the first, leaving the key 32 bits, and
// colliding keys hand out another wall set's distance maps.
const ZOBRIST: Int32Array[] = (() => {
  let seed = 0x2545f491;
  const next = () => { // mulberry32
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return t ^ (t >>> 14);
  };
  const size = 2 * 10 * 10; // enough for an 11x11 board
  return [Int32Array.from({ length: size }, next), Int32Array.from({ length: size }, next)];
})();

export class Board {
  readonly n: number;
  readonly m: number;
  readonly cut: Uint8Array; // per square: 1 = wall on its east side, 2 = wall on its south side
  readonly slot: Uint8Array; // per groove crossing: 0 empty, 1 horizontal, 2 vertical
  readonly targets: number[][];
  readonly pawns: number[]; // square per seat, -1 once out
  readonly left: number[];
  searches = 0; // breadth-first searches so far, the unit of work a deadline is checked against
  private hash = [0, 0]; // Zobrist hash of the standing walls
  private readonly queue: Int32Array;
  private readonly ahead: Float64Array; // shortest paths from the pawn to each square
  private readonly behind: Float64Array; // shortest paths from each square to the goal
  private readonly order: Int32Array;
  private readonly through: Float64Array; // shortest paths each wall would cut
  private readonly touched: Int32Array;
  // For route: per square its distance so far and the search that set it, the search that closed it, and
  // the open squares as lists per f, chained through link.
  private readonly gap: Int32Array;
  private readonly stamp: Int32Array;
  private readonly closed: Int32Array;
  private readonly heads: Int32Array;
  private readonly link: Int32Array;
  private readonly node: Int32Array;
  private marks = 0;
  // Both depend only on the walls (and, for a threat, the pawn's square), so transposed lines share them.
  private readonly mapCache = new Map<number, Int16Array[]>();
  private readonly threatCache = new Map<number, Int8Array>();
  private readonly netCache = new Map<number, Map<number, number>>(); // netThreat, by walls then pawns' squares
  private readonly doubleCache = new Map<number, Map<number, number>>(); // doubleThreat, the same way

  constructor(game: GameState) {
    const n = (this.n = game.size);
    this.m = n - 1;
    this.cut = new Uint8Array(n * n);
    this.slot = new Uint8Array(this.m * this.m);
    this.queue = new Int32Array(n * n);
    this.ahead = new Float64Array(n * n);
    this.behind = new Float64Array(n * n);
    this.order = new Int32Array(n * n);
    this.through = new Float64Array(2 * this.m * this.m);
    this.touched = new Int32Array(2 * this.m * this.m);
    this.gap = new Int32Array(n * n);
    this.stamp = new Int32Array(n * n);
    this.closed = new Int32Array(n * n);
    this.heads = new Int32Array(2 * n * n + 1); // f = g + base: each below n * n on a reachable square
    this.link = new Int32Array(4 * n * n + 1); // a square is pushed at most once per neighbour, plus the start
    this.node = new Int32Array(4 * n * n + 1);
    this.targets = game.pawns.map((_, s) => targetsOf(game, s).map((p) => p.y * n + p.x));
    this.pawns = game.pawns.map((p) => (p ? p.y * n + p.x : -1));
    this.left = [...game.wallsLeft];
    for (const w of game.walls) this.place(this.key(w));
  }

  key(w: Wall): number {
    return ((w.y * this.m + w.x) << 1) | (w.o === 'v' ? 1 : 0);
  }

  wall(key: number): Wall {
    const s = key >> 1;
    return { x: s % this.m, y: Math.floor(s / this.m), o: key & 1 ? 'v' : 'h' };
  }

  /** Every standing wall's key, ascending. */
  walls(): number[] {
    const out: number[] = [];
    for (let s = 0; s < this.slot.length; s++) if (this.slot[s]) out.push((s << 1) | (this.slot[s] - 1));
    return out;
  }

  /** The square one step from `i` in direction `d` (east, west, south, north), or -1 past the edge or through a wall. */
  step(i: number, d: number): number {
    const n = this.n;
    switch (d) {
      case E: return i % n < n - 1 && !(this.cut[i] & 1) ? i + 1 : -1;
      case W: return i % n > 0 && !(this.cut[i - 1] & 1) ? i - 1 : -1;
      case S: return i < n * (n - 1) && !(this.cut[i] & 2) ? i + n : -1;
      default: return i >= n && !(this.cut[i - n] & 2) ? i - n : -1;
    }
  }

  /** No overlap or cross with a standing wall; paths are checked separately. */
  fits(key: number): boolean {
    const s = key >> 1;
    const m = this.m;
    if (this.slot[s]) return false;
    if (key & 1) return !(s >= m && this.slot[s - m] === 2) && !(s < m * (m - 1) && this.slot[s + m] === 2);
    return !(s % m > 0 && this.slot[s - 1] === 1) && !(s % m < m - 1 && this.slot[s + 1] === 1);
  }

  place(key: number): void {
    this.mark(key, true);
  }

  lift(key: number): void {
    this.mark(key, false);
  }

  private mark(key: number, on: boolean): void {
    const s = key >> 1;
    const a = Math.floor(s / this.m) * this.n + (s % this.m);
    const [b, bit] = key & 1 ? [a + this.n, 1] : [a + 1, 2];
    this.slot[s] = on ? (key & 1 ? 2 : 1) : 0;
    this.hash[0] ^= ZOBRIST[0][key];
    this.hash[1] ^= ZOBRIST[1][key];
    for (const i of [a, b]) this.cut[i] = on ? this.cut[i] | bit : this.cut[i] & ~bit;
  }

  /** Squares the seat's pawn may step to. Same rules as legalMoves in game.ts. */
  steps(seat: number): number[] {
    const from = this.pawns[seat];
    const out: number[] = [];
    if (from < 0) return out;
    const taken = (i: number) => this.pawns.includes(i);
    const add = (i: number) => { if (!taken(i) && !out.includes(i)) out.push(i); };
    for (let d = 0; d < 4; d++) {
      const next = this.step(from, d);
      if (next < 0) continue;
      if (!taken(next)) { add(next); continue; }
      const behind = this.step(next, d);
      if (behind >= 0 && !taken(behind)) { add(behind); continue; }
      for (const side of d < 2 ? [2, 3] : [0, 1]) {
        const p = this.step(next, side);
        if (p >= 0) add(p);
      }
    }
    return out;
  }

  /** Wall-only distance from every square to the nearest of `sources`. */
  spread(sources: number[]): Int16Array {
    this.searches++;
    const n = this.n;
    const last = n * (n - 1);
    const cut = this.cut;
    const out = new Int16Array(n * n).fill(FAR);
    const q = this.queue;
    let tail = 0;
    for (const g of sources) { out[g] = 0; q[tail++] = g; }
    for (let head = 0; head < tail; head++) {
      const i = q[head];
      const d = out[i] + 1;
      const x = i % n;
      if (x < n - 1 && !(cut[i] & 1) && out[i + 1] > d) { out[i + 1] = d; q[tail++] = i + 1; }
      if (x > 0 && !(cut[i - 1] & 1) && out[i - 1] > d) { out[i - 1] = d; q[tail++] = i - 1; }
      if (i < last && !(cut[i] & 2) && out[i + n] > d) { out[i + n] = d; q[tail++] = i + n; }
      if (i >= n && !(cut[i - n] & 2) && out[i - n] > d) { out[i - n] = d; q[tail++] = i - n; }
    }
    return out;
  }

  /** The standing walls as one number. */
  wallsKey(): number {
    return (this.hash[0] >>> 0) * 0x200000 + (this.hash[1] & 0x1fffff);
  }

  /** Distance maps to every seat's goal, or null when a wall has sealed an in-play pawn off. Don't modify them. */
  maps(): Int16Array[] | null {
    const key = this.wallsKey();
    let maps = this.mapCache.get(key);
    if (!maps) {
      if (this.mapCache.size > 40_000) this.mapCache.clear();
      maps = this.targets.map((t) => this.spread(t));
      this.mapCache.set(key, maps);
    }
    for (let s = 0; s < this.pawns.length; s++) if (this.pawns[s] >= 0 && maps[s][this.pawns[s]] >= FAR) return null;
    return maps;
  }

  /** Calls `visit` with each (of up to two) walls that could stand across the step from `i` in direction `d`. */
  private across(i: number, d: number, visit: (key: number) => void): void {
    const x = i % this.n;
    const y = Math.floor(i / this.n);
    const m = this.m;
    const v = d < 2 ? 1 : 0;
    const [ax, ay, bx, by] = d === E ? [x, y - 1, x, y] : d === W ? [x - 1, y - 1, x - 1, y] : d === S ? [x - 1, y, x, y] : [x - 1, y - 1, x, y - 1];
    if (ax >= 0 && ay >= 0 && ax < m && ay < m) visit(((ay * m + ax) << 1) | v);
    if (bx >= 0 && by >= 0 && bx < m && by < m) visit(((by * m + bx) << 1) | v);
  }

  /** Walls across any step of a route at most `slack` longer than the seat's shortest. Slack 0: walls that touch a shortest path. */
  cutters(seat: number, map: Int16Array, into: Set<number>, slack = 0): void {
    const from = this.pawns[seat];
    const limit = map[from] + slack;
    const near = slack ? this.spread([from]) : null;
    const reach = (i: number) => (near ? near[i] : limit - map[i]); // with no slack: a square of the shortest-path DAG
    const seen = new Uint8Array(this.n * this.n);
    const stack = [from];
    seen[from] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      if (map[i] === 0) continue;
      for (let d = 0; d < 4; d++) {
        const j = this.step(i, d);
        if (j < 0 || reach(i) + 1 + map[j] > limit) continue;
        this.across(i, d, (k) => into.add(k));
        if (!seen[j]) { seen[j] = 1; stack.push(j); }
      }
    }
  }

  /** Walls that would make `key` unplaceable: the cross on its slot, or an overlap one slot along. */
  blockers(key: number): number[] {
    const s = key >> 1;
    const m = this.m;
    const out = [key ^ 1];
    if (key & 1) {
      if (s >= m) out.push(key - 2 * m);
      if (s < m * (m - 1)) out.push(key + 2 * m);
    } else {
      if (s % m > 0) out.push(key - 2);
      if (s % m < m - 1) out.push(key + 2);
    }
    return out;
  }

  /**
   * How many steps one more legal wall could add to the seat's route. A wall can only lengthen the route
   * if it cuts every shortest path, so count paths through each step and measure only walls that cut them all.
   */
  threat(seat: number, map: Int16Array): number {
    const from = this.pawns[seat];
    const cells = this.n * this.n;
    const wk = this.wallsKey();
    let cache = this.threatCache.get(wk);
    if (!cache) {
      if (this.threatCache.size > 40_000) this.threatCache.clear();
      cache = new Int8Array(this.pawns.length * cells).fill(-1);
      this.threatCache.set(wk, cache);
    }
    const slot = seat * cells + from;
    if (cache[slot] < 0) cache[slot] = Math.min(127, this.measureThreat(seat, map));
    return cache[slot];
  }

  /**
   * Like threat, but what one wall could gain `placer` against the seat: the steps it adds to the seat's
   * route less the steps it adds to the placer's own (`placerMap` is the placer's distance map). A wall
   * across both pawns' routes is worth far less to its placer than threat says.
   */
  netThreat(seat: number, map: Int16Array, placer: number, placerMap: Int16Array): number {
    return this.remember(this.netCache, seat, placer, () => this.measureThreat(seat, map, placer, placerMap));
  }

  /**
   * Like netThreat, but for two walls in a row with the seat standing still between them: a first wall
   * across one of its shortest paths, then the best second wall. Catches the setup walls and corridors
   * that a single wall misses, where the first wall alone adds little.
   */
  doubleThreat(seat: number, map: Int16Array, placer: number, placerMap: Int16Array, width = Infinity, reply = false): number {
    return this.remember(this.doubleCache, seat, placer, () => {
      const from = this.pawns[seat];
      const at = this.pawns[placer];
      if (map[from] === 0) return 0;
      let best = 0;
      let tried = 0;
      for (const key of this.cutOrder(seat, map)) {
        if (tried >= width) break;
        if (!this.fits(key)) continue;
        tried++;
        this.place(key);
        const maps = this.maps();
        if (maps) {
          const first = maps[seat][from] - map[from] - (maps[placer][at] - placerMap[at]);
          let second = this.netThreat(seat, maps[seat], placer, maps[placer]);
          if (reply) {
            // The seat answers the first wall: it stays (a wall of its own, say) or steps down its new
            // route, whichever leaves the second wall least.
            for (let d = 0; d < 4; d++) {
              const j = this.step(from, d);
              if (j < 0 || j === at || maps[seat][j] !== maps[seat][from] - 1) continue;
              this.pawns[seat] = j;
              second = Math.min(second, this.netThreat(seat, maps[seat], placer, maps[placer]));
              this.pawns[seat] = from;
            }
          }
          best = Math.max(best, first + second);
        }
        this.lift(key);
      }
      return best;
    });
  }

  /** A seat-against-placer value cached by the walls and both pawns' squares. */
  private remember(store: Map<number, Map<number, number>>, seat: number, placer: number, measure: () => number): number {
    const cells = this.n * this.n;
    const wk = this.wallsKey();
    let cache = store.get(wk);
    if (!cache) {
      if (store.size > 40_000) store.clear();
      cache = new Map();
      store.set(wk, cache);
    }
    const slot = ((seat * this.pawns.length + placer) * cells + this.pawns[seat]) * cells + this.pawns[placer];
    let v = cache.get(slot);
    if (v === undefined) cache.set(slot, (v = measure()));
    return v;
  }

  /**
   * Counts, for each wall across a step of the seat's shortest paths, how many of those paths it cuts.
   * Leaves the counts in `through` for the `marked` keys listed in `touched`; the caller must zero them.
   */
  private countCuts(seat: number, map: Int16Array): { marked: number; total: number } {
    const from = this.pawns[seat];
    const { ahead, behind, order, through, touched } = this;
    ahead.fill(0);
    // Squares of the shortest-path DAG in order of distance from the pawn, with path counts from it.
    let count = 0;
    order[count++] = from;
    ahead[from] = 1;
    for (let k = 0; k < count; k++) {
      const i = order[k];
      for (let d = 0; d < 4; d++) {
        const j = this.step(i, d);
        if (j < 0 || map[j] !== map[i] - 1) continue;
        if (ahead[j] === 0) order[count++] = j;
        ahead[j] += ahead[i];
      }
    }
    for (let k = count - 1; k >= 0; k--) {
      const i = order[k];
      if (map[i] === 0) { behind[i] = 1; continue; }
      let paths = 0;
      for (let d = 0; d < 4; d++) {
        const j = this.step(i, d);
        if (j >= 0 && map[j] === map[i] - 1) paths += behind[j];
      }
      behind[i] = paths;
    }
    let marked = 0;
    for (let k = 0; k < count; k++) {
      const i = order[k];
      if (map[i] === 0) continue;
      for (let d = 0; d < 4; d++) {
        const j = this.step(i, d);
        if (j < 0 || map[j] !== map[i] - 1) continue;
        const paths = ahead[i] * behind[j];
        this.across(i, d, (key) => {
          if (through[key] === 0) touched[marked++] = key;
          through[key] += paths;
        });
      }
    }
    return { marked, total: behind[from] };
  }

  /** Walls across the seat's shortest paths, those cutting the most paths first. */
  cutOrder(seat: number, map: Int16Array): number[] {
    if (map[this.pawns[seat]] === 0) return [];
    const { marked } = this.countCuts(seat, map);
    const keys = Array.from(this.touched.subarray(0, marked));
    const share = new Map(keys.map((k) => [k, this.through[k]]));
    for (const k of keys) this.through[k] = 0;
    return keys.sort((a, b) => share.get(b)! - share.get(a)!);
  }

  /** The worst single wall for the seat; with `placer`, net of the steps it adds to the placer's route. */
  private measureThreat(seat: number, map: Int16Array, placer = -1, placerMap?: Int16Array): number {
    const from = this.pawns[seat];
    const d0 = map[from];
    if (d0 === 0) return 0;
    const at = placer >= 0 ? this.pawns[placer] : -1;
    const base = this.maps()!; // the position stands, so nobody is walled off
    const { marked, total } = this.countCuts(seat, map);
    const { through, touched } = this;
    let worst = 0;
    for (let t = 0; t < marked; t++) {
      const key = touched[t];
      const paths = through[key];
      through[key] = 0;
      if (paths < total - 0.5 || !this.fits(key)) continue;
      this.place(key);
      const d = this.route(from, map);
      // The placer's detour only lowers the gain, so a wall that can't beat `worst` before it is skipped.
      if (d < FAR && d - d0 > worst) {
        const gain = at < 0 ? d - d0 : d - d0 - (this.route(at, placerMap!) - placerMap![at]);
        if (gain > worst && this.everyoneThrough(base)) worst = gain;
      }
      this.lift(key);
    }
    return worst;
  }

  /** Every pawn in play still reaches its goal; `base` are the maps from before the latest walls. */
  private everyoneThrough(base: Int16Array[]): boolean {
    for (let s = 0; s < this.pawns.length; s++) if (this.pawns[s] >= 0 && this.route(this.pawns[s], base[s]) >= FAR) return false;
    return true;
  }

  /**
   * The length of the shortest route from `from` to a square where `base` is 0, or FAR when walled off.
   * `base` must be a distance map taken under some of the standing walls: walls only lengthen routes, so it
   * never overestimates, and an A* search led by it can stop at the first goal square it takes, long
   * before a whole new map would be done.
   */
  route(from: number, base: Int16Array): number {
    this.searches++;
    const n = this.n;
    const last = n * (n - 1);
    const { cut, gap, stamp, closed, heads, link, node } = this;
    const mark = ++this.marks;
    const top = heads.length;
    heads.fill(-1);
    if (base[from] >= top) return FAR;
    gap[from] = 0;
    stamp[from] = mark;
    node[0] = from;
    link[0] = -1;
    heads[base[from]] = 0;
    let entries = 1;
    // With a consistent guide, f = g + base never falls along a route, so buckets are taken in order.
    for (let f = base[from]; f < top; f++) {
      while (heads[f] >= 0) {
        const e = heads[f];
        heads[f] = link[e];
        const i = node[e];
        if (closed[i] === mark) continue;
        closed[i] = mark;
        if (base[i] === 0) return gap[i];
        const g = gap[i] + 1;
        const x = i % n;
        for (let d = 0; d < 4; d++) {
          let j: number;
          if (d === 0) { if (x === n - 1 || cut[i] & 1) continue; j = i + 1; }
          else if (d === 1) { if (x === 0 || cut[i - 1] & 1) continue; j = i - 1; }
          else if (d === 2) { if (i >= last || cut[i] & 2) continue; j = i + n; }
          else { if (i < n || cut[i - n] & 2) continue; j = i - n; }
          if (closed[j] === mark || (stamp[j] === mark && gap[j] <= g)) continue;
          const fj = g + base[j];
          if (fj >= top) continue; // off the guide's map: can't lead to a goal
          gap[j] = g;
          stamp[j] = mark;
          node[entries] = j;
          link[entries] = heads[fj];
          heads[fj] = entries++;
        }
      }
    }
    return FAR;
  }
}
