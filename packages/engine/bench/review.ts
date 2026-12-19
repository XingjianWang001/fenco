// Reviews a game record copied from Fenco's replay screen ("复制文字" / "Copy as text"), turn by turn.
//   node packages/engine/bench/review.ts <record.txt> [who=all|<name>] [deepMs=5000] [playouts=0]
// For every two-pawn turn of the chosen player(s) it reports:
//   live:  what the shipped hard computer plays here (its own 0.65 s budget);
//   deep:  the best choice of a longer search, with the full value of the played turn, the live choice
//          and the deep best, in steps for the mover; "loss" is how much the played turn gave away.
// The deep search shares the live evaluation, so it finds turns the live search was too shallow for,
// not misjudged positions. playouts=N checks those: N hard-vs-hard games from after the played turn
// and from after the deep best, each side's win share reported. Not part of `pnpm test`.
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { parseRecord } from '../../client/src/log.ts';
import { cellToView, wallToView } from '../../client/src/view.ts';
import { Board } from '../src/board.ts';
import { solveRace } from '../src/endgame.ts';
import { applyTurn, type GameState, type Turn } from '../src/game.ts';
import { hardComputerTurn, positionKey } from '../src/hard.ts';
import { Duel, Timeout, WIN, type Move } from '../src/search.ts';

export type Review = {
  n: number; // turn number in the record, from 1
  seat: number;
  played: Turn;
  live: Turn;
  deep: Turn;
  depth: number; // deepest finished search; 0 for a solved race
  values: { played: number; live: number; deep: number };
  loss: number; // deep best minus played, in steps
  liveLoss: number; // deep best minus the live choice
  playouts?: { played: number; deep: number; games: number }; // win share of the mover
};

const same = (a: Turn, b: Turn) =>
  a.type === b.type &&
  (a.type !== 'move' || b.type !== 'move' || (a.to.x === b.to.x && a.to.y === b.to.y)) &&
  (a.type !== 'wall' || b.type !== 'wall' || (a.wall.x === b.wall.x && a.wall.y === b.wall.y && a.wall.o === b.wall.o));

function seeded(seed: number): () => number {
  let r = seed >>> 0 || 1;
  return () => ((r = (Math.imul(r, 1103515245) + 12345) >>> 0) / 4294967296);
}

/** A turn in the record's own words-free form, from the reader's chair: "(5,8)", "横(4,5)(5,5)", "竖(4,5)(4,6)". */
export function show(t: Turn, size: number, turns: number): string {
  if (t.type === 'pass') return '跳过';
  if (t.type === 'move') {
    const p = cellToView(t.to, size, turns);
    return `走(${p.x + 1},${p.y + 1})`;
  }
  const { x, y, o } = wallToView(t.wall, size, turns);
  return o === 'h' ? `横(${x + 1},${y + 1})(${x + 2},${y + 1})` : `竖(${x + 1},${y + 1})(${x + 1},${y + 2})`;
}

/** Full values (in steps, for `seat`) of the given turns and of the deep best, by iterative deepening until `ms`. */
function deepValues(game: GameState, seat: number, wanted: Turn[], ms: number): { best: Turn; values: number[]; depth: number } {
  const b = new Board(game);
  const maps = b.maps()!;
  const rival = game.pawns.findIndex((p, i) => p && i !== seat);
  const turnOf = (m: Move): Turn => (m.wall < 0 ? { type: 'move', to: { x: m.to % b.n, y: Math.floor(m.to / b.n) } } : { type: 'wall', wall: b.wall(m.wall) });
  const search = new Duel(b, seat, rival);
  const root = search.children(maps, true, true, true, 0);
  // A turn the search doesn't list (a wall it never considers) is searched all the same.
  const choices = wanted.map((t) => {
    const found = root.find((c) => same(turnOf(c), t));
    if (found) return found;
    const m: Move = t.type === 'move' ? { seat, to: t.to.y * b.n + t.to.x, wall: -1 } : { seat, to: -1, wall: b.key((t as Extract<Turn, { type: 'wall' }>).wall) };
    let next = maps;
    if (m.wall >= 0) {
      b.place(m.wall);
      next = b.maps()!;
      b.lift(m.wall);
    }
    const c = { ...m, maps: next, score: 0 } as (typeof root)[number];
    root.push(c);
    return c;
  });

  // A step onto the goal wins at once; the searches below assume nobody has won yet.
  const goal = root.find((c) => c.wall < 0 && maps[seat][c.to] === 0);
  if (goal) return { best: turnOf(goal), values: [...choices.map((c) => (c.wall < 0 && maps[seat][c.to] === 0 ? WIN - 1 : -WIN)), WIN - 1], depth: 0 };

  // No walls left on either side: the race is solved exactly, a win worth WIN less the plies it takes.
  if (b.left[seat] === 0 && b.left[rival] === 0) {
    const race = solveRace(b, [seat, rival]);
    const value = (c: Move) => {
      const v = -race.value(c.to, b.pawns[rival], 1); // +k: we win k plies on; -k: we lose
      return v > 0 ? WIN - v : v < 0 ? -WIN - v : 0;
    };
    const best = root.reduce((x, y) => (value(y) > value(x) ? y : x));
    return { best: turnOf(best), values: [...choices.map(value), value(best)], depth: 0 };
  }

  for (const c of root) c.score = search.exact(c, 1);
  root.sort((x, y) => y.score - x.score);
  let result = { best: turnOf(root[0]), values: [...choices.map((c) => c.score), root[0].score], depth: 1 };
  search.deadline = Date.now() + ms;
  for (let depth = 2; depth <= 30; depth += 2) {
    try {
      let top = -Infinity;
      let best = root[0];
      const values = new Map<Move, number>();
      for (const c of root) {
        const v = search.score(c, depth - 1, top - 1e-6, Infinity, 1);
        values.set(c, v);
        if (v > top + 1e-9) { top = v; best = c; }
      }
      // Bounds aren't values: search the turns being compared again with the whole window.
      const exact = choices.map((c) => (c === best ? top : search.score(c, depth - 1, -Infinity, Infinity, 1)));
      root.sort((x, y) => values.get(y)! - values.get(x)!);
      result = { best: turnOf(best), values: [...exact, top], depth };
      if (Math.abs(top) > WIN / 2) break;
    } catch (e) {
      if (e instanceof Timeout) break;
      throw e;
    }
  }
  return result;
}

/** Hard against hard from `game`, `games` times with different tie breaks; the share `seat` wins. */
function playouts(game: GameState, seat: number, games: number, ms: number, seed: number): number {
  let won = 0;
  for (let g = 0; g < games; g++) {
    const random = seeded(seed * 31 + g);
    let s = game;
    const history = [positionKey(s)];
    while (s.winner === null && s.turns < game.turns + 200) {
      const next = applyTurn(s, s.turn, hardComputerTurn(s, s.turn, random, { budgetMs: ms, history }));
      if ('error' in next) throw new Error(next.error);
      s = next;
      history.push(positionKey(s));
    }
    if (s.winner === seat) won++;
    else if (s.winner === null) won += 0.5;
  }
  return won / games;
}

export type Job = { n: number; seat: number; before: GameState; played: Turn; history: string[]; deepMs: number; playouts: number; playoutMs: number };

export function review(job: Job): Review {
  const { before, seat, played } = job;
  const live = hardComputerTurn(before, seat, seeded(job.n), { history: job.history });
  const found = deepValues(before, seat, [played, live], job.deepMs);
  let [vPlayed, vLive, vDeep] = found.values;
  let deep = found.best;
  // A turn outside the search's list can beat its best.
  if (vPlayed > vDeep) [deep, vDeep] = [played, vPlayed];
  if (vLive > vDeep) [deep, vDeep] = [live, vLive];
  const r: Review = {
    n: job.n, seat, played, live, deep, depth: found.depth,
    values: { played: vPlayed, live: vLive, deep: vDeep },
    loss: vDeep - vPlayed,
    liveLoss: vDeep - vLive,
  };
  if (job.playouts > 0 && !same(played, deep)) {
    const after = (t: Turn) => {
      const s = applyTurn(before, seat, t);
      if ('error' in s) throw new Error(s.error);
      return s;
    };
    r.playouts = {
      played: playouts(after(played), seat, job.playouts, job.playoutMs, job.n),
      deep: playouts(after(deep), seat, job.playouts, job.playoutMs, job.n),
      games: job.playouts,
    };
  }
  return r;
}

if (!isMainThread) {
  parentPort!.postMessage((workerData as Job[]).map(review));
}

/** Reviews jobs on every core but a few, in record order. */
export async function reviewAll(list: Job[]): Promise<Review[]> {
  const threads = Math.min(list.length, Math.max(1, availableParallelism() - 4));
  const out: Review[] = [];
  await Promise.all(Array.from({ length: threads }, (_, i) => new Promise<void>((resolve, reject) => {
    const w = new Worker(new URL(import.meta.url), { workerData: list.filter((_, j) => j % threads === i) });
    w.on('message', (rs: Review[]) => out.push(...rs));
    w.on('error', reject);
    w.on('exit', () => resolve());
  })));
  return out.sort((a, b) => a.n - b.n);
}

/** Every two-pawn turn of the chosen player(s) in a record, ready to review. */
export function jobsOf(text: string, who: string, deepMs: number, playoutCount: number, playoutMs = 150): { jobs: Job[]; parsed: ReturnType<typeof parseRecord> } {
  const parsed = parseRecord(text);
  const history: string[] = [];
  const jobs: Job[] = [];
  for (const [i, p] of parsed.plays.entries()) {
    history.push(positionKey(p.before));
    const pawns = p.before.pawns.filter(Boolean).length;
    if (p.turn === null || p.turn.type === 'pass' || pawns !== 2) continue;
    if (who !== 'all' && parsed.names[p.seat] !== who) continue;
    jobs.push({ n: i + 1, seat: p.seat, before: p.before, played: p.turn, history: [...history], deepMs, playouts: playoutCount, playoutMs });
  }
  return { jobs, parsed };
}

const isMain = isMainThread && process.argv[1] && new URL(import.meta.url).pathname.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop()!);
if (isMain) {
  const [file, who = 'all', deepArg = '5000', playoutArg = '0'] = process.argv.slice(2);
  if (!file) {
    console.error('usage: node packages/engine/bench/review.ts <record.txt> [who=all|<name>] [deepMs=5000] [playouts=0]');
    process.exit(2);
  }
  const { jobs, parsed } = jobsOf(readFileSync(file, 'utf8'), who, Number(deepArg), Number(playoutArg));
  const size = parsed.end.size;
  const started = performance.now();
  const results = await reviewAll(jobs);
  const f = (v: number) => (Math.abs(v) > WIN / 2 ? (v > 0 ? `胜${Math.round(WIN - v)}` : `负${Math.round(WIN + v)}`) : v.toFixed(2));
  console.log(`players: ${parsed.names.map((n, s) => `${s}=${n}`).join(' ')}; winner: ${parsed.end.winner === null ? '-' : parsed.names[parsed.end.winner]}; reviewed ${results.length} turns in ${((performance.now() - started) / 1000).toFixed(0)}s`);
  console.log('  #  who        played              live                deep best           depth  played/live/deep        loss  liveLoss  playouts(played/deep)');
  for (const r of results) {
    const mark = r.loss >= 1 ? '!!' : r.loss >= 0.4 ? '! ' : '  ';
    const po = r.playouts ? `${(r.playouts.played * 100).toFixed(0)}%/${(r.playouts.deep * 100).toFixed(0)}% of ${r.playouts.games}` : '';
    console.log(
      `${mark}${String(r.n).padStart(3)}  ${parsed.names[r.seat].padEnd(9)}  ${show(r.played, size, parsed.turns).padEnd(18)}  ${show(r.live, size, parsed.turns).padEnd(18)}  ${show(r.deep, size, parsed.turns).padEnd(18)}  ${String(r.depth).padStart(5)}  ${[r.values.played, r.values.live, r.values.deep].map(f).join('/').padEnd(22)}  ${r.loss.toFixed(2).padStart(5)}  ${r.liveLoss.toFixed(2).padStart(8)}  ${po}`,
    );
  }
  const total = (k: 'loss' | 'liveLoss') => results.reduce((s, r) => s + Math.min(r[k], 10), 0).toFixed(1);
  console.log(`total loss (each turn capped at 10 steps): played ${total('loss')}, live ${total('liveLoss')}`);
}
