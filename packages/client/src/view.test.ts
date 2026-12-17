import { describe, expect, it } from 'vitest';
import { blocked, homesOf, type Wall } from '@fenco/engine';
import { cellToModel, cellToView, nearestSlot, wallToModel, wallToView } from './view.ts';

describe('board from your chair', () => {
  it('brings every side\'s home edge to the bottom', () => {
    for (const side of [0, 1, 2, 3] as const) {
      for (const h of homesOf(side, 11, 2)) expect(cellToView(h, 11, side).y).toBe(10);
    }
  });

  it('round-trips cells and walls', () => {
    const w: Wall = { x: 2, y: 5, o: 'h' };
    for (let t = 0; t < 4; t++) {
      expect(cellToModel(cellToView({ x: 3, y: 7 }, 9, t), 9, t)).toEqual({ x: 3, y: 7 });
      expect(wallToModel(wallToView(w, 9, t), 9, t)).toEqual(w);
    }
  });

  it('keeps a rotated wall between the same cells', () => {
    const w: Wall = { x: 2, y: 5, o: 'h' }; // blocks (2,5)-(2,6) and (3,5)-(3,6)
    for (let t = 0; t < 4; t++) {
      const v = wallToView(w, 9, t);
      const a = cellToView({ x: 3, y: 5 }, 9, t);
      const b = cellToView({ x: 3, y: 6 }, 9, t);
      expect(blocked([v], a, b)).toBe(true);
    }
  });

  it('snaps a tap to the nearest inner crossing', () => {
    expect(nearestSlot(0.1, 8.9, 9, 'v')).toEqual({ x: 0, y: 7, o: 'v' });
    expect(nearestSlot(4.4, 4.6, 9, 'h')).toEqual({ x: 3, y: 4, o: 'h' });
  });
});
