// Pure rules for 封锁棋 (docs/spec.md). Coordinates are 0-indexed, y grows downward.

export type Mode = 'opposite' | 'center';
export type Side = 0 | 1 | 2 | 3; // bottom, left, top, right — clockwise
export type Pos = { x: number; y: number };
/** A wall sits on the groove crossing at (x, y): the corner shared by cells (x,y) and (x+1,y+1).
 *  'h' blocks vertical movement between rows y and y+1 for columns x and x+1;
 *  'v' blocks horizontal movement between columns x and x+1 for rows y and y+1. */
export type Wall = { x: number; y: number; o: 'h' | 'v' };

export type Config = { players: 2 | 3 | 4; mode: Mode; walls: number };

export type GameState = {
  config: Config;
  size: number;
  sides: Side[]; // per seat
  pawns: (Pos | null)[]; // one per seat; null once its seat is out
  walls: Wall[];
  wallsLeft: number[];
  out: boolean[];
  turn: number; // seat index
  winner: number | null;
  turns: number;
};

/** A whole turn: step the pawn, or place a wall. A pass is legal only when neither is possible. */
export type Turn = { type: 'move'; to: Pos } | { type: 'wall'; wall: Wall } | { type: 'pass' };

/** Walls per player: 10 each for two players, 7 each for three or four. */
export function defaultWalls(players: number): number {
  return players === 2 ? 10 : 7;
}

export function boardSize(players: number): number {
  return players === 2 ? 9 : 11;
}

const SEAT_SIDES: Record<2 | 3 | 4, Side[]> = { 2: [0, 2], 3: [0, 1, 2], 4: [0, 1, 2, 3] };

/** The start square of a seat on `side`: the midpoint of that edge. */
export function homeOf(side: Side, size: number): Pos {
  const mid = (size - 1) / 2;
  const edge = size - 1;
  switch (side) {
    case 0: return { x: mid, y: edge };
    case 1: return { x: 0, y: mid };
    case 2: return { x: mid, y: 0 };
    case 3: return { x: edge, y: mid };
  }
}

/** Every square along one edge of the board. */
export function edgeCells(side: Side, size: number): Pos[] {
  const edge = size - 1;
  return Array.from({ length: size }, (_, i) => {
    switch (side) {
      case 0: return { x: i, y: edge };
      case 1: return { x: 0, y: i };
      case 2: return { x: i, y: 0 };
      case 3: return { x: edge, y: i };
    }
  });
}

/** Squares that win for `seat`: any square of the far edge, or the centre square in centre mode. */
export function targetsOf(state: GameState, seat: number): Pos[] {
  const { config, size } = state;
  if (config.mode === 'center') return [{ x: (size - 1) / 2, y: (size - 1) / 2 }];
  return edgeCells(((state.sides[seat] + 2) % 4) as Side, size);
}

export function createGame(config: Partial<Config> & { players: 2 | 3 | 4 }, firstSeat = 0): GameState {
  const full: Config = {
    players: config.players,
    mode: config.players === 2 ? 'opposite' : (config.mode ?? 'opposite'),
    walls: config.walls ?? defaultWalls(config.players),
  };
  const size = boardSize(full.players);
  const sides = SEAT_SIDES[full.players];
  return {
    config: full,
    size,
    sides,
    pawns: sides.map((s) => homeOf(s, size)),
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
const STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

/** True when a wall stands between orthogonally adjacent cells a and b. */
export function blocked(walls: Wall[], a: Pos, b: Pos): boolean {
  if (a.x === b.x) {
    const y = Math.min(a.y, b.y);
    return walls.some((w) => w.o === 'h' && w.y === y && (w.x === a.x || w.x === a.x - 1));
  }
  const x = Math.min(a.x, b.x);
  return walls.some((w) => w.o === 'v' && w.x === x && (w.y === a.y || w.y === a.y - 1));
}

function occupied(state: GameState, p: Pos): boolean {
  return state.pawns.some((q) => q && same(q, p));
}

/** Squares the seat's pawn may step to: one square orthogonally, or over an adjacent pawn.
 *  The jump lands straight behind that pawn; if a wall, the edge or another pawn is there,
 *  it lands on either side of the jumped pawn instead. */
export function legalMoves(state: GameState, seat: number): Pos[] {
  const from = state.pawns[seat];
  if (!from) return [];
  const { size, walls } = state;
  const open = (a: Pos, b: Pos) => inBounds(size, b) && !blocked(walls, a, b);
  const out: Pos[] = [];
  const add = (p: Pos) => { if (!occupied(state, p) && !out.some((q) => same(q, p))) out.push(p); };

  for (const [dx, dy] of STEPS) {
    const next = { x: from.x + dx, y: from.y + dy };
    if (!open(from, next)) continue;
    if (!occupied(state, next)) { add(next); continue; }
    const behind = { x: next.x + dx, y: next.y + dy };
    if (open(next, behind) && !occupied(state, behind)) { add(behind); continue; }
    for (const [sx, sy] of [[dy, dx], [-dy, -dx]]) {
      const side = { x: next.x + sx, y: next.y + sy };
      if (open(next, side)) add(side);
    }
  }
  return out;
}

/** Wall-only shortest path length (4-neighbour) from `from` to the nearest of `goals`; Infinity if none. */
export function wallDistance(size: number, walls: Wall[], from: Pos, goals: Pos[]): number {
  const goal = new Uint8Array(size * size);
  for (const g of goals) goal[g.y * size + g.x] = 1;
  const seen = new Int32Array(size * size).fill(-1);
  const queue: Pos[] = [from];
  seen[from.y * size + from.x] = 0;
  for (let i = 0; i < queue.length; i++) {
    const p = queue[i];
    const d = seen[p.y * size + p.x];
    if (goal[p.y * size + p.x]) return d;
    for (const [dx, dy] of STEPS) {
      const n = { x: p.x + dx, y: p.y + dy };
      if (!inBounds(size, n) || seen[n.y * size + n.x] >= 0 || blocked(walls, p, n)) continue;
      seen[n.y * size + n.x] = d + 1;
      queue.push(n);
    }
  }
  return Infinity;
}

export type WallError = 'noWallsLeft' | 'outOfBounds' | 'overlaps' | 'sealsPath';

/** Why `wall` can't be placed by `seat`, or null if it can. */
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
    const p = state.pawns[s];
    if (p && wallDistance(size, walls, p, targetsOf(state, s)) === Infinity) return 'sealsPath';
  }
  return null;
}

export function anyLegalWall(state: GameState, seat: number): boolean {
  if (state.wallsLeft[seat] <= 0) return false;
  for (let x = 0; x < state.size - 1; x++) {
    for (let y = 0; y < state.size - 1; y++) {
      for (const o of ['h', 'v'] as const) if (!wallError(state, seat, { x, y, o })) return true;
    }
  }
  return false;
}

/** True when the seat can neither step nor place a wall, so its only turn is a pass. */
export function mustPass(state: GameState, seat: number): boolean {
  return legalMoves(state, seat).length === 0 && !anyLegalWall(state, seat);
}

export type TurnError = 'gameOver' | 'notYourTurn' | 'illegalMove' | 'cannotPass' | WallError;

/** Applies one whole turn. Returns the new state or the reason it is illegal. */
export function applyTurn(state: GameState, seat: number, turn: Turn): GameState | { error: TurnError } {
  if (state.winner !== null) return { error: 'gameOver' };
  if (seat !== state.turn) return { error: 'notYourTurn' };
  const done = (next: GameState) => ({ ...next, turn: nextSeat(next, seat), turns: state.turns + 1 });
  switch (turn.type) {
    case 'move': {
      const { to } = turn;
      if (!legalMoves(state, seat).some((p) => same(p, to))) return { error: 'illegalMove' };
      const next = { ...state, pawns: state.pawns.map((p, s) => (s === seat ? { x: to.x, y: to.y } : p)) };
      if (targetsOf(state, seat).some((t) => same(t, to))) return { ...next, winner: seat, turns: state.turns + 1 };
      return done(next);
    }
    case 'wall': {
      const err = wallError(state, seat, turn.wall);
      if (err) return { error: err };
      return done({
        ...state,
        walls: [...state.walls, { x: turn.wall.x, y: turn.wall.y, o: turn.wall.o }],
        wallsLeft: state.wallsLeft.map((n, s) => (s === seat ? n - 1 : n)),
      });
    }
    case 'pass':
      return mustPass(state, seat) ? done(state) : { error: 'cannotPass' };
  }
}

function nextSeat(state: GameState, seat: number): number {
  const n = state.sides.length;
  for (let i = 1; i <= n; i++) {
    const s = (seat + i) % n;
    if (!state.out[s]) return s;
  }
  return seat;
}

/** Takes a seat out of the game (forfeit): its pawn leaves the board, its walls stay. */
export function forfeit(state: GameState, seat: number): GameState {
  if (state.winner !== null || state.out[seat]) return state;
  const out = state.out.map((o, s) => o || s === seat);
  const pawns = state.pawns.map((p, s) => (s === seat ? null : p));
  const left = out.flatMap((o, s) => (o ? [] : [s]));
  const next = { ...state, out, pawns };
  if (left.length === 1) return { ...next, winner: left[0] };
  return state.turn === seat ? { ...next, turn: nextSeat(next, seat) } : next;
}
