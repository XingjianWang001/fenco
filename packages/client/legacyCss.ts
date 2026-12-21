import type { Plugin } from 'vite';

// The Toy Edition runs in app WebViews (Bilibili on Android) about as old as Chrome 87, and the build targets Safari 14 too.
// Lightning CSS gives plain fallbacks for what it can, but an old browser drops a declaration it cannot read only when it can
// tell at parse time: one holding var(), or setting a custom property, is kept and then fails when it is used, and the
// property falls back to its initial value (an SVG fill turns black). This check reads the built CSS and stops the build when
// something newer than that would reach such a browser without a fallback.

type Feature = { name: string; test: RegExp };

// In a value: unsupported in Chrome 87 / Safari 14.
const VALUE_FEATURES: Feature[] = [
  { name: 'dynamic viewport units (dvh, svh, lvh…)', test: /(?<![\w-])[\d.]+[dsl]v(?:h|w|i|b|min|max)\b/ },
  { name: 'container units (cqw…)', test: /(?<![\w-])[\d.]+cq(?:w|h|i|b|min|max)\b/ },
  ...['color-mix', 'oklch', 'oklab', 'lch', 'lab', 'hwb', 'light-dark', 'color'].map((fn) => ({
    name: `${fn}()`,
    test: new RegExp(`(?<![\\w-])${fn}\\(`),
  })),
];
// Properties an old browser ignores outright, taking the layout with them.
const PROPERTIES = ['aspect-ratio', 'translate', 'rotate', 'scale', 'accent-color', 'text-wrap', 'scrollbar-gutter', 'field-sizing', 'interpolate-size', 'transition-behavior'];
// In a selector or at-rule prelude: an old browser drops the whole rule.
const PRELUDE_FEATURES: Feature[] = [
  { name: ':has()', test: /:has\(/ },
  { name: '@container', test: /^@container\b/ },
  { name: '@layer', test: /^@layer\b/ },
  { name: '@scope', test: /^@scope\b/ },
  { name: '@starting-style', test: /^@starting-style\b/ },
];

/** Splits `text` at top-level occurrences of `sep`, skipping strings, comments and brackets. */
function splitTop(text: string, sep: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'") i = text.indexOf(c, i + 1);
    else if (c === '/' && text[i + 1] === '*') i = text.indexOf('*/', i + 2) + 1;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === sep && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
    if (i < 0) break;
  }
  parts.push(text.slice(start));
  return parts;
}

/** The index of the `}` that closes the `{` at `open`. */
function closing(css: string, open: number): number {
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    const c = css[i];
    if (c === '"' || c === "'") i = css.indexOf(c, i + 1);
    else if (c === '/' && css[i + 1] === '*') i = css.indexOf('*/', i + 2) + 1;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  throw new Error('unbalanced braces in CSS');
}

const supportsGuards = (ancestors: string[], test: RegExp) => ancestors.some((a) => a.startsWith('@supports') && test.test(a));

function checkDeclarations(body: string, prelude: string, ancestors: string[], problems: string[]) {
  const where = [...ancestors, prelude].join(' › ');
  const plain = new Set<string>(); // properties already given a value an old browser can use
  for (const raw of splitTop(body, ';')) {
    const colon = raw.indexOf(':');
    if (colon < 0) continue;
    const prop = raw.slice(0, colon).trim().toLowerCase();
    const value = raw.slice(colon + 1).trim();
    if (PROPERTIES.includes(prop) && !supportsGuards(ancestors, new RegExp(`\\b${prop}\\s*:`))) {
      problems.push(`${where}: "${prop}" is ignored by old browsers; wrap it in @supports (${prop}: …)`);
    }
    const bare = value.replace(/"[^"]*"|'[^']*'/g, '""'); // a string is only text
    const modern = VALUE_FEATURES.filter((f) => f.test.test(bare) && !supportsGuards(ancestors, f.test));
    if (modern.length === 0) {
      plain.add(prop);
      continue;
    }
    const names = modern.map((f) => f.name).join(', ');
    if (prop.startsWith('--') || /var\(/.test(bare)) {
      problems.push(`${where}: "${prop}: ${value}" uses ${names} with var() or in a custom property, so a fallback before it cannot work; put it in @supports`);
    } else if (!plain.has(prop)) {
      problems.push(`${where}: "${prop}: ${value}" uses ${names}; give "${prop}" a plain value before it, or put it in @supports`);
    }
  }
}

function walk(css: string, ancestors: string[], problems: string[]) {
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    const semi = css.indexOf(';', i);
    if (open < 0) break;
    if (semi >= 0 && semi < open) {
      i = semi + 1; // a statement such as @charset or @import
      continue;
    }
    const prelude = css.slice(i, open).replace(/\/\*[\s\S]*?\*\//g, '').trim();
    const end = closing(css, open);
    const body = css.slice(open + 1, end);
    for (const f of PRELUDE_FEATURES) if (f.test.test(prelude)) problems.push(`${[...ancestors, prelude].join(' › ')}: ${f.name} is not understood by old browsers`);
    if (/^@(media|supports|document)\b/.test(prelude) || /^@keyframes\b|^@-webkit-keyframes\b/.test(prelude)) walk(body, [...ancestors, prelude], problems);
    else checkDeclarations(body, prelude, ancestors, problems);
    i = end + 1;
  }
}

/** What in this built CSS an old WebView would get wrong; empty when it is safe. */
export function findLegacyCssProblems(css: string): string[] {
  const problems: string[] = [];
  walk(css, [], problems);
  return problems;
}

/** Fails the build when an emitted stylesheet holds something an old WebView would get wrong. */
export function legacyCssGuard(): Plugin {
  return {
    name: 'legacy-css-guard',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type !== 'asset' || !file.fileName.endsWith('.css')) continue;
        const problems = findLegacyCssProblems(String(file.source));
        if (problems.length) this.error(`${file.fileName} is not safe for old WebViews (see legacyCss.ts):\n  ${problems.join('\n  ')}`);
      }
    },
  };
}
