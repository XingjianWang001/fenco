import { FAR, type Board } from './board.ts';
import { apply, canWin, clock, contenders, revert, rivalsOf, staticValue, TEMPO, Timeout, tuning, wallKeys, WIN, type Move } from './search.ts';

// The hard computer with three or four pawns in play. Rivals don't gang up on us: each plays for itself.
// So after each of our candidate turns, simulate the round the way every rival would see it (the turn
// best for itself, which includes stopping whoever is about to win), then judge where that leaves us.
// While time allows, our best few turns get a second round.

export type Option = Move & { maps: Int16Array[] };

export class Table {
  deadline = Infinity; // set once the root choices are listed, which must finish
  private nodes = 0;
  private readonly b: Board;
  private readonly root: number;
  private readonly rivals: number[]; // in turn order after the root

  constructor(b: Board, root: number) {
    this.b = b;
    this.root = root;
    this.rivals = rivalsOf(b, root);
  }

  private tick(): void {
    if ((++this.nodes & 15) === 0 && clock() > this.deadline) throw new Timeout();
  }

  /** Every step, and the walls worth trying for `seat` against `targets`, as legal options with their maps. */
  options(maps: Int16Array[], seat: number, targets: number[], guard: boolean, wide: boolean, limit = Infinity): Option[] {
    const b = this.b;
    const out: Option[] = b.steps(seat).map((to) => ({ seat, to, wall: -1, maps }));
    if (b.left[seat] <= 0) return out;
    let walls = 0;
    for (const wall of wallKeys(b, maps, seat, targets, guard, wide)) {
      if (walls >= limit) break;
      this.tick();
      if (!b.fits(wall)) continue;
      b.place(wall);
      const next = b.maps();
      b.lift(wall);
      if (next) { out.push({ seat, to: -1, wall, maps: next }); walls++; }
    }
    return out;
  }

  /** How a rival who has just moved sees the table: its race against the closest other pawn, or a loss if someone wins first. */
  private selfValue(r: number, maps: Int16Array[]): number {
    const b = this.b;
    const mine = maps[r][b.pawns[r]];
    let lead = FAR;
    let leader = -1;
    for (let o = 0; o < b.pawns.length; o++) {
      if (o === r || b.pawns[o] < 0) continue;
      const d = maps[o][b.pawns[o]];
      if (d <= 1 && canWin(b, maps, o)) return -WIN; // everyone else moves before r does again
      if (d < lead || (d === lead && b.left[o] > b.left[leader])) { lead = d; leader = o; }
    }
    return lead - mine - TEMPO + tuning.wall * (b.left[r] - b.left[leader]);
  }

  /** The turn rival `r` would play: the one best for itself, among steps and walls against its closest rivals. */
  private reply(r: number, maps: Int16Array[]): Option | null {
    const b = this.b;
    const others = [...this.rivals.filter((o) => o !== r), this.root];
    let best: Option | null = null;
    let top = -Infinity;
    for (const o of this.options(maps, r, contenders(b, maps, others), false, false, 16)) {
      const from = apply(b, o);
      const v = this.selfValue(r, o.maps);
      revert(b, o, from);
      if (v > top) { top = v; best = o; }
    }
    return best;
  }

  /** The value for the root of playing `m`, then a simulated round, then `rounds - 1` more of our turns and rounds. */
  value(m: Option, rounds: number): number {
    const b = this.b;
    const played: [Option, number][] = [[m, apply(b, m)]];
    try {
      let maps = m.maps;
      for (const r of this.rivals) {
        if (canWin(b, maps, r)) return -WIN;
        const o = this.reply(r, maps);
        if (!o) continue; // a forced pass
        played.push([o, apply(b, o)]);
        maps = o.maps;
      }
      if (rounds <= 1 || canWin(b, maps, this.root)) {
        return canWin(b, maps, this.root) ? WIN : staticValue(b, maps, this.root, this.rivals, true, true);
      }
      let best = -WIN;
      for (const o of this.options(maps, this.root, contenders(b, maps, this.rivals), true, false)) {
        best = Math.max(best, this.value(o, rounds - 1));
      }
      return best;
    } finally {
      for (let i = played.length - 1; i >= 0; i--) revert(b, played[i][0], played[i][1]);
    }
  }
}
