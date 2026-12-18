import type { Pos, Wall } from '@fenco/engine';

// The board is drawn from your chair: your edge is always at the bottom (coup's "the table is seen from your chair").
// `turns` is how many quarter turns counter-clockwise bring the model to the view; your side index is exactly that.

export function cellToView(p: Pos, size: number, turns: number): Pos {
  let { x, y } = p;
  for (let i = 0; i < ((turns % 4) + 4) % 4; i++) [x, y] = [y, size - 1 - x];
  return { x, y };
}

export function cellToModel(p: Pos, size: number, turns: number): Pos {
  return cellToView(p, size, 4 - (((turns % 4) + 4) % 4));
}

// Walls rotate about their centre crossing (x+1, y+1) on the (size+1)² grid of groove crossings, and swap orientation.
export function wallToView(w: Wall, size: number, turns: number): Wall {
  let { x, y, o } = w;
  for (let i = 0; i < ((turns % 4) + 4) % 4; i++) {
    [x, y] = [y, size - 2 - x];
    o = o === 'h' ? 'v' : 'h';
  }
  return { x, y, o };
}

export function wallToModel(w: Wall, size: number, turns: number): Wall {
  return wallToView(w, size, 4 - (((turns % 4) + 4) % 4));
}

/** The wall slot (in view coordinates) whose centre crossing is nearest to a point measured in cells. */
export function nearestSlot(px: number, py: number, size: number, o: 'h' | 'v'): Wall {
  const clamp = (v: number) => Math.min(size - 1, Math.max(1, Math.round(v)));
  return { x: clamp(px) - 1, y: clamp(py) - 1, o };
}

/** A drag this far past the squares has left the frame (0.32 wide), so letting go there drops nothing. */
const OFF_BOARD = 0.5;

/** A drag has left the board: short of that, a wall still snaps to the edge slot. */
export function offBoard(px: number, py: number, size: number): boolean {
  return px < -OFF_BOARD || py < -OFF_BOARD || px > size + OFF_BOARD || py > size + OFF_BOARD;
}

/** What a point (in view cells) lands on: a groove between squares, as the wall slot along it, or a square.
 *  A point within `reach` of an inner grid line is on the groove; the board's outer edge is no groove. */
export function pointTarget(px: number, py: number, size: number, reach: number): { wall: Wall } | { cell: Pos } | null {
  if (px < 0 || py < 0 || px >= size || py >= size) return null;
  const row = Math.round(py);
  const col = Math.round(px);
  const dh = row >= 1 && row <= size - 1 ? Math.abs(py - row) : Infinity;
  const dv = col >= 1 && col <= size - 1 ? Math.abs(px - col) : Infinity;
  if (Math.min(dh, dv) < reach) return { wall: nearestSlot(px, py, size, dh <= dv ? 'h' : 'v') };
  return { cell: { x: Math.floor(px), y: Math.floor(py) } };
}
