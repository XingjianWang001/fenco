import { describe, expect, it } from 'vitest';
import { createGame } from '@fenco/engine';
import type { LogEntry } from '@fenco/shared';
import { describeEntry, recordText, replay, stateAt } from './log.ts';
import { strings } from './i18n.ts';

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

