import { afterEach, expect, it, vi } from 'vitest';
import { copyText } from './clipboard.ts';

afterEach(() => vi.unstubAllGlobals());

// Just enough of a page: a body, maybe a dialog around the button, and the two ways to copy.
function page({ exec, write, inDialog = false }: { exec: () => boolean; write?: (text: string) => Promise<void>; inDialog?: boolean }) {
  const box = { value: '', readOnly: false, style: {}, select: vi.fn(), remove: vi.fn() };
  const body = { appendChild: vi.fn() };
  const dialog = { appendChild: vi.fn() };
  const button = { focus: vi.fn(), closest: () => (inDialog ? dialog : null) };
  vi.stubGlobal('document', { activeElement: button, body, createElement: () => box, execCommand: vi.fn(exec) });
  vi.stubGlobal('navigator', { clipboard: write && { writeText: write } });
  return { box, body, dialog, button, from: button as unknown as Element };
}

it('copies within the tap, before anything is awaited, and gives the focus back', async () => {
  let tapped = true;
  const write = vi.fn(async () => {});
  const { box, body, button, from } = page({ exec: () => tapped, write });
  const result = copyText('link', from);
  tapped = false;
  expect(await result).toBe(true);
  expect(box.value).toBe('link');
  expect(body.appendChild).toHaveBeenCalledWith(box);
  expect(box.remove).toHaveBeenCalled();
  expect(button.focus).toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
});

it('selects inside the open dialog, since the page behind it is inert', async () => {
  const { box, body, dialog, from } = page({ exec: () => true, inDialog: true });
  expect(await copyText('record', from)).toBe(true);
  expect(dialog.appendChild).toHaveBeenCalledWith(box);
  expect(body.appendChild).not.toHaveBeenCalled();
});

it('then tries the async API, and says so when that is refused or missing', async () => {
  const write = vi.fn(async () => {});
  expect(await copyText('link', page({ exec: () => false, write }).from)).toBe(true);
  expect(write).toHaveBeenCalledWith('link');
  expect(await copyText('link', page({ exec: () => false, write: async () => { throw new Error('denied'); } }).from)).toBe(false);
  expect(await copyText('link', page({ exec: () => { throw new Error('gone'); } }).from)).toBe(false);
});
