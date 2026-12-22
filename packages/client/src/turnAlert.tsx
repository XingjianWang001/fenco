import { useEffect } from 'react';
import type { RoomView } from '@fenco/shared';
import { Countdown, viewpoint } from './Game.tsx';
import type { Strings } from './i18n.ts';

// Keeps you from losing a turn to the clock because you were looking elsewhere: at another tab, or at a dialog over the table.

/** When this device's own turn runs out; null while no clock of yours runs. Pass and Play never has one. */
export function ownClock(room: RoomView | null, me: string | null, deadline: number | null): number | null {
  const game = room?.game;
  if (!game || !me || game.winner !== null || viewpoint(room, me).acting !== game.turn) return null;
  return deadline;
}

/** Background timers run at most once a second, so it can't blink faster. */
const TITLE_BLINK_MS = 1000;

/** Sets the tab title. With an `alert`, the two alternate for as long as the page is hidden. Returns the way to stop. */
export function showTitle(title: string, alert: string | null, doc: Document = document): () => void {
  let alerting = false;
  const blink = () => {
    alerting = alert !== null && doc.hidden && !alerting;
    doc.title = alerting ? alert! : title;
  };
  blink();
  if (alert === null) return () => {};
  const id = setInterval(blink, TITLE_BLINK_MS);
  doc.addEventListener('visibilitychange', blink); // back on the page: the plain title at once
  return () => {
    clearInterval(id);
    doc.removeEventListener('visibilitychange', blink);
  };
}

/** The one owner of document.title. */
export function useTitle(title: string, alert: string | null): void {
  useEffect(() => showTitle(title, alert), [title, alert]);
}

/** Your running clock in the heading row of a dialog that covers the table. Nothing shows while it isn't your turn. */
export function TurnClock({ clock, t }: { clock: number | null; t: Strings }) {
  return (
    <>
      {/* The prompt's live region is inert behind the dialog, so the turn is announced from here. */}
      <span className="sr-only" role="status">{clock !== null && t.yourTurn}</span>
      {clock !== null && <Countdown deadline={clock} mine words={t.yourTurn} />}
    </>
  );
}
