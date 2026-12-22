import type { ClientIntent } from '@fenco/shared';

type EntryIntent = Extract<ClientIntent, { type: 'createRoom' | 'quickJoin' | 'joinRoom' | 'startSolo' | 'startLocal' }>;
export type JoinIntent = Extract<EntryIntent, { type: 'joinRoom' }>;
type Pending =
  | { kind: 'restoring' } // the automatic way back into your seat
  | { kind: 'preparing' } // building the intent (the Toy Edition reads a nickname)
  | { kind: 'queued' | 'sent'; intent: EntryIntent };

/**
 * The one request that may be out for a way into a room (after coup_online's entryRequests.ts). Taps, the nickname
 * and connection events can all land before a render, so who holds the entry is decided here; the page only shows `busy`.
 */
export function createEntryRequests(restoring: boolean, send: (intent: EntryIntent) => boolean, setBusy: (busy: boolean) => void) {
  let pending: Pending | null = restoring ? { kind: 'restoring' } : null;

  /** The request was answered or given up. Tells what it was, so an error can be shown where it belongs. */
  function finish(): { restoring: boolean; roomCode: string | null } {
    const sent = pending?.kind === 'sent' ? pending.intent : null;
    const was = { restoring: pending?.kind === 'restoring', roomCode: sent?.type === 'joinRoom' ? sent.roomCode : null };
    pending = null;
    setBusy(false);
    return was;
  }

  function dispatch(intent: EntryIntent) {
    pending = { kind: send(intent) ? 'sent' : 'queued', intent };
  }

  return {
    finish,
    async submit(build: () => EntryIntent | Promise<EntryIntent>) {
      if (pending) return;
      const request: Pending = { kind: 'preparing' };
      pending = request;
      setBusy(true);
      try {
        const intent = await build();
        if (pending === request) dispatch(intent); // else Back, or the way back to your seat, came first
      } catch (error) {
        if (pending === request) finish();
        throw error;
      }
    },
    /** Back: drops a request that has not left this device. */
    cancel() {
      if (pending?.kind === 'preparing' || pending?.kind === 'queued') finish();
    },
    connected(rejoin: JoinIntent | null) {
      if (rejoin) {
        pending = { kind: 'restoring' };
        setBusy(true);
        send(rejoin);
      } else if (pending?.kind === 'queued') {
        dispatch(pending.intent);
      } else if (pending?.kind === 'restoring') {
        finish();
      }
    },
    /** True when a request was lost on the way. The server may have acted on it, so it is never sent again by itself. */
    disconnected(): boolean {
      if (pending?.kind !== 'sent') return false;
      finish();
      return true;
    },
  };
}
