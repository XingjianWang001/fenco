FROM node:22-bookworm-slim

RUN corepack enable
WORKDIR /app
# Dependency layer: unchanged lockfile means no re-download when only sources change
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch --frozen-lockfile
COPY . .
RUN pnpm install --frozen-lockfile --offline && pnpm build:client

ENV NODE_ENV=production PORT=8790
EXPOSE 8790
CMD ["pnpm", "--filter", "@fenco/server", "start"]
