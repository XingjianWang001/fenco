import { useEffect, useRef } from 'react';

// Two spare history entries, not one: Chrome's Back button skips entries pushed since the player last touched the page, so
// after one Back opens a dialog nothing can be added for the next Back, the one that should close it. It has to be there already.
// A third Back in a row without a touch leaves all the same; that is the browser's rule against pages that trap you.
const DEPTH = 2;
/** How many spare entries lie between here and the page's own. In history.state, so a refresh knows them and adds no more. */
const spare = (): number => history.state?.backGuard ?? 0;
const fill = () => {
  for (let n = spare() + 1; n <= DEPTH; n++) history.pushState({ backGuard: n }, '');
};

/**
 * While `on`, the phone's Back button or edge swipe calls onBack instead of leaving the page. Once off, the spare entries are
 * taken away again, so Back works as if they had never been there. Null: not known yet, leave the history as it is.
 */
export function useBackGuard(on: boolean | null, onBack: () => void): void {
  const latest = useRef({ on, onBack });
  latest.current = { on, onBack };
  // history.go() lands later, and a rematch may start in between; until it lands, what history.state says is out of date.
  const dropping = useRef(false);
  const settle = () => {
    if (dropping.current) return;
    if (latest.current.on) fill();
    else if (latest.current.on === false && spare() > 0) {
      dropping.current = true;
      history.go(-spare());
    }
  };
  useEffect(settle, [on]);
  useEffect(() => {
    const onPop = () => {
      const pressed = !dropping.current && spare() < DEPTH; // else our own go(), or a Forward
      dropping.current = false;
      if (pressed && latest.current.on) {
        latest.current.onBack();
        if (spare() > 0) return; // refilled by the next tap, when Chrome counts it
      }
      settle();
    };
    const onClick = () => { if (latest.current.on) settle(); };
    window.addEventListener('popstate', onPop);
    window.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('click', onClick);
    };
  }, []);
}
