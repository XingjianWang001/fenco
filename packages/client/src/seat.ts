import type { JoinIntent } from './entryRequests.ts';
import { store, stored } from './socket.ts';

/** Session credentials for getting back into your seat after a refresh or a dropped connection. */
export interface Session {
  roomCode: string;
  playerId: string;
  secret: string;
  at: number;
}
export const SESSION_KEY = 'fenco_session';
// Seats are given up DISCONNECT_GRACE_MS after a drop, so a page opened later than this doesn't try an old one.
const SESSION_TTL_MS = 30 * 60_000;

/**
 * The seat this tab holds. Storage is shared by every tab and only read when the page opens: after that a tab goes by
 * its own copy, so it never rejoins with (and so takes over) or wipes the seat of another tab.
 * An invite link to another room comes before the stored seat, which is left alone until a room is joined.
 */
export function createSeat(linkCode: string | null) {
  let mine = stored<Session>(SESSION_KEY);
  if (mine && (Date.now() - mine.at >= SESSION_TTL_MS || (linkCode && linkCode !== mine.roomCode))) mine = null;
  const storedIsMine = () => mine !== null && stored<Session>(SESSION_KEY)?.playerId === mine.playerId;

  return {
    rejoin(): JoinIntent | null {
      return mine && { type: 'joinRoom', roomCode: mine.roomCode, name: '-', playerId: mine.playerId, secret: mine.secret };
    },
    take(seat: Omit<Session, 'at'>) {
      mine = { ...seat, at: Date.now() };
      store(SESSION_KEY, mine);
    },
    /** Still in the room: keeps the stored seat fresh. */
    touch() {
      if (storedIsMine()) store(SESSION_KEY, { ...mine, at: Date.now() });
    },
    /** `takenOver`: another tab plays on in this seat, so its credentials stay stored. */
    release(takenOver = false) {
      if (!takenOver && storedIsMine()) store(SESSION_KEY, null);
      mine = null;
    },
  };
}
