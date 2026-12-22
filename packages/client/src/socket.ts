import { io, type Socket } from 'socket.io-client';
import { PROTOCOL_VERSION, type ClientIntent, type ServerMessage } from '@fenco/shared';
import { SERVER } from './edition.ts';

// The server answers every intent at once. Silence means the link is dead and the browser hasn't noticed (a phone changing
// networks), so start it over rather than wait up to 45 s for the ping to time out.
const REPLY_TIMEOUT_MS = 8000;
let silence: ReturnType<typeof setTimeout> | undefined;

export function connect(): Socket {
  const options = { auth: { protocol: PROTOCOL_VERSION } };
  const socket = SERVER ? io(SERVER, options) : io(options);
  socket.onAny(() => clearTimeout(silence));
  socket.on('disconnect', () => clearTimeout(silence));
  return socket;
}

export function send(socket: Socket, intent: ClientIntent): boolean {
  // socket.io buffers emits while offline; a buffered intent would reach the server before the rejoin.
  if (!socket.connected) return false;
  socket.emit('intent', intent);
  clearTimeout(silence);
  silence = setTimeout(() => socket.disconnect().connect(), REPLY_TIMEOUT_MS);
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
