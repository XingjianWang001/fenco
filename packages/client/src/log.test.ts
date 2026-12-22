import { describe, expect, it } from 'vitest';
import { applyTurn, computerTurn, createGame } from '@fenco/engine';
import type { LogEntry } from '@fenco/shared';
import { describeEntry, parseRecord, pathOf, recordText, replay, stateAt, wallKey, wallOwners } from './log.ts';
import { strings } from './i18n.ts';
import { cellToView, wallToView } from './view.ts';

const zh = strings('zh');
const en = strings('en');

describe('game record in words', () => {
  it('describes a step from your chair', () => {
    const step = { type: 'move', seat: 0, from: { x: 4, y: 8 }, to: { x: 4, y: 7 } } as const;
    expect(describeEntry(step, 9, 0, zh)).toBe('↑ 到 (5,8)');
    expect(describeEntry(step, 9, 2, en)).toBe('↓ to (5,2)'); // seen from the top seat
  });

  it('marks straight and side jumps', () => {
    expect(describeEntry({ type: 'move', seat: 0, from: { x: 4, y: 8 }, to: { x: 4, y: 6 } }, 9, 0, en)).toBe('⇈ to (5,7)');
    expect(describeEntry({ type: 'move', seat: 0, from: { x: 4, y: 8 }, to: { x: 5, y: 7 } }, 9, 0, en)).toBe('↗ to (6,8)');
  });

  it('names a wall by the squares it guards, turning with the board', () => {
    const wall = { type: 'wall', seat: 1, wall: { x: 3, y: 4, o: 'h' } } as const;
    expect(describeEntry(wall, 9, 0, zh)).toBe('横墙在 (4,5)(5,5) 下方');
    expect(describeEntry(wall, 9, 2, zh)).toBe('横墙在 (5,4)(6,4) 下方');
    expect(describeEntry(wall, 9, 1, en)).toMatch(/^Wall right of /);
  });

  it('replays the record into the board after each turn', () => {
    const frames = replay([
      { type: 'move', seat: 0, from: { x: 4, y: 8 }, to: { x: 4, y: 7 } },
      { type: 'wall', seat: 1, wall: { x: 3, y: 4, o: 'h' } },
      { type: 'forfeit', seat: 1 },
    ], { sides: [0, 2], size: 9 });
    expect(frames[0]).toMatchObject({ pawns: [{ x: 4, y: 7 }, { x: 4, y: 0 }], walls: [], from: { x: 4, y: 8 } });
    expect(frames[1]).toMatchObject({ pawns: [{ x: 4, y: 7 }, { x: 4, y: 0 }], walls: [{ x: 3, y: 4, o: 'h' }], from: { x: 4, y: 0 } });
    expect(frames[2]).toMatchObject({ pawns: [{ x: 4, y: 7 }, null], from: { x: 4, y: 0 } });
    expect(frames[0].walls).toEqual([]); // earlier frames keep their own walls
  });

  it('knows who placed each wall, by its crossing', () => {
    const owners = wallOwners([
      { type: 'wall', seat: 1, wall: { x: 3, y: 4, o: 'h' } },
      { type: 'move', seat: 0, from: { x: 4, y: 8 }, to: { x: 4, y: 7 } },
      { type: 'wall', seat: 0, wall: { x: 5, y: 2, o: 'v' } },
    ]);
    expect(owners.get(wallKey({ x: 3, y: 4, o: 'h' }))).toBe(1);
    expect(owners.get(wallKey({ x: 5, y: 2, o: 'v' }))).toBe(0);
    expect(owners.get(wallKey({ x: 0, y: 0, o: 'h' }))).toBeUndefined(); // not in the record: no owner, so brass
  });

  it('traces the squares one pawn stood on, start square first', () => {
    const record: LogEntry[] = [
      { type: 'move', seat: 0, from: { x: 4, y: 8 }, to: { x: 4, y: 7 } },
      { type: 'move', seat: 1, from: { x: 4, y: 0 }, to: { x: 4, y: 1 } },
      { type: 'wall', seat: 0, wall: { x: 5, y: 2, o: 'v' } },
      { type: 'move', seat: 0, from: { x: 4, y: 7 }, to: { x: 5, y: 7 } },
    ];
    expect(pathOf(record, 0)).toEqual([{ x: 4, y: 8 }, { x: 4, y: 7 }, { x: 5, y: 7 }]);
    expect(pathOf(record, 2)).toEqual([]);
  });

  it('describes a pass and a forfeit', () => {
    expect(describeEntry({ type: 'pass', seat: 0 }, 9, 0, zh)).toBe(zh.logPass);
    expect(describeEntry({ type: 'forfeit', seat: 0 }, 9, 0, zh)).toBe(zh.out);
  });

  const game = createGame({ players: 2 });
  const log: LogEntry[] = [
    { type: 'move', seat: 0, from: { x: 4, y: 8 }, to: { x: 4, y: 7 } },
    { type: 'wall', seat: 1, wall: { x: 3, y: 4, o: 'h' }, timedOut: true },
  ];

  it('rebuilds the full board before any turn, with the next mover to move', () => {
    const frames = replay(log, game);
    const now = { ...game, pawns: frames[1].pawns, walls: frames[1].walls, turn: 0 };
    expect(stateAt(now, frames, 0)).toMatchObject({ pawns: [{ x: 4, y: 8 }, { x: 4, y: 0 }], walls: [], turn: 0, winner: null });
    expect(stateAt(now, frames, 1)).toMatchObject({ pawns: [{ x: 4, y: 7 }, { x: 4, y: 0 }], walls: [], turn: 1 });
    expect(stateAt(now, frames, 2)).toBe(now); // the end is the game as it stands
  });

  it('copies the record as numbered lines', () => {
    const names = ['你', '电脑 1'];
    expect(recordText(log, { ...game, winner: 1 }, 0, (s) => names[s], zh).split('\n')).toEqual([
      '封锁棋 · 对边',
      zh.logNote,
      '1. 你：↑ 到 (5,8)',
      '2. 电脑 1：横墙在 (4,5)(5,5) 下方（超时代走）',
      '电脑 1 获胜',
    ]);
  });
});

describe('reading a copied record back', () => {
  /** A whole game between normal computers, logged as the server logs it. */
  function played(players: 2 | 3 | 4, mode: 'opposite' | 'center', first: number, seed: number) {
    let r = seed;
    const random = () => ((r = (r * 1103515245 + 12345) % 2147483648) / 2147483648);
    let s = createGame({ players, mode }, first);
    const log: LogEntry[] = [];
    while (s.winner === null && s.turns < 400) {
      const seat = s.turn;
      const turn = computerTurn(s, seat, random);
      if (turn.type === 'move') log.push({ type: 'move', seat, from: s.pawns[seat]!, to: turn.to });
      else if (turn.type === 'wall') log.push({ type: 'wall', seat, wall: turn.wall, ...(log.length % 5 === 0 ? { timedOut: true as const } : {}) });
      else log.push({ type: 'pass', seat });
      const next = applyTurn(s, seat, turn);
      if ('error' in next) throw new Error(next.error);
      s = next;
    }
    return { log, game: s };
  }

  it('reads the sample record', () => {
    const text = ['封锁棋 · 对边', zh.logNote, '1. 你：↑ 到 (5,8)', '2. 电脑 1：横墙在 (4,5)(5,5) 下方（超时代走）'].join('\n');
    const { names, plays, end } = parseRecord(text);
    expect(plays.map((p) => p.turn?.type)).toEqual(['move', 'wall']);
    expect(plays[1].timedOut).toBe(true);
    expect(names[end.turn]).toBe('你');
    expect(end.wallsLeft).toEqual(names[0] === '你' ? [10, 9] : [9, 10]);
  });

  for (const [players, mode, viewer, first, t] of [[2, 'opposite', 0, 0, zh], [2, 'opposite', 1, 1, en], [3, 'opposite', 2, 1, zh], [4, 'center', 3, 2, en]] as const) {
    it(`replays a ${players}-player ${mode} game seen from seat ${viewer} (${t === zh ? 'zh' : 'en'})`, () => {
      const { log, game } = played(players, mode, first, 7 + players + viewer);
      const turns = game.sides[viewer];
      const text = recordText(log, game, turns, (s) => (s === viewer ? t.you : `${t === zh ? '电脑' : 'Computer'} ${s}`), t);
      const parsed = parseRecord(text);
      expect(parsed.plays).toHaveLength(log.length);
      // The same game up to turning the whole board round: compare it as the reader saw it.
      const look = (g: typeof game, k: number) => ({
        pawns: g.pawns.map((p) => JSON.stringify(p ? cellToView(p, g.size, k) : null)).sort(),
        walls: g.walls.map((w) => wallToView(w, g.size, k)),
        left: [...g.wallsLeft].sort(),
      });
      expect(look(parsed.end, parsed.turns)).toEqual(look(game, turns));
      expect(parsed.names[parsed.end.winner ?? 0] === t.you).toBe(game.winner === viewer);
      expect(parsed.plays.filter((p) => p.timedOut)).toHaveLength(log.filter((e) => 'timedOut' in e).length);
    });
  }

  it('says which turn it cannot follow', () => {
    expect(() => parseRecord('封锁棋 · 对边\n1. 你：↑ 到 (5,8)\n2. 电脑 1：↓ 到 (5,5)')).toThrow(/turn 2/);
  });
});

