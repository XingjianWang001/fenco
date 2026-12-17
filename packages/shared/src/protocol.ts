import type { GameState, Mode, Pos, Turn, Wall } from '@fenco/engine';
import { isValidNickname } from './nickname.ts';

// The client sends this when it connects; a mismatch shows an "updating" notice (coup ADR 0019: Toy updates wait for review).
export const PROTOCOL_VERSION = 1;
export const VERSION_MISMATCH = 'versionMismatch';

export const TURN_TIMEOUT_MS = 45_000;
export const DISCONNECT_GRACE_MS = 60_000;
export const MAX_SEATS = 4;

export type Options = { mode: Mode; pawns: 1 | 2 };
export const DEFAULT_OPTIONS: Options = { mode: 'opposite', pawns: 1 };

export type ClientIntent =
  | { type: 'createRoom'; name: string }
  | { type: 'quickJoin'; name: string }
  | { type: 'joinRoom'; roomCode: string; name: string; playerId?: string; secret?: string }
  | { type: 'startSolo'; seats: number; options: Options }
  | { type: 'setOptions'; options: Options }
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
  if ((r.mode !== 'opposite' && r.mode !== 'center') || (r.pawns !== 1 && r.pawns !== 2)) return null;
  return { mode: r.mode, pawns: r.pawns };
}

function parsePos(raw: unknown): Pos | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  return isInt(r.x, 0, 20) && isInt(r.y, 0, 20) ? { x: r.x, y: r.y } : null;
}

function parseTurn(raw: unknown): Turn | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  let move: Turn['move'] = null;
  if (r.move !== null) {
    const m = (r.move ?? {}) as Record<string, unknown>;
    const to = parsePos(m.to);
    if (!isInt(m.pawn, 0, 1) || !to) return null;
    move = { pawn: m.pawn, to };
  }
  let wall: Wall | null = null;
  if (r.wall !== null) {
    const w = (r.wall ?? {}) as Record<string, unknown>;
    const at = parsePos(w);
    if (!at || (w.o !== 'h' && w.o !== 'v')) return null;
    wall = { ...at, o: w.o };
  }
  return { move, wall };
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
    case 'setOptions': {
      const options = parseOptions(r.options);
      return options ? { type: 'setOptions', options } : null;
    }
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

export interface RoomView {
  code: string;
  solo: boolean;
  hostId: string;
  players: RoomPlayer[]; // join order; also the seat order of the current game
  options: Options;
  game: GameState | null;
  /** Who sat in each engine seat of the current game; kept after a player leaves so the board can still name them. */
  seats: { id: string; name: string; isComputer: boolean }[];
  /** Milliseconds left on the current human turn; null when no clock runs (computer turn, paused, game over). */
  remainingMs: number | null;
  gameNumber: number;
}

export type ServerMessage =
  | { type: 'joined'; roomCode: string; playerId: string; secret: string }
  | { type: 'room'; room: RoomView }
  | { type: 'error'; code: ErrorCode; inRoom: boolean }
  | { type: 'left'; reason: 'left' | 'removed' | 'replaced' };
