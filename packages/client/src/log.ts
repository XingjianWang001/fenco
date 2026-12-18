import { homeOf, type GameState, type Pos, type Wall } from '@fenco/engine';
import type { LogEntry } from '@fenco/shared';
import type { Strings } from './i18n.ts';
import { cellToView, wallToView } from './view.ts';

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
