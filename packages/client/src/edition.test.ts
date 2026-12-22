import { expect, it } from 'vitest';
import { toyPicture } from './edition.ts';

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
