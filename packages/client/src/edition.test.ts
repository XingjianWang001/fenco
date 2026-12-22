import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules(); });

async function toyPage(embedded: boolean) {
  const toy = { isSupport: vi.fn(async () => true), getUserProfile: async () => ({ nickname: '木匠' }) };
  const page: Record<string, unknown> = { toy };
  page.parent = embedded ? {} : page;
  vi.stubGlobal('window', page);
  vi.stubEnv('MODE', 'toy');
  return { toy, edition: await import('./edition.ts') };
}

it('asks the Toy SDK only when the Bilibili page is around it', async () => {
  const inside = await toyPage(true);
  expect(await inside.edition.toyNickname()).toBe('木匠');
  vi.resetModules();
  // On its own the SDK would keep every question waiting 10 s for a handshake.
  const alone = await toyPage(false);
  expect(await alone.edition.toyNickname()).toMatch(/^玩家\d{4}$/);
  expect(await alone.edition.toyShare()).toBeNull();
  expect(alone.toy.isSupport).not.toHaveBeenCalled();
});
