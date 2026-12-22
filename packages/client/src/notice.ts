import { useEffect } from 'react';

const NOTICE_MS = 4000;

/** Clears a notice after a few seconds in view. A hidden tab doesn't count: "opened in another tab" is only ever read later. */
export function useAutoDismiss(notice: { id: number } | null, dismiss: () => void): void {
  useEffect(() => {
    if (!notice) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = () => {
      clearTimeout(timer);
      if (!document.hidden) timer = setTimeout(dismiss, NOTICE_MS);
    };
    run();
    document.addEventListener('visibilitychange', run);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', run);
    };
  }, [notice]);
}
