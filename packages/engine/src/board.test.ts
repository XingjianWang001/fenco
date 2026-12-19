import { describe, expect, it } from 'vitest';
import { Board, FAR } from './board.ts';
import { createGame } from './game.ts';

describe('Board.route', () => {
  it('matches a whole new map after more walls, guided by the map from before them', () => {
    let r = 12345;
    const random = () => ((r = (Math.imul(r, 1103515245) + 12345) >>> 0) / 4294967296);
    for (let trial = 0; trial < 200; trial++) {
      const b = new Board(createGame({ players: 2 }));
      const keys = 2 * b.m * b.m;
      const add = (count: number) => {
        for (let k = 0; k < count; k++) {
          const key = Math.floor(random() * keys);
          if (b.fits(key)) b.place(key);
        }
      };
      add(Math.floor(random() * 12));
      const guide = b.spread(b.targets[0]);
      add(1 + Math.floor(random() * 6)); // may wall squares off: route then says FAR, like the map
      const want = b.spread(b.targets[0]);
      for (let from = 0; from < b.n * b.n; from++) {
        if (guide[from] >= FAR) continue; // a guide must reach the goal from where the search starts
        expect(b.route(from, guide)).toBe(want[from]);
      }
    }
  });
});
