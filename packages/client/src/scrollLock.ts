// Dialogs may close in another order than they opened, so they are counted and only the last one gives the page back.
let locks = 0;
let restore = () => {};

/** Holds the page still behind an open dialog. Call what it returns, once, when that dialog closes. */
export function lockScroll(root: HTMLElement = document.documentElement): () => void {
  if (locks++ === 0) {
    const { overflow, paddingRight } = root.style;
    // The room a desktop scrollbar takes; kept while it is hidden, or the centred column jumps sideways.
    const bar = window.innerWidth - root.clientWidth;
    root.style.overflow = 'hidden';
    if (bar > 0) root.style.paddingRight = `${bar}px`;
    restore = () => Object.assign(root.style, { overflow, paddingRight });
  }
  return () => {
    if (--locks === 0) restore();
  };
}
