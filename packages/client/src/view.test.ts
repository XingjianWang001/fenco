import { describe, expect, it } from 'vitest';
import { blocked, edgeCells, type Wall } from '@fenco/engine';
import { cellToModel, cellToView, nearestSlot, offBoard, pointTarget, wallToModel, wallToView } from './view.ts';

describe('board from your chair', () => {
  it('brings every side\'s home edge to the bottom', () => {
    for (const side of [0, 1, 2, 3] as const) {
      for (const h of edgeCells(side, 11)) expect(cellToView(h, 11, side).y).toBe(10);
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

  it('reads a tap on a groove as a wall along it and a tap inside a square as that square', () => {
    expect(pointTarget(4.3, 3.05, 9, 0.22)).toEqual({ wall: { x: 3, y: 2, o: 'h' } }); // between rows 3 and 4 (1-indexed), columns 4–5
    expect(pointTarget(2.9, 6.4, 9, 0.22)).toEqual({ wall: { x: 2, y: 5, o: 'v' } });
    expect(pointTarget(4.5, 3.5, 9, 0.22)).toEqual({ cell: { x: 4, y: 3 } });
    expect(pointTarget(4.5, 3.15, 9, 0.1)).toEqual({ cell: { x: 4, y: 3 } }); // a lit square keeps more of its edge
  });

  it("never reads the board's outer edge as a groove", () => {
    expect(pointTarget(4.5, 0.05, 9, 0.22)).toEqual({ cell: { x: 4, y: 0 } });
    expect(pointTarget(9.1, 4, 9, 0.22)).toBeNull();
  });

  it('counts a drag as off the board only once it is past the frame', () => {
    expect(offBoard(4, 4, 9)).toBe(false);
    expect(offBoard(-0.3, 4, 9)).toBe(false); // on the frame: still snaps to the edge slot
    expect(offBoard(9.3, 9.3, 9)).toBe(false);
    expect(offBoard(-0.6, 4, 9)).toBe(true);
    expect(offBoard(4, 9.6, 9)).toBe(true);
  });
});
