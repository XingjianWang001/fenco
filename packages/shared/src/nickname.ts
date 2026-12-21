// Safari before 14.1 has no Intl.Segmenter and the page loads this at once; there it counts code points, and the server, which has one, still decides.
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const graphemes = (text: string): string[] => (segmenter ? Array.from(segmenter.segment(text), (g) => g.segment) : Array.from(text));
export const MAX_NICKNAME_CHARACTERS = 12;

export function isValidNickname(name: unknown): name is string {
  // Bound raw input before segmenting: one grapheme can contain many combining marks.
  if (typeof name !== 'string' || name.length > 512 || /[\u0000-\u001f\u007f]/.test(name)) return false;
  const trimmed = name.trim();
  return trimmed.length > 0 && graphemes(trimmed).length <= MAX_NICKNAME_CHARACTERS;
}

// 别处来的名字（Toy 版的 B站 昵称，ADR 0019）收成合法昵称：去掉控制字符，超长的截到上限；什么都不剩就是 null
export function clampNickname(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  const cleaned = name.slice(0, 512).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  const clamped = graphemes(cleaned).slice(0, MAX_NICKNAME_CHARACTERS).join('').trim();
  return isValidNickname(clamped) ? clamped : null;
}
