# Repository guidance

## Commands
CI runs `pnpm test`, `pnpm typecheck`, `pnpm build:client` and `pnpm ui-check`; `.github/workflows/ci.yml` has the exact steps. The Claude Code Stop hook runs `pnpm typecheck` and `pnpm test` when `packages/` has uncommitted changes, so leave that run to it. It skips committed work: before a commit, run both once yourself. Run one package with `pnpm --filter @fenco/<engine|shared|server|client> test`.
`node packages/engine/bench/arena.ts` takes several minutes; run it only when changing the computer player.

## Rules and design
Game rules and their decisions live in `docs/spec.md`; check it before changing what the engine allows. Visual rules live in `DESIGN.md`.

## Old browsers
The Toy Edition runs in Android app WebViews as old as Chromium 87, where an unusable colour paints the board black. The client build fails on CSS without a fallback (`packages/client/legacyCss.ts`), and `pnpm typecheck` checks browser code against `packages/client/tsconfig.browser.json` (no ES2022 built-ins but `Intl.Segmenter`). CI also runs `ui-check` in Chromium 87; to do that locally, unzip `https://storage.googleapis.com/chromium-browser-snapshots/Mac/812851/chrome-mac.zip` and pass `CHROME=<dir>/chrome-mac/Chromium.app/Contents/MacOS/Chromium`.

## Deploys
`deploy.cmd` (`deploy.sh` on macOS and Linux) publishes HEAD to the production server, so run it only when the user asks. `.deploy-private.local.json` and `.private-credits/` hold server access and filing details; never read or print them.

## Commits
Use Conventional Commits with the narrowest package scope, such as `feat(client): improve held wall controls`.
