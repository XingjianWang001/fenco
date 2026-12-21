import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { TOY_TITLE } from './src/toyTitle.ts';
import { legacyCssGuard } from './legacyCss.ts';

// Toy Edition: `pnpm build:toy` makes the static package for Bilibili Toy. It differs from the Web Edition only here and in src/edition.ts.
function toyEdition(env: Record<string, string>): Plugin {
  if (!env.VITE_SERVER_URL) throw new Error('Set VITE_SERVER_URL (e.g. https://fenco.davidxjwang.com, no trailing slash) to build the Toy Edition');
  return {
    name: 'toy-edition',
    transformIndexHtml: (html) => ({
      html: html.replace(/<title>.*<\/title>/, `<title>${TOY_TITLE}</title>`),
      tags: [{ tag: 'script', attrs: { src: 'https://s1.hdslb.com/bfs/seed/toy/app/sdk/toy-sdk.js' }, injectTo: 'head' }],
    }),
  };
}

export default defineConfig(({ mode }) => ({
  base: mode === 'toy' ? './' : '/', // Toy pages live under /toy/<slug>/
  plugins: [react(), legacyCssGuard(), ...(mode === 'toy' ? [toyEdition(loadEnv(mode, process.cwd()))] : [])],
  // Lightning CSS gives oklch() and the like plain fallbacks for the default targets (Chrome 87, Safari 14), which app WebViews such as
  // Bilibili's on Android need; legacyCssGuard stops the build on what it cannot lower.
  css: { transformer: 'lightningcss' },
  build: { cssMinify: 'lightningcss' },
  server: {
    port: 5174,
    proxy: { '/socket.io': { target: 'http://localhost:8790', ws: true } },
  },
}));
