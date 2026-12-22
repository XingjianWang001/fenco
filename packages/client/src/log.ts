import { applyTurn, createGame, forfeit, homeOf, type GameState, type Pos, type Turn, type Wall } from '@fenco/engine';
import type { LogEntry } from '@fenco/shared';
import type { Strings } from './i18n.ts';
import { cellToModel, cellToView, wallToModel, wallToView } from './view.ts';

// A step's way as seen from your chair; a straight jump doubles it, a side jump goes diagonally.
const ARROWS: Record<string, string> = {
  '0,-1': '↑', '0,1': '↓', '-1,0': '←', '1,0': '→',
  '0,-2': '⇈', '0,2': '⇊', '-2,0': '⇇', '2,0': '⇉',
  '1,-1': '↗', '1,1': '↘', '-1,1': '↙', '-1,-1': '↖',
};

/** A square as (column,row), counted from 1 at the top-left of the board as you see it. */
const cell = (p: Pos) => `(${p.x + 1},${p.y + 1})`;

/** The table right after an entry, in model coordinates; `from` is where the mover stood before it. */
export type Frame = { entry: LogEntry; pawns: (Pos | null)[]; walls: Wall[]; from: Pos | null };

/** Replays the record from the start squares, so each turn can be drawn as the board it left behind. */
export function replay(log: readonly LogEntry[], game: Pick<GameState, 'sides' | 'size'>): Frame[] {
  let pawns: (Pos | null)[] = game.sides.map((side) => homeOf(side, game.size));
  let walls: Wall[] = [];
  return log.map((entry) => {
    const from = pawns[entry.seat];
    if (entry.type === 'move') pawns = pawns.map((p, s) => (s === entry.seat ? entry.to : p));
    if (entry.type === 'forfeit') pawns = pawns.map((p, s) => (s === entry.seat ? null : p));
    if (entry.type === 'wall') walls = [...walls, entry.wall];
    return { entry, pawns, walls, from };
  });
}

/** A wall's crossing; no two walls share one, so it names the wall. */
export const wallKey = (w: Wall) => `${w.x},${w.y}`;

/** Who placed each wall, by its crossing, from the record. A wall the record lacks has no owner. */
export function wallOwners(log: readonly LogEntry[]): Map<string, number> {
  const owners = new Map<string, number>();
  for (const e of log) if (e.type === 'wall') owners.set(wallKey(e.wall), e.seat);
  return owners;
}

/** The squares a seat's pawn stood on, in order, from its first step's start; empty if it never stepped. */
export function pathOf(log: readonly LogEntry[], seat: number): Pos[] {
  const path: Pos[] = [];
  for (const e of log) if (e.type === 'move' && e.seat === seat) path.push(...(path.length ? [] : [e.from]), e.to);
  return path;
}

/** One entry of the game record in words, for screen readers, from your chair (`turns` as in view.ts). */
export function describeEntry(e: LogEntry, size: number, turns: number, t: Strings): string {
  switch (e.type) {
    case 'move': {
      const from = cellToView(e.from, size, turns);
      const to = cellToView(e.to, size, turns);
      return t.logMove(ARROWS[`${to.x - from.x},${to.y - from.y}`] ?? '', cell(to));
    }
    case 'wall': {
      const { x, y, o } = wallToView(e.wall, size, turns);
      return o === 'h'
        ? t.logWallH(cell({ x, y }), cell({ x: x + 1, y }))
        : t.logWallV(cell({ x, y }), cell({ x, y: y + 1 }));
    }
    case 'pass': return t.logPass;
    case 'forfeit': return t.out;
  }
}

/** The board before turn `index` of the record (0: the start; frames.length: as it stands now), to draw on the full board.
 *  Pawns, walls and who is out come from the record; the seat to move is the next entry's. */
export function stateAt(game: GameState, frames: readonly Frame[], index: number): GameState {
  if (index >= frames.length) return game;
  const before = index > 0 ? frames[index - 1] : null;
  const pawns = before ? before.pawns : game.sides.map((side) => homeOf(side, game.size));
  return {
    ...game,
    pawns,
    walls: before ? before.walls : [],
    out: pawns.map((p) => p === null),
    turn: frames[index].entry.seat,
    winner: null,
  };
}

/** One turn as a line of text: "12. 你：↑ 到 (5,8)". */
export function entryLine(e: LogEntry, n: number, name: string, size: number, turns: number, t: Strings): string {
  const late = 'timedOut' in e && e.timedOut;
  return t.logLine(n, name, describeEntry(e, size, turns, t) + (late ? t.logLate : ''));
}

/** The whole record as plain text to paste anywhere: a heading, how squares are counted, one line per turn, the result. */
export function recordText(log: readonly LogEntry[], game: GameState, turns: number, name: (seat: number) => string, t: Strings): string {
  const lines = [
    `${t.title} · ${game.config.mode === 'center' ? t.center : t.opposite}`,
    t.logNote,
    ...log.map((e, i) => entryLine(e, i + 1, name(e.seat), game.size, turns, t)),
  ];
  if (game.winner !== null) lines.push(t.wins(name(game.winner)));
  return lines.join('\n');
}

/** One turn read back from a copied record; `turn` is null when the seat went out. */
export type Play = { seat: number; turn: Turn | null; timedOut: boolean; before: GameState };
export type ParsedRecord = { names: string[]; turns: number; plays: Play[]; end: GameState };

// recordText in either language, read back. Keep these in step with the strings in i18n.ts.
const LINE = /^(\d+)\. (.+?)(?:：|: )(.*)$/;
const LATE = /（超时代走）$| \(timed out\)$/;
const MOVE = /(?:到|to) \((\d+),(\d+)\)$/;
const WALL = /^(横墙在|竖墙在|Wall below|Wall right of) \((\d+),(\d+)\) ?\((\d+),(\d+)\)/;
const PASS = new Set(['无路可走，跳过', 'Passed, no move left']);
const OUT = new Set(['出局', 'Out']);
const YOU = new Set(['你', 'You']);

type Line = { name: string; what: string; timedOut: boolean };

/** Reads a record copied with recordText (either language) back into engine turns.
 *  The text names neither seats nor the reader's chair, so it tries each first mover and each chair and
 *  keeps the first that replays legally; with two players both chairs give the same game turned round. */
export function parseRecord(text: string): ParsedRecord {
  const rows = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const center = /中心|Centre/.test(rows[0] ?? '');
  const lines: Line[] = [];
  for (const row of rows) {
    const m = LINE.exec(row);
    if (!m) continue;
    const what = m[3].trim();
    lines.push({ name: m[2], what: what.replace(LATE, ''), timedOut: LATE.test(what) });
  }
  if (!lines.length) throw new Error('no turns found in the record');
  const names = [...new Set(lines.map((l) => l.name))];
  const players = names.length;
  if (players < 2 || players > 4) throw new Error(`a record names 2–4 players, not ${players}`);
  let failure = '';
  for (let first = 0; first < players; first++) {
    for (let turns = 0; turns < 4; turns++) {
      const result = tryReplay(lines, players as 2 | 3 | 4, center, first, turns);
      if ('error' in result) failure ||= result.error;
      else return result;
    }
  }
  throw new Error(`the record doesn't replay legally (${failure})`);
}

function tryReplay(lines: Line[], players: 2 | 3 | 4, center: boolean, first: number, turns: number): ParsedRecord | { error: string } {
  let s = createGame({ players, mode: center ? 'center' : 'opposite' }, first);
  const seatOf = new Map<string, number>();
  const plays: Play[] = [];
  for (const [i, line] of lines.entries()) {
    const fail = (why: string) => ({ error: `turn ${i + 1}: ${why}` });
    if (s.winner !== null) return fail('the game was already over');
    // Each name takes the seat whose turn it is when it first appears; a forfeit can come out of turn.
    let seat = seatOf.get(line.name);
    if (seat === undefined) {
      if ([...seatOf.values()].includes(s.turn)) return fail('two names for one seat');
      seat = s.turn;
      seatOf.set(line.name, seat);
      if (YOU.has(line.name) && s.sides[seat] !== turns) return fail('not your chair');
    }
    const before = s;
    let turn: Turn | null;
    const wall = WALL.exec(line.what);
    const move = MOVE.exec(line.what);
    if (OUT.has(line.what)) turn = null;
    else if (PASS.has(line.what)) turn = { type: 'pass' };
    else if (wall) {
      const [a, b] = [{ x: +wall[2] - 1, y: +wall[3] - 1 }, { x: +wall[4] - 1, y: +wall[5] - 1 }];
      const o = b.x === a.x + 1 && b.y === a.y ? 'h' : b.x === a.x && b.y === a.y + 1 ? 'v' : null;
      if (!o) return fail(`can't read the wall in "${line.what}"`);
      turn = { type: 'wall', wall: wallToModel({ ...a, o }, s.size, turns) };
    } else if (move) turn = { type: 'move', to: cellToModel({ x: +move[1] - 1, y: +move[2] - 1 }, s.size, turns) };
    else return fail(`can't read "${line.what}"`);
    if (turn === null) s = forfeit(s, seat);
    else {
      const next = applyTurn(s, seat, turn);
      if ('error' in next) return fail(next.error);
      s = next;
    }
    plays.push({ seat, turn, timedOut: line.timedOut, before });
  }
  const names: string[] = [];
  for (const [name, seat] of seatOf) names[seat] = name;
  return { names, turns, plays, end: s };
}
