// Pure rules for 封锁棋 (docs/spec.md). Coordinates are 0-indexed, y grows downward.

export type Mode = 'opposite' | 'center';
export type Side = 0 | 1 | 2 | 3; // bottom, left, top, right — clockwise
export type Pos = { x: number; y: number };
/** A wall sits on the groove crossing at (x, y): the corner shared by cells (x,y) and (x+1,y+1).
 *  'h' blocks vertical movement between rows y and y+1 for columns x and x+1;
 *  'v' blocks horizontal movement between columns x and x+1 for rows y and y+1. */
export type Wall = { x: number; y: number; o: 'h' | 'v' };

export type Config = { players: 2 | 3 | 4; mode: Mode; pawns: 1 | 2; walls: number };

export type GameState = {
  config: Config;
  size: number;
  sides: Side[]; // per seat
  pawns: (Pos | null)[][]; // per seat; null once its seat is out
  walls: Wall[];
  wallsLeft: number[];
  out: boolean[];
  turn: number; // seat index
  winner: number | null;
  turns: number;
};

export type Turn = { move: { pawn: number; to: Pos } | null; wall: Wall | null };

export const DEFAULT_WALLS = 7;

export function boardSize(players: number): number {
  return players === 2 ? 9 : 11;
}

const SEAT_SIDES: Record<2 | 3 | 4, Side[]> = { 2: [0, 2], 3: [0, 1, 2], 4: [0, 1, 2, 3] };

export function homesOf(side: Side, size: number, pawns: 1 | 2): Pos[] {
  const mid = (size - 1) / 2;
  const along = pawns === 1 ? [mid] : [mid - 2, mid + 2];
  const edge = size - 1;
  return along.map((a) => {
    switch (side) {
      case 0: return { x: a, y: edge };
      case 1: return { x: 0, y: a };
      case 2: return { x: a, y: 0 };
      case 3: return { x: edge, y: a };
    }
  });
}

export function targetsOf(state: GameState, seat: number): Pos[] {
  const { config, size } = state;
  if (config.mode === 'center') return [{ x: (size - 1) / 2, y: (size - 1) / 2 }];
  return homesOf(((state.sides[seat] + 2) % 4) as Side, size, config.pawns);
}

export function createGame(config: Partial<Config> & { players: 2 | 3 | 4 }, firstSeat = 0): GameState {
  const full: Config = {
    players: config.players,
    mode: config.players === 2 ? 'opposite' : (config.mode ?? 'opposite'),
    pawns: config.pawns ?? 1,
    walls: config.walls ?? DEFAULT_WALLS,
  };
  const size = boardSize(full.players);
  const sides = SEAT_SIDES[full.players];
  return {
    config: full,
    size,
    sides,
    pawns: sides.map((s) => homesOf(s, size, full.pawns)),
    walls: [],
    wallsLeft: sides.map(() => full.walls),
    out: sides.map(() => false),
    turn: firstSeat,
    winner: null,
    turns: 0,
  };
}

const same = (a: Pos, b: Pos) => a.x === b.x && a.y === b.y;
const inBounds = (size: number, p: Pos) => p.x >= 0 && p.y >= 0 && p.x < size && p.y < size;

/** True when a wall stands between orthogonally adjacent cells a and b. */
export function blocked(walls: Wall[], a: Pos, b: Pos): boolean {
  if (a.x === b.x) {
    const y = Math.min(a.y, b.y);
    return walls.some((w) => w.o === 'h' && w.y === y && (w.x === a.x || w.x === a.x - 1));
  }
  const x = Math.min(a.x, b.x);
  return walls.some((w) => w.o === 'v' && w.x === x && (w.y === a.y || w.y === a.y - 1));
}

function occupant(state: GameState, p: Pos): boolean {
  return state.pawns.some((ps) => ps.some((q) => q && same(q, p)));
}

/** Cells the given pawn may move to this turn. */
export function legalMoves(state: GameState, seat: number, pawn: number): Pos[] {
  const from = state.pawns[seat]?.[pawn];
  if (!from) return [];
  const { size, walls } = state;
  const targets = targetsOf(state, seat);
  const isTarget = (p: Pos) => targets.some((t) => same(t, p));
  const free = (p: Pos) => inBounds(size, p) && (isTarget(p) || !occupant(state, p));
  const out: Pos[] = [];
  const add = (p: Pos) => { if (!out.some((q) => same(q, p))) out.push(p); };

  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const s1 = { x: from.x + dx, y: from.y + dy };
    const s2 = { x: s1.x + dx, y: s1.y + dy };
    if (!inBounds(size, s1) || blocked(walls, from, s1)) continue;
    if (isTarget(s1)) { add(s1); continue; }
    const reachS2 = inBounds(size, s2) && !blocked(walls, s1, s2);
    if (occupant(state, s1)) {
      if (reachS2 && free(s2)) add(s2); // jump
      continue;
    }
    if (reachS2 && free(s2)) add(s2);
    else if (reachS2 && occupant(state, s2)) add(s1); // blocked by a pawn: one step
  }
  for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const to = { x: from.x + dx, y: from.y + dy };
    if (!free(to)) continue;
    const viaX = { x: from.x + dx, y: from.y };
    const viaY = { x: from.x, y: from.y + dy };
    if ((!blocked(walls, from, viaX) && !blocked(walls, viaX, to)) ||
        (!blocked(walls, from, viaY) && !blocked(walls, viaY, to))) add(to);
  }
  return out;
}

export function hasAnyMove(state: GameState, seat: number): boolean {
  return state.pawns[seat].some((_, i) => legalMoves(state, seat, i).length > 0);
}

/** Wall-only shortest path length (4-neighbour) from `from` to the nearest of `goals`; Infinity if none. */
export function wallDistance(size: number, walls: Wall[], from: Pos, goals: Pos[]): number {
  const seen = new Int32Array(size * size).fill(-1);
  const queue: Pos[] = [from];
  seen[from.y * size + from.x] = 0;
  for (let i = 0; i < queue.length; i++) {
    const p = queue[i];
    const d = seen[p.y * size + p.x];
    if (goals.some((g) => same(g, p))) return d;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const n = { x: p.x + dx, y: p.y + dy };
      if (!inBounds(size, n) || seen[n.y * size + n.x] >= 0 || blocked(walls, p, n)) continue;
      seen[n.y * size + n.x] = d + 1;
      queue.push(n);
    }
  }
  return Infinity;
}

export type WallError = 'noWallsLeft' | 'outOfBounds' | 'overlaps' | 'sealsPath';

/** Why `wall` can't be placed by `seat` (pawns as they stand in `state`), or null if it can. */
export function wallError(state: GameState, seat: number, wall: Wall): WallError | null {
  if (state.wallsLeft[seat] <= 0) return 'noWallsLeft';
  const { size } = state;
  if (!Number.isInteger(wall.x) || !Number.isInteger(wall.y) || wall.x < 0 || wall.y < 0 ||
      wall.x > size - 2 || wall.y > size - 2 || (wall.o !== 'h' && wall.o !== 'v')) return 'outOfBounds';
  const clash = state.walls.some((w) =>
    (w.x === wall.x && w.y === wall.y) || // same slot, or a cross
    (w.o === wall.o && (wall.o === 'h' ? w.y === wall.y && Math.abs(w.x - wall.x) === 1
                                       : w.x === wall.x && Math.abs(w.y - wall.y) === 1)));
  if (clash) return 'overlaps';
  const walls = [...state.walls, wall];
  for (let s = 0; s < state.pawns.length; s++) {
    const targets = targetsOf(state, s);
    for (const p of state.pawns[s]) {
      if (p && wallDistance(size, walls, p, targets) === Infinity) return 'sealsPath';
    }
  }
  return null;
}

export type TurnError = 'gameOver' | 'notYourTurn' | 'illegalMove' | 'moveRequired' | 'wallRequired' | WallError;

/** Applies one whole turn (move, then wall). Returns the new state or the reason it is illegal. */
export function applyTurn(state: GameState, seat: number, turn: Turn): GameState | { error: TurnError } {
  if (state.winner !== null) return { error: 'gameOver' };
  if (seat !== state.turn) return { error: 'notYourTurn' };
  let next = state;
  if (turn.move) {
    const { pawn, to } = turn.move;
    if (!legalMoves(state, seat, pawn).some((p) => same(p, to))) return { error: 'illegalMove' };
    const pawns = state.pawns.map((ps, s) => ps.map((p, i) => {
      if (s === seat && i === pawn) return { x: to.x, y: to.y };
      return p && same(p, to) ? null : p; // only a winning move lands on a pawn; the rulebook removes it
    }));
    next = { ...state, pawns };
    if (targetsOf(state, seat).some((t) => same(t, to))) {
      return { ...next, winner: seat, turns: state.turns + 1 };
    }
  } else if (hasAnyMove(state, seat)) {
    return { error: 'moveRequired' };
  }
  if (turn.wall) {
    const err = wallError(next, seat, turn.wall);
    if (err) return { error: err };
    next = {
      ...next,
      walls: [...next.walls, { x: turn.wall.x, y: turn.wall.y, o: turn.wall.o }],
      wallsLeft: next.wallsLeft.map((n, s) => (s === seat ? n - 1 : n)),
    };
  } else if (next.wallsLeft[seat] > 0 && anyLegalWall(next, seat)) {
    return { error: 'wallRequired' };
  }
  return { ...next, turn: nextSeat(next, seat), turns: state.turns + 1 };
}

function anyLegalWall(state: GameState, seat: number): boolean {
  for (let x = 0; x < state.size - 1; x++) {
    for (let y = 0; y < state.size - 1; y++) {
      for (const o of ['h', 'v'] as const) if (!wallError(state, seat, { x, y, o })) return true;
    }
  }
  return false;
}

function nextSeat(state: GameState, seat: number): number {
  const n = state.sides.length;
  for (let i = 1; i <= n; i++) {
    const s = (seat + i) % n;
    if (!state.out[s]) return s;
  }
  return seat;
}

/** Takes a seat out of the game (forfeit): its pawns leave the board, its walls stay. */
export function forfeit(state: GameState, seat: number): GameState {
  if (state.winner !== null || state.out[seat]) return state;
  const out = state.out.map((o, s) => o || s === seat);
  const pawns = state.pawns.map((ps, s) => (s === seat ? ps.map(() => null) : ps));
  const left = out.flatMap((o, s) => (o ? [] : [s]));
  const next = { ...state, out, pawns };
  if (left.length === 1) return { ...next, winner: left[0] };
  return state.turn === seat ? { ...next, turn: nextSeat(next, seat) } : next;
}
