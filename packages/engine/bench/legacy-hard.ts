// The hard computer as shipped before the search rewrite, kept as a sparring partner.
import { legalMoves, targetsOf, wallDistance, wallError, type GameState, type Pos, type Turn, type Wall } from '../src/game.ts';

// A second wall can extend either end or turn a corner. Limit the search to connected pairs.
function extensions({ x, y, o }: Wall): Wall[] {
  const walls: Wall[] = [];
  for (const sign of [-1, 1]) {
    walls.push(o === 'h' ? { x: x + 2 * sign, y, o } : { x, y: y + 2 * sign, o });
    for (const side of [-1, 1]) walls.push({ x: x + sign, y: y + side, o: o === 'h' ? 'v' : 'h' });
  }
  return walls;
}

export function legacyHardTurn(game: GameState, seat: number, random = Math.random): Turn {
  const rivals = game.pawns.flatMap((p, i) => p && i !== seat ? [i] : []);
  const goals = game.pawns.map((_, i) => targetsOf(game, i));
  const distance = (s: GameState, i: number, from = s.pawns[i]!) => wallDistance(s.size, s.walls, from, goals[i]);
  const moved = (s: GameState, i: number, to: Pos) => ({ ...s, pawns: s.pawns.map((p, j) => i === j ? to : p) });
  const fenced = (s: GameState, wall: Wall) => ({ ...s, walls: [...s.walls, wall] });
  // Only the next step uses pawn positions. Beyond that, the other pawns may have moved.
  function reply(s: GameState, i: number) {
    let best = Infinity;
    let to: Pos | undefined;
    for (const p of legalMoves(s, i)) {
      const d = distance(s, i, p);
      if (d < best) { best = d; to = p; }
    }
    return { to, steps: 1 + (to ? best : distance(s, i)) };
  }

  const stock = game.wallsLeft[seat];
  const cost = stock <= 2 ? 0.65 : 0.3;
  const choices: { turn: Turn; score: number; leader: number; threatened: boolean; response?: Pos; proximity: number }[] = [];
  function evaluate(s: GameState, turn: Turn) {
    let closest = Infinity;
    let leader = rivals[0];
    let response: Pos | undefined;
    let total = 0;
    for (const i of rivals) {
      const { steps, to } = reply(s, i);
      total += steps;
      if (steps < closest) { closest = steps; leader = i; response = to; }
    }
    const mine = distance(s, seat);
    const score = closest - mine + total * 0.001 - (closest === 1 ? 100 : 0) - (turn.type === 'wall' ? cost : 0);
    const p = s.pawns[leader]!;
    const proximity = turn.type === 'wall' ? Math.abs(turn.wall.x + 0.5 - p.x) + Math.abs(turn.wall.y + 0.5 - p.y) : 0;
    choices.push({ turn, score, leader, threatened: closest === 1, response, proximity });
  }
  for (const to of legalMoves(game, seat)) {
    const turn = { type: 'move', to } as const;
    if (distance(game, seat, to) === 0) return turn;
    evaluate(moved(game, seat, to), turn);
  }
  if (stock > 0) {
    for (let x = 0; x < game.size - 1; x++) {
      for (let y = 0; y < game.size - 1; y++) {
        for (const o of ['h', 'v'] as const) {
          const wall = { x, y, o };
          if (!wallError(game, seat, wall)) evaluate(fenced(game, wall), { type: 'wall', wall });
        }
      }
    }
  }
  if (!choices.length) return { type: 'pass' };

  // Predict the leader's fastest reply, then discount any extra gain over just stepping next turn.
  if (stock >= 2) {
    const candidates = choices.filter((c) => c.turn.type === 'wall' && c.response && !c.threatened)
      .sort((a, b) => b.score - a.score || a.proximity - b.proximity).slice(0, 10);
    for (const c of candidates) {
      if (c.turn.type !== 'wall') continue;
      const s = moved(fenced(game, c.turn.wall), c.leader, c.response!);
      const margin = (state: GameState) => Math.min(...rivals.map((i) => distance(state, i))) - distance(state, seat);
      const before = margin(s);
      let gain = 0;
      for (const wall of extensions(c.turn.wall)) {
        if (!wallError(s, seat, wall)) gain = Math.max(gain, margin(fenced(s, wall)) - before);
      }
      c.score += 0.65 * Math.max(0, gain - 1 - cost);
    }
  }
  const best = Math.max(...choices.map((c) => c.score));
  const tied = choices.filter((c) => c.score >= best - 1e-9);
  return tied[Math.floor(random() * tied.length)].turn;
}
