# Repository guidance

## Commands
CI runs `pnpm test`, `pnpm typecheck`, `pnpm build:client` and `pnpm ui-check`; `.github/workflows/ci.yml` has the exact steps. The Claude Code Stop hook runs `pnpm typecheck` and `pnpm test` when `packages/` changed. Run one package with `pnpm --filter @fenco/<engine|shared|server|client> test`.
`node packages/engine/bench/arena.ts` takes several minutes; run it only when changing the computer player.

## Rules and design
Game rules and their decisions live in `docs/spec.md`; check it before changing what the engine allows. Visual rules live in `DESIGN.md`.

## Deploys
`deploy.cmd` publishes HEAD to the production server, so run it only when the user asks. `.deploy-private.local.json` and `.private-credits/` hold server access and filing details; never read or print them.

## Commits
Use Conventional Commits with the narrowest package scope, such as `feat(client): improve held wall controls`.
