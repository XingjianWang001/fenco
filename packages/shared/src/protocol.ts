import type { GameState, HardLevel, Mode, Pos, Turn, Wall } from '@fenco/engine';
import { isValidNickname } from './nickname.ts';

// The client sends this when it connects; a mismatch shows an "updating" notice (coup ADR 0019: Toy updates wait for review).
export const PROTOCOL_VERSION = 2; // 2: one pawn, a turn is a step or a wall
export const VERSION_MISMATCH = 'versionMismatch';

export const TURN_TIMEOUT_MS = 45_000;
export const DISCONNECT_GRACE_MS = 60_000;
export const MAX_SEATS = 4;

/** The computer a room plays against: a level, or with two players one of the named players (docs/spec.md). */
export type Difficulty = 'normal' | HardLevel;
export type Named = 'alan' | 'grace' | 'ada';
export const NAMED: readonly Named[] = ['alan', 'grace', 'ada'];
export const isNamed = (d: Difficulty): d is Named => (NAMED as readonly Difficulty[]).includes(d);
export const DIFFICULTIES: readonly Difficulty[] = ['normal', 'hard', 'expert', ...NAMED];
export type Options = { mode: Mode; difficulty?: Difficulty };

/** What a room of `players` can pick: expert and the named players only with two. */
export function levelsFor(players: number): readonly Difficulty[] {
  return players <= 2 ? DIFFICULTIES : ['normal', 'hard'];
}

/** What a room of `players` plays against: a two-player pick becomes hard with three or four. */
export function levelFor(players: number, difficulty: Difficulty = 'normal'): Difficulty {
  return levelsFor(players).includes(difficulty) ? difficulty : 'hard';
}
export const DEFAULT_OPTIONS: Options = { mode: 'opposite' };

export type ClientIntent =
  | { type: 'createRoom'; name: string }
  | { type: 'quickJoin'; name: string }
  | { type: 'joinRoom'; roomCode: string; name: string; playerId?: string; secret?: string }
  | { type: 'startSolo'; seats: number; options: Options }
  /** Pass and Play: one device, a human or a computer in each seat, at least two humans. */
  | { type: 'startLocal'; humans: boolean[]; options: Options }
  | { type: 'setOptions'; options: Options }
  /** The host lets Quick Join bring strangers in, or not; the code and link work either way. */
  | { type: 'setRoomOpen'; open: boolean }
  | { type: 'addComputer' }
  | { type: 'removePlayer'; playerId: string }
  | { type: 'startGame' }
  | { type: 'playTurn'; turn: Turn }
  | { type: 'rematch' }
  | { type: 'leaveRoom' };

const isInt = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const isString = (v: unknown): v is string => typeof v === 'string';
const isOptionalString = (v: unknown): v is string | undefined => v === undefined || typeof v === 'string';

function parseOptions(raw: unknown): Options | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (r.mode !== 'opposite' && r.mode !== 'center') return null;
  if (r.difficulty === undefined) return { mode: r.mode }; // older v2 clients play normal
  const difficulty = DIFFICULTIES.find((d) => d === r.difficulty);
  if (!difficulty) return null;
  return { mode: r.mode, difficulty };
}

function parsePos(raw: unknown): Pos | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  return isInt(r.x, 0, 20) && isInt(r.y, 0, 20) ? { x: r.x, y: r.y } : null;
}

function parseTurn(raw: unknown): Turn | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  switch (r.type) {
    case 'move': {
      const to = parsePos(r.to);
      return to ? { type: 'move', to } : null;
    }
    case 'wall': {
      const w = (r.wall ?? {}) as Record<string, unknown>;
      const at = parsePos(w);
      return at && (w.o === 'h' || w.o === 'v') ? { type: 'wall', wall: { ...at, o: w.o } } : null;
    }
    case 'pass':
      return { type: 'pass' };
    default:
      return null;
  }
}

// Socket input is untrusted: shapes are checked only here, then rebuilt from known fields. Rooms check game rules only.
export function parseClientIntent(raw: unknown): ClientIntent | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  switch (r.type) {
    case 'addComputer':
    case 'startGame':
    case 'rematch':
    case 'leaveRoom':
      return { type: r.type };
    case 'createRoom':
    case 'quickJoin':
      return isString(r.name) ? { type: r.type, name: r.name } : null;
    case 'joinRoom':
      return isString(r.roomCode) && isString(r.name) && isOptionalString(r.playerId) && isOptionalString(r.secret)
        ? { type: 'joinRoom', roomCode: r.roomCode, name: r.name, playerId: r.playerId, secret: r.secret }
        : null;
    case 'startSolo': {
      const options = parseOptions(r.options);
      return options && isInt(r.seats, 2, MAX_SEATS) ? { type: 'startSolo', seats: r.seats, options } : null;
    }
    case 'startLocal': {
      const options = parseOptions(r.options);
      const humans = r.humans;
      const ok = Array.isArray(humans) && humans.length >= 2 && humans.length <= MAX_SEATS
        && humans.every((h) => typeof h === 'boolean') && humans.filter(Boolean).length >= 2;
      return options && ok ? { type: 'startLocal', humans: humans.map(Boolean), options } : null;
    }
    case 'setOptions': {
      const options = parseOptions(r.options);
      return options ? { type: 'setOptions', options } : null;
    }
    case 'setRoomOpen':
      return typeof r.open === 'boolean' ? { type: 'setRoomOpen', open: r.open } : null;
    case 'removePlayer':
      return isString(r.playerId) ? { type: 'removePlayer', playerId: r.playerId } : null;
    case 'playTurn': {
      const turn = parseTurn(r.turn);
      return turn ? { type: 'playTurn', turn } : null;
    }
    default:
      return null;
  }
}

export { isValidNickname };

export type ErrorCode =
  | 'roomNotFound' | 'roomFull' | 'gameAlreadyStarted' | 'hostOnly' | 'minimumPlayers'
  | 'illegalIntent' | 'illegalTurn' | 'invalidName' | 'serverBusy' | 'unexpected';

export interface RoomPlayer {
  id: string;
  name: string;
  isComputer: boolean;
  connected: boolean;
  score: number;
  wantsRematch: boolean;
}

/** One line of the game record, in model coordinates. `timedOut`: the player's clock ran out and the normal computer played it. */
export type LogEntry =
  | { type: 'move'; seat: number; from: Pos; to: Pos; timedOut?: true }
  | { type: 'wall'; seat: number; wall: Wall; timedOut?: true }
  | { type: 'pass'; seat: number; timedOut?: true }
  | { type: 'forfeit'; seat: number };

export interface RoomView {
  code: string;
  solo: boolean;
  /** Pass and Play: every human seat is played from this one device, with no clock. Absent from older servers. */
  local?: boolean;
  /** Quick Join may bring strangers here. Everyone is sent it, only the host is shown it. Absent from older servers. */
  open?: boolean;
  hostId: string;
  players: RoomPlayer[]; // join order; also the seat order of the current game
  options: Options;
  game: GameState | null;
  /** Who sat in each engine seat of the current game; kept after a player leaves so the board can still name them. */
  seats: { id: string; name: string; isComputer: boolean }[];
  /** Milliseconds left on the current human turn; null when no clock runs (computer turn, paused, game over). */
  remainingMs: number | null;
  gameNumber: number;
  /** Every turn of the current game in order, and every seat that left it; empty before the first game. */
  log: LogEntry[];
}

export type ServerMessage =
  | { type: 'joined'; roomCode: string; playerId: string; secret: string }
  | { type: 'room'; room: RoomView }
  | { type: 'error'; code: ErrorCode; inRoom: boolean }
  | { type: 'left'; reason: 'left' | 'removed' | 'replaced' };
