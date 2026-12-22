import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { transform } from 'lightningcss';
import { createGame } from '@fenco/engine';
import type { RoomView } from '@fenco/shared';
import { toyPicture } from './edition.ts';
import { HEX, hasVictory, victoryWords } from './Victory.tsx';
import { strings } from './i18n.ts';

const zh = strings('zh');
const en = strings('en');

/** A finished game: 'C' is a computer, anything else a person of that name (and id). */
function won(seats: string[], winner: number, room: Partial<RoomView> = {}): RoomView {
  let computers = 0;
  return {
    code: 'ABCDEF', solo: false, hostId: seats[0], players: [], options: { mode: 'opposite', difficulty: 'expert' }, remainingMs: null, gameNumber: 1, log: [],
    seats: seats.map((name, i) => (name === 'C' ? { id: `c${i}`, name: String(++computers), isComputer: true } : { id: name, name, isComputer: false })),
    game: { ...createGame({ players: seats.length as 2 | 3 | 4 }), winner },
    ...room,
  };
}

it('only the winner gets the picture, and a shared device whenever a person won', () => {
  expect(hasVictory(won(['ann', 'bo'], 0), 'ann')).toBe(true);
  expect(hasVictory(won(['ann', 'bo'], 1), 'ann')).toBe(false);
  expect(hasVictory(won(['ann', 'C'], 1), 'ann')).toBe(false);
  expect(hasVictory(won(['P1', 'P2', 'C'], 1, { solo: true, local: true }), 'P1')).toBe(true);
  expect(hasVictory(won(['P1', 'P2', 'C'], 2, { solo: true, local: true }), 'P1')).toBe(false);
  const running = won(['ann', 'bo'], 0);
  expect(hasVictory({ ...running, game: { ...running.game!, winner: null } }, 'ann')).toBe(false);
});

it('is worded for the person who receives it: never "you", and a computer says what it is', () => {
  expect(victoryWords(won(['-', 'C'], 0, { solo: true }), zh)).toEqual({ headline: '赢了 电脑 · 超强', names: ['我', '电脑 · 超强'] });
  expect(victoryWords(won(['-', 'C'], 0, { solo: true, options: { mode: 'opposite', difficulty: 'grace' } }), en).headline).toBe('Beat Computer · Grace');
  const four = victoryWords(won(['-', 'C', 'C', 'C'], 0, { solo: true, options: { mode: 'center', difficulty: 'hard' } }), zh);
  expect(four).toEqual({ headline: '赢了 3 个电脑 · 困难', names: ['我', '电脑 1 · 困难', '电脑 2 · 困难', '电脑 3 · 困难'] });
  expect(victoryWords(won(['木匠', 'Bo', 'C'], 0), zh)).toEqual({ headline: '木匠 获胜', names: ['木匠', 'Bo', '电脑 · 超强'] });
  expect(victoryWords(won(['P1', 'P2'], 1, { solo: true, local: true }), zh)).toEqual({ headline: '玩家 2 获胜', names: ['玩家 1', '玩家 2'] });
});

it('wears the colours of style.css, as the build lowers them for an old WebView', () => {
  const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8');
  for (const [name, hex] of Object.entries(HEX)) {
    const token = new RegExp(`--${name}: (oklch\\([^)]+\\))`).exec(css)![1];
    const lowered = transform({ filename: 'a.css', code: Buffer.from(`a{color:${token}}`), targets: { chrome: 87 << 16 }, minify: true }).code.toString();
    expect(lowered, name).toContain(`color:${hex}`);
  }
});

it('hands the picture to the Bilibili app for whatever it supports, and offers nothing when the SDK fails', async () => {
  const calls: string[] = [];
  const sdk = (supported: string[]) => ({
    isSupport: async (ability: string) => supported.includes(ability),
    sharePicture: async ({ base64Data }: { base64Data: string }) => void calls.push(`share ${base64Data}`),
    saveImageToAlbum: async ({ base64Data }: { base64Data: string }) => void calls.push(`save ${base64Data}`),
  });
  const both = await toyPicture(sdk(['sharePicture', 'saveImageToAlbum']));
  await both.share?.('data:image/png;base64,AA');
  await both.save?.('data:image/png;base64,BB');
  expect(calls).toEqual(['share data:image/png;base64,AA', 'save data:image/png;base64,BB']);
  expect(Object.keys(await toyPicture(sdk(['sharePicture'])))).toEqual(['share']);
  expect(await toyPicture(sdk([]))).toEqual({});
  expect(await toyPicture({ ...sdk([]), isSupport: () => Promise.reject(new Error('boom')) })).toEqual({});
});
