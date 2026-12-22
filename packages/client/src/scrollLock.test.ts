import { afterEach, expect, it, vi } from 'vitest';
import { lockScroll } from './scrollLock.ts';

afterEach(() => vi.unstubAllGlobals());

const page = (clientWidth: number) => {
  vi.stubGlobal('window', { innerWidth: 1000 });
  return { clientWidth, style: { overflow: '', paddingRight: '' } } as unknown as HTMLElement;
};

it('holds the page until the last dialog closes, in any order', () => {
  const root = page(1000);
  const closeFirst = lockScroll(root);
  const closeSecond = lockScroll(root);
  expect(root.style).toEqual({ overflow: 'hidden', paddingRight: '' });
  closeFirst();
  expect(root.style.overflow).toBe('hidden');
  closeSecond();
  expect(root.style.overflow).toBe('');
});

it('keeps the room of a desktop scrollbar while it is hidden', () => {
  const root = page(985);
  const close = lockScroll(root);
  expect(root.style.paddingRight).toBe('15px');
  close();
  expect(root.style.paddingRight).toBe('');
});
