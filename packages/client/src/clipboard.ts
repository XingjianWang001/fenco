/**
 * Copies text from a tap on `from`; false when the browser allows neither way, so the caller must show the text instead.
 * execCommand goes first and at once: in-app WebViews and cross-origin iframes (the Toy Edition's) often refuse the async API,
 * and by the time it says no the tap no longer counts for a second try.
 */
export async function copyText(text: string, from: Element): Promise<boolean> {
  if (copyBySelection(text, from)) return true;
  try {
    await navigator.clipboard.writeText(text); // also throws when there is no clipboard at all
    return true;
  } catch {
    return false;
  }
}

function copyBySelection(text: string, from: Element): boolean {
  const focused = document.activeElement as HTMLElement | null;
  const box = document.createElement('textarea');
  box.value = text;
  box.readOnly = true; // no keyboard on a phone
  box.style.cssText = 'position: fixed; top: 0; left: -9999px; font-size: 16px'; // iOS zooms in on anything smaller
  // While a modal dialog is open the rest of the page is inert and can't be selected, so the box goes inside it.
  (from.closest('dialog') ?? document.body).appendChild(box);
  try {
    box.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    box.remove();
    focused?.focus({ preventScroll: true });
  }
}

/** For the `ref` of a box shown when copying failed: its text comes selected even when the page has no focus, where onFocus never fires. */
export const selectAll = (box: HTMLInputElement | HTMLTextAreaElement | null): void => box?.select();
