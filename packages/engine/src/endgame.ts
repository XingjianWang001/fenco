import type { Board } from './board.ts';

// Once neither of two players has a wall left, the board can't change: only the two pawn squares
// and the side to move vary, at most 81 × 80 × 2 positions. Solve them all backwards from the wins.

/** For each position, from the mover's side: +k wins and -k loses after k more plies; 0 can't be forced (a draw by repetition). */
export type Race = { value: (a: number, b: number, mover: 0 | 1) => number };

export function solveRace(board: Board, seats: [number, number]): Race {
  const cells = board.n * board.n;
  const index = (a: number, b: number, mover: number) => (a * cells + b) * 2 + mover;
  const size = cells * cells * 2;
  const value = new Int16Array(size);
  const goal = seats.map((s) => {
    const g = new Uint8Array(cells);
    for (const t of board.targets[s]) g[t] = 1;
    return g;
  });

  // Successors of every position: each step of the mover, or a pass when it can't step.
  const first = new Int32Array(size + 1);
  const next: number[] = [];
  const saved = [...board.pawns];
  board.pawns.fill(-1);
  for (let a = 0; a < cells; a++) {
    for (let b = 0; b < cells; b++) {
      for (let mover = 0; mover < 2; mover++) {
        const i = index(a, b, mover);
        first[i] = next.length;
        if (a === b) continue;
        board.pawns[seats[0]] = a;
        board.pawns[seats[1]] = b;
        const steps = board.steps(seats[mover]);
        if (steps.some((to) => goal[mover][to])) { value[i] = 1; continue; }
        if (!steps.length) next.push(index(a, b, 1 - mover));
        for (const to of steps) next.push(mover ? index(a, to, 0) : index(to, b, 1));
      }
    }
  }
  first[size] = next.length;
  board.pawns.splice(0, saved.length, ...saved);

  // Level by level: a win in k needs a successor lost in k-1; a loss in k has only won successors, the longest k-1.
  for (let k = 2; ; k++) {
    const found: [number, number][] = [];
    for (let i = 0; i < size; i++) {
      if (value[i] || first[i] === first[i + 1]) continue;
      let longest = 0;
      let open = false;
      let win = false;
      for (let j = first[i]; j < first[i + 1]; j++) {
        const v = value[next[j]];
        if (v === -(k - 1)) win = true;
        if (v > 0 && v < k) longest = Math.max(longest, v);
        else open = true;
      }
      if (win) found.push([i, k]);
      else if (!open && longest === k - 1) found.push([i, -k]);
    }
    if (!found.length && k > 2) break;
    for (const [i, v] of found) value[i] = v;
  }
  return { value: (a, b, mover) => value[index(a, b, mover)] };
}
