import { describe, expect, it } from 'vitest';
import { findLegacyCssProblems } from './legacyCss.ts';

const problems = (css: string) => findLegacyCssProblems(css);

describe('findLegacyCssProblems', () => {
  it('passes what Lightning CSS emits for oklch(): a plain value first, newer ones after it or in @supports', () => {
    expect(problems('.a{fill:#7d4e33;fill:lab(40% 20 30)}:root{--x:#fff}@supports (color:lab(0% 0 0)){:root{--x:lab(99% 0 0)}}')).toEqual([]);
  });

  it('flags a custom property set to a newer colour, which an old browser keeps and then cannot use (the black board)', () => {
    expect(problems(':root{--linen:oklch(.955 .018 82)}')).toHaveLength(1);
    expect(problems(':root{--linen:#fff;--linen:oklch(.955 .018 82)}')).toHaveLength(1);
  });

  it('flags a newer feature mixed with var(), where a fallback before it cannot help', () => {
    expect(problems('.w{fill:var(--wall);fill:color-mix(in oklch,var(--wall) 90%,transparent)}')).toHaveLength(1);
    expect(problems('.b{width:calc(100vh - var(--h));width:calc(100dvh - var(--h))}')).toHaveLength(1);
  });

  it('passes the same inside a matching @supports, nested in @media too', () => {
    expect(problems('@supports (height:1dvh){.b{width:calc(100dvh - var(--h))}}')).toEqual([]);
    expect(problems('@media (max-width:768px){@supports (color:color-mix(in oklch,red,red)){.w{fill:color-mix(in oklch,var(--a),red)}}}')).toEqual([]);
    expect(problems('@supports (height:1dvh){.w{fill:color-mix(in oklch,var(--a),red)}}')).toHaveLength(1);
  });

  it('wants a plain value before a newer one without var()', () => {
    expect(problems('.a{min-height:100dvh}')).toHaveLength(1);
    expect(problems('.a{min-height:100vh;min-height:100dvh}')).toEqual([]);
  });

  it('flags selectors, at-rules and properties an old browser drops whole', () => {
    expect(problems('.a:has(.b){color:red}')).toHaveLength(1);
    expect(problems('@container (width>1px){.a{color:red}}')).toHaveLength(1);
    expect(problems('.a{aspect-ratio:1}')).toHaveLength(1);
    expect(problems('@supports (aspect-ratio:1){.a{aspect-ratio:1}}')).toEqual([]);
  });

  it('reads keyframes, strings and words that only look like colour functions', () => {
    expect(problems('@keyframes pop{from{transform:scale(0)}}.a{content:"lab(";font-family:"color(x)";animation:pop 1s}')).toEqual([]);
    expect(problems('.a{background:url(data:image/svg+xml;utf8,x)}')).toEqual([]);
  });
});
