// Plays the hard computer against sparring partners on every core and prints win rates.
//   node packages/engine/bench/arena.ts [suite=all|duel|duel:<opponent>|box|multi|pair] [games=40] [budgetMs=0, the shipped budget] [subject=new|legacy]
// Not part of `pnpm test`: a full run takes minutes.
// pair: the subject (search.ts tuning plus ARENA_TUNING) against a base hard computer (shipped tuning plus
// ARENA_BASE) from random openings, each opening played twice with the seats swapped, so neither side
// gains from a lopsided opening; reports the score with a 95% interval over the pairs.
import { mkdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { applyTurn, createGame, legalMoves, targetsOf, wallDistance, wallError, type Config, type GameState, type Turn, type Wall } from '../src/game.ts';
import { positionKey } from '../src/hard.ts';
import { tuning } from '../src/search.ts';
import { Board } from '../src/board.ts';
import { hard, hoarder, legacy, normal, racer, schemer, spammer, type Bot } from './bots.ts';

type Job = { suite: string; label: string; opponent: string; players: 2 | 3 | 4; mode: Config['mode']; seed: number; subjectSeat: number; firstSeat: number; scenario?: string; opening?: number };
type Result = { label: string; seed: number; subjectSeat: number; job: Job; trail: Turn[]; log: string; won: boolean; finished: boolean; turns: number; ms: number[]; depths: number[]; walls: number; moves: number; leftAtLoss: number; threatened: number; defended: number; stall: number };
const STALL = 6; // a game counts as stalled once the subject goes this many turns without a new best route
const LONG_STALL = Number(process.env.ARENA_LONG_STALL ?? 40); // a stall this long is printed and saved, move by move
const OPENING_PLIES = 6; // random plies before the computers take over in the pair suite
let lastDepth = 0; // deepest finished iteration of the subject's latest search, 0 when it didn't deepen

function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The group-chat screenshot: both pawns boxed in, the only exit facing White's goal. Black (seat 1) is boxed.
const BOX: Wall[] = [
  { x: 4, y: 0, o: 'h' }, { x: 3, y: 1, o: 'h' }, { x: 0, y: 2, o: 'h' }, { x: 1, y: 3, o: 'v' },
  { x: 2, y: 4, o: 'h' }, { x: 4, y: 4, o: 'h' }, { x: 5, y: 3, o: 'v' },
];
function scenario(name: string): GameState {
  const mirror = name.includes('mirror');
  const fx = (x: number) => (mirror ? 8 - x : x);
  const walls = BOX.map((w) => ({ ...w, x: mirror ? 7 - w.x : w.x }));
  const base = createGame({ players: 2 });
  return { ...base, pawns: [{ x: fx(4), y: 3 }, { x: fx(3), y: 4 }], walls, wallsLeft: [5, 8], turn: name.includes('black') ? 1 : 0, turns: 14 };
}

/** `plies` random turns from `s`: mostly steps that don't lengthen the route, sometimes any legal wall. */
function randomOpening(s: GameState, random: () => number, plies: number, trail: Turn[]): GameState {
  const pick = <T>(items: T[]) => items[Math.floor(random() * items.length)];
  for (let i = 0; i < plies && s.winner === null; i++) {
    const seat = s.turn;
    let turn: Turn | null = null;
    if (s.wallsLeft[seat] > 0 && random() < 0.2) {
      const walls: Wall[] = [];
      for (let x = 0; x < s.size - 1; x++) for (let y = 0; y < s.size - 1; y++) for (const o of ['h', 'v'] as const) if (!wallError(s, seat, { x, y, o })) walls.push({ x, y, o });
      if (walls.length) turn = { type: 'wall', wall: pick(walls) };
    }
    if (!turn) {
      const route = (p: { x: number; y: number }) => wallDistance(s.size, s.walls, p, targetsOf(s, seat));
      const here = route(s.pawns[seat]!);
      const moves = legalMoves(s, seat);
      const calm = moves.filter((to) => route(to) <= here);
      turn = { type: 'move', to: pick(calm.length ? calm : moves) };
    }
    const next = applyTurn(s, seat, turn);
    if ('error' in next) throw new Error(`random opening made an illegal turn (${next.error})`);
    trail.push(turn);
    s = next;
  }
  return s;
}

function jobs(spec: string, games: number): Job[] {
  const [suite, only] = spec.split(':'); // e.g. duel:legacy plays one opponent only
  const out: Job[] = [];
  const duel = ['legacy', 'normal', 'spammer', 'hoarder', 'schemer', 'racer', 'self'].filter((o) => !only || o === only);
  if (suite === 'all' || suite === 'duel') {
    for (const opponent of duel) {
      for (let g = 0; g < games; g++) out.push({ suite: 'duel', label: `2p vs ${opponent}`, opponent, players: 2, mode: 'opposite', seed: g + 1, subjectSeat: g % 2, firstSeat: Math.floor(g / 2) % 2 });
    }
  }
  if (suite === 'all' || suite === 'box') {
    for (const name of ['white-to-move', 'black-to-move', 'mirror-white-to-move', 'mirror-black-to-move']) {
      for (const opponent of ['normal', 'spammer', 'schemer', 'legacy']) {
        for (let g = 0; g < Math.max(4, games / 4); g++) out.push({ suite: 'box', label: `box ${name} vs ${opponent}`, opponent, players: 2, mode: 'opposite', seed: g + 1, subjectSeat: 1, firstSeat: 0, scenario: name });
      }
    }
  }
  if (suite === 'all' || suite === 'multi') {
    for (const [players, mode] of [[3, 'opposite'], [4, 'opposite'], [3, 'center'], [4, 'center']] as const) {
      for (const opponent of ['legacy', 'normal']) {
        for (let g = 0; g < games / 2; g++) out.push({ suite: 'multi', label: `${players}p ${mode} vs ${opponent}`, opponent, players, mode, seed: g + 1, subjectSeat: g % players, firstSeat: Math.floor(g / players) % players });
      }
    }
  }
  if (suite === 'pair') {
    for (let g = 0; g < Math.ceil(games / 2); g++) {
      for (const subjectSeat of [0, 1]) out.push({ suite: 'pair', label: '2p pair vs base', opponent: 'base', players: 2, mode: 'opposite', seed: g + 1, subjectSeat, firstSeat: g % 2, opening: g + 1 });
    }
  }
  return out;
}

function play(job: Job, subject: Bot, base: Bot): Result {
  const bots: Record<string, Bot> = { legacy, normal, spammer, hoarder, schemer, racer, self: subject, base };
  const random = seeded(job.seed * 7919 + job.subjectSeat);
  let s = job.scenario ? scenario(job.scenario) : createGame({ players: job.players, mode: job.mode }, job.firstSeat);
  const trail: Turn[] = []; // every turn from the start, the opening's too, so a game can be replayed
  if (job.opening) s = randomOpening(s, seeded(job.opening * 104729), OPENING_PLIES, trail);
  const ms: number[] = [];
  const depths: number[] = [];
  let walls = 0;
  let moves = 0;
  // Defence bank, judged by shortest paths only: a rival wall could add 3+ steps to our route; is that threat smaller after our turn?
  let threatened = 0;
  let defended = 0;
  const exposure = (g: GameState) => {
    if (g.winner !== null) return 0;
    const b = new Board(g);
    return g.wallsLeft.some((n, i) => i !== job.subjectSeat && n > 0) ? b.threat(job.subjectSeat, b.maps()![job.subjectSeat]) : 0;
  };
  // Stall: the subject's turns since its route last reached a new low on the current wall layout.
  let stall = 0;
  let layout = -1;
  let low = Infinity;
  let since = 0;
  const history = [positionKey(s)];
  const log: string[] = [];
  const fmt = (t: Turn) => (t.type === 'move' ? `m${t.to.x},${t.to.y}` : t.type === 'wall' ? `w${t.wall.x},${t.wall.y}${t.wall.o}` : 'pass');
  while (s.winner === null && s.turns < 400) {
    const seat = s.turn;
    const mine = seat === job.subjectSeat;
    const before = mine && job.players === 2 ? exposure(s) : 0;
    if (mine) {
      const b = new Board(s);
      const route = b.maps()![seat][b.pawns[seat]];
      if (s.walls.length !== layout) [layout, low, since] = [s.walls.length, route, 0];
      else if (route < low) [low, since] = [route, 0];
      else stall = Math.max(stall, ++since);
    }
    const t0 = performance.now();
    lastDepth = 0;
    const turn = (mine ? subject : bots[job.opponent])(s, seat, random, history);
    if (mine) {
      ms.push(performance.now() - t0);
      if (lastDepth > 0) depths.push(lastDepth);
      if (turn.type === 'wall') walls++;
      else moves++;
    }
    const next = applyTurn(s, seat, turn);
    if ('error' in next) throw new Error(`${job.label} seed ${job.seed}: ${mine ? 'subject' : job.opponent} made an illegal turn (${next.error})`);
    if (before >= 3) {
      threatened++;
      if (exposure(next) < before) defended++;
    }
    history.push(positionKey(next));
    trail.push(turn);
    const b = new Board(next);
    const maps = b.maps()!;
    log.push(`${mine ? '*' : ' '}${seat} ${fmt(turn).padEnd(7)} ${b.pawns.map((p, i) => (p < 0 ? '-' : maps[i][p])).join('/')} w${next.wallsLeft.join('/')}`);
    s = next;
  }
  const won = s.winner === job.subjectSeat;
  return { label: job.label, seed: job.seed, subjectSeat: job.subjectSeat, job, trail, log: log.join('\n'), won, finished: s.winner !== null, turns: s.turns, ms, depths, walls, moves, leftAtLoss: !won && s.winner !== null ? s.wallsLeft[job.subjectSeat] : -1, threatened, defended, stall };
}

if (isMainThread) {
  const [suite = 'all', gamesArg = '40', budgetArg = '0', subjectArg = 'new'] = process.argv.slice(2);
  const list = jobs(suite, Number(gamesArg));
  const threads = Math.min(list.length, Math.max(1, availableParallelism() - 4));
  const results: Result[] = [];
  const started = performance.now();
  await Promise.all(Array.from({ length: threads }, (_, i) => new Promise<void>((resolve, reject) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { jobs: list.filter((_, j) => j % threads === i), budget: Number(budgetArg), subject: subjectArg } });
    w.on('message', (r: Result) => results.push(r));
    w.on('error', reject);
    w.on('exit', () => resolve());
  })));
  // ARENA_LOSSES=<label substring>: print every lost or unfinished game of matching matchups, move by move.
  const losses = process.env.ARENA_LOSSES;
  if (losses) for (const r of results) if (!r.won && r.label.includes(losses)) console.log(`== ${r.label} seed ${r.seed} ${r.finished ? 'lost' : 'unfinished'}\n${r.log}`);
  // Unfinished games and long stalls are always worth a look, and searches time out so they rarely come
  // back: print them unless ARENA_LOSSES already did, and keep every turn of them in bench/records/.
  const odd = results.filter((r) => !r.finished || r.stall >= LONG_STALL);
  for (const r of odd) {
    if (losses && !r.won && r.label.includes(losses)) continue;
    console.log(`== ${r.label} seed ${r.seed} subject seat ${r.subjectSeat} ${r.finished ? `stalled ${r.stall} turns` : 'unfinished'}\n${r.log}`);
  }
  if (odd.length) {
    const dir = new URL('./records/', import.meta.url);
    mkdirSync(dir, { recursive: true });
    const file = new URL(`${new Date().toISOString().replace(/[:.]/g, '-')}-${suite}.jsonl`, dir);
    const env = { ARENA_TUNING: process.env.ARENA_TUNING ?? null, ARENA_BASE: process.env.ARENA_BASE ?? null, budget: budgetArg, subject: subjectArg };
    writeFileSync(file, odd.map((r) => JSON.stringify({ why: r.finished ? `stalled ${r.stall} turns` : 'unfinished', job: r.job, env, turns: r.trail })).join('\n') + '\n');
    console.log(`saved ${odd.length} unfinished or stalled game(s) to ${fileURLToPath(file)}`);
  }
  const rows = new Map<string, Result[]>();
  for (const r of results) rows.set(r.label, [...(rows.get(r.label) ?? []), r]);
  console.log(`subject=${subjectArg} budget=${budgetArg}ms games=${results.length} in ${((performance.now() - started) / 1000).toFixed(0)}s`);
  console.log('matchup'.padEnd(36), 'won'.padStart(9), 'unfin', 'turns', 'wall%', 'leftAtLoss', ' defended', `stall${STALL}+`, 'longest', 'depth', '  avg ms', 'p95 ms', 'max ms');
  for (const job of list) {
    const rs = rows.get(job.label);
    if (!rs) continue;
    rows.delete(job.label);
    const ms = rs.flatMap((r) => r.ms).sort((a, b) => a - b);
    const won = rs.filter((r) => r.won).length;
    const losses = rs.filter((r) => r.leftAtLoss >= 0);
    const walls = rs.reduce((a, r) => a + r.walls, 0);
    const turns = rs.reduce((a, r) => a + r.walls + r.moves, 0);
    console.log(
      job.label.padEnd(36),
      `${won}/${rs.length} ${String(Math.round((100 * won) / rs.length)).padStart(3)}%`.padStart(9),
      String(rs.filter((r) => !r.finished).length).padStart(5),
      String(Math.round(rs.reduce((a, r) => a + r.turns, 0) / rs.length)).padStart(5),
      String(Math.round((100 * walls) / Math.max(1, turns))).padStart(5),
      (losses.length ? (losses.reduce((a, r) => a + r.leftAtLoss, 0) / losses.length).toFixed(1) : '-').padStart(10),
      (() => {
        const t = rs.reduce((a, r) => a + r.threatened, 0);
        return t ? `${rs.reduce((a, r) => a + r.defended, 0)}/${t}` : '-';
      })().padStart(9),
      String(rs.filter((r) => r.stall >= STALL).length).padStart(7),
      String(Math.max(...rs.map((r) => r.stall))).padStart(7),
      (() => {
        const ds = rs.flatMap((r) => r.depths);
        return ds.length ? (ds.reduce((a, b) => a + b, 0) / ds.length).toFixed(1) : '-';
      })().padStart(5),
      (ms.reduce((a, b) => a + b, 0) / Math.max(1, ms.length)).toFixed(0).padStart(8),
      (ms[Math.floor(ms.length * 0.95)] ?? 0).toFixed(0).padStart(6),
      (ms[ms.length - 1] ?? 0).toFixed(0).padStart(6),
    );
  }
  // Pair suite: score each opening's two games together (a win 1, an unfinished game 1/2), since one
  // opening can favour a seat; the interval is over those pair scores.
  const pairs = new Map<number, number>();
  for (const r of results) if (r.label.includes('pair')) pairs.set(r.seed, (pairs.get(r.seed) ?? 0) + (r.won ? 1 : r.finished ? 0 : 0.5));
  if (pairs.size > 1) {
    const scores = [...pairs.values()];
    const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
    const sd = Math.sqrt(scores.reduce((a, b) => a + (b - mean) ** 2, 0) / (scores.length - 1));
    const half = (1.96 * sd) / Math.sqrt(scores.length);
    const pct = (v: number) => `${(50 * Math.min(2, Math.max(0, v))).toFixed(1)}%`;
    const count = (v: number) => scores.filter((s) => s === v).length;
    console.log(`pairs ${scores.length}: subject won both ${count(2)}, split ${scores.length - count(2) - count(0)}, lost both ${count(0)}; score ${pct(mean)} (95% interval ${pct(mean - half)} to ${pct(mean + half)})`);
  }
} else {
  const { jobs: mine, budget, subject } = workerData as { jobs: Job[]; budget: number; subject: string };
  // ARENA_TUNING='{"wall":1.0}' overrides evaluation weights (search.ts tuning) for the subject while tuning;
  // ARENA_BASE does the same for the pair suite's base, which otherwise keeps the shipped tuning.
  const shipped = { ...tuning };
  const mineTuning = { ...shipped, ...JSON.parse(process.env.ARENA_TUNING ?? '{}') };
  const baseTuning = { ...shipped, ...JSON.parse(process.env.ARENA_BASE ?? '{}') };
  const using = (weights: typeof tuning, bot: Bot): Bot => (s, seat, random, history) => {
    Object.assign(tuning, weights);
    return bot(s, seat, random, history);
  };
  const searched = hard(budget, undefined, (depth) => { lastDepth = depth; });
  const bot = using(mineTuning, subject === 'legacy' ? legacy : searched);
  for (const job of mine) parentPort!.postMessage(play(job, bot, using(baseTuning, hard(budget))));
}
