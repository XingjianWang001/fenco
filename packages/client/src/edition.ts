import { clampNickname } from '@fenco/shared';

// Toy Edition (coup ADR 0019): the same client built with `pnpm build:toy`, i.e. vite's toy mode.
export const TOY = import.meta.env.MODE === 'toy';
// The Toy page is not on the server's origin, so it needs the full address; the Web Edition is same-origin.
export const SERVER: string = import.meta.env.VITE_SERVER_URL ?? '';

// The Toy runs in an iframe on www.bilibilitoy.com wrapped by the same path on www.bilibili.com, which is what friends must get.
// The wrapper passes the query string through and drops the fragment, so the code rides on ?room=.
export function inviteLink(roomCode: string, toy = TOY): string {
  if (toy) return `https://www.bilibili.com${window.location.pathname}?room=${roomCode}`;
  return `${window.location.origin}${window.location.pathname}?room=${roomCode}`;
}

interface ToySdk {
  isSupport(ability: string): Promise<boolean>;
  getUserProfile(): Promise<{ nickname?: unknown }>;
  share(req: { path: string }): Promise<void>;
  getQrCode(req: { path: string; size: number }): Promise<{ base64: string }>;
  // The picture is a whole data:image/png;base64,… string: 2 MB at most to share, 5 MB for the album.
  sharePicture(req: { base64Data: string }): Promise<void>;
  saveImageToAlbum(req: { base64Data: string; hintMsg?: string }): Promise<unknown>;
  onContainerChange(listener: (state: ToyContainerState) => void): () => void;
  getContainerState(): Promise<ToyContainerState>;
}
const SIDES = ['top', 'right', 'bottom', 'left'] as const;
interface ToyContainerState {
  safeArea: Record<(typeof SIDES)[number], number>;
}
declare global {
  interface Window {
    toy?: ToySdk;
  }
}

// The SDK works through the Bilibili page around the iframe. In a Toy page opened on its own nobody answers, and every question to the
// SDK, so also creating or joining a room, waits 10 s for that handshake: don't ask there.
const embeddedSdk = TOY && window.parent !== window ? window.toy : undefined;

// In the Bilibili app the Toy is full screen under the status bar, a capsule and a bottom bar. Keep out of the safe area the
// platform reports (--toy-safe-*), and mark data-toy-app so the CSS ignores env(safe-area-inset-*) there, as the platform asks.
export async function followToySafeArea(sdk = embeddedSdk, root: HTMLElement = document.documentElement): Promise<void> {
  const apply = ({ safeArea }: ToyContainerState) => {
    root.toggleAttribute('data-toy-app', true);
    for (const side of SIDES) {
      if (Number.isFinite(safeArea?.[side])) root.style.setProperty(`--toy-safe-${side}`, `${Math.max(0, safeArea[side])}px`);
    }
  };
  try {
    if (!sdk || !(await sdk.isSupport('onContainerChange'))) return;
    sdk.onContainerChange(apply);
    void sdk.getContainerState().then(apply, () => {});
  } catch {
    // lay out as a plain page
  }
}

// Share and QR take a path relative to this Toy; the platform builds the full link (the same one inviteLink makes).
const roomPath = (roomCode: string) => `index.html?room=${roomCode}`;

export async function toyShare(sdk = embeddedSdk): Promise<((roomCode: string) => void) | null> {
  try {
    if (!sdk || !(await sdk.isSupport('share'))) return null;
    return (roomCode) => void sdk.share({ path: roomPath(roomCode) }).catch(() => {});
  } catch {
    return null;
  }
}

export async function toyQrCode(sdk = embeddedSdk): Promise<((roomCode: string) => Promise<string>) | null> {
  try {
    if (!sdk || !(await sdk.isSupport('getQrCode'))) return null;
    return async (roomCode) => {
      const { base64 } = await sdk.getQrCode({ path: roomPath(roomCode), size: 480 });
      return base64.startsWith('data:') ? base64 : `data:image/png;base64,${base64}`;
    };
  } catch {
    return null;
  }
}

/** What the Bilibili app can do with a picture (a data URL). Only the app supports either; a browser gets neither, and a Toy page
 *  opened on its own doesn't ask, as the SDK would wait 10 s there for a Bilibili page around it to answer. */
export async function toyPicture(sdk: Pick<ToySdk, 'isSupport' | 'sharePicture' | 'saveImageToAlbum'> | undefined = window.parent !== window ? window.toy : undefined): Promise<{ share?: (image: string) => Promise<unknown>; save?: (image: string) => Promise<unknown> }> {
  try {
    if (!sdk) return {};
    const [share, save] = await Promise.all([sdk.isSupport('sharePicture'), sdk.isSupport('saveImageToAlbum')]);
    return {
      ...(share && { share: (image: string) => sdk.sharePicture({ base64Data: image }) }),
      ...(save && { save: (image: string) => sdk.saveImageToAlbum({ base64Data: image, hintMsg: '保存战绩图需要相册权限' }) }),
    };
  } catch {
    return {};
  }
}

// The platform forbids typed nicknames: use the Bilibili one, or a system-given one when it can't be read.
export const randomNickname = () => `玩家${Math.floor(1000 + Math.random() * 9000)}`;

// The first profile read must come from the player's own tap, so ask whether it's supported at load and read it on the click.
export const profileSupported: Promise<boolean> = embeddedSdk?.isSupport('getUserProfile').catch(() => false) ?? Promise.resolve(false);

export async function toyNickname(sdk = embeddedSdk): Promise<string> {
  try {
    if (sdk && (await profileSupported)) return clampNickname((await sdk.getUserProfile()).nickname) ?? randomNickname();
  } catch {
    // fall through
  }
  return randomNickname();
}
