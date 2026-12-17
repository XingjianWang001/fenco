import { io, type Socket } from 'socket.io-client';
import { PROTOCOL_VERSION, type ClientIntent, type ServerMessage } from '@fenco/shared';
import { SERVER } from './edition.ts';

export function connect(): Socket {
  const options = { auth: { protocol: PROTOCOL_VERSION } };
  return SERVER ? io(SERVER, options) : io(options);
}

export function send(socket: Socket, intent: ClientIntent): boolean {
  // socket.io buffers emits while offline; a buffered intent would reach the server before the rejoin. Only leaving may wait.
  if (!socket.connected && intent.type !== 'leaveRoom') return false;
  socket.emit('intent', intent);
  return true;
}

export function onMessage(socket: Socket, handler: (msg: ServerMessage) => void): () => void {
  const events = ['joined', 'room', 'error', 'left'] as const;
  const listeners = events.map((event) => {
    const listener = (payload: Record<string, unknown>) => handler({ type: event, ...payload } as ServerMessage);
    socket.on(event, listener);
    return [event, listener] as const;
  });
  return () => {
    for (const [event, listener] of listeners) socket.off(event, listener);
  };
}

// Browsers may block storage (privacy settings, embedded pages); then we just don't remember.
export function stored<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function store(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // not remembered this time
  }
}

/** Session credentials for getting back into your seat after a refresh or a dropped connection. */
export interface Session {
  roomCode: string;
  playerId: string;
  secret: string;
  at: number;
}
export const SESSION_KEY = 'fenco_session';
// Seats are given up DISCONNECT_GRACE_MS after a drop; an older session can't get back in.
export const SESSION_TTL_MS = 30 * 60_000;
