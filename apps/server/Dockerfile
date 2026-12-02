FROM node:24-alpine AS base
ENV COREPACK_HOME=/usr/local/share/corepack
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && corepack prepare pnpm@12.21.0 --activate && pnpm --version >/dev/null && chmod -R a+rX /usr/local/share/corepack
WORKDIR /app

FROM base AS builder
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
COPY packages/config/package.json packages/config/
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY packages/providers/package.json packages/providers/
COPY packages/mcp/package.json packages/mcp/
COPY packages/agents/package.json packages/agents/
COPY packages/memory/package.json packages/memory/
COPY packages/workflows/package.json packages/workflows/
COPY apps/bridge-daemon/package.json apps/bridge-daemon/
COPY apps/server/package.json apps/server/
RUN pnpm install --frozen-lockfile --filter @messiah/server...
COPY . .
RUN pnpm --filter @messiah/db exec prisma generate && pnpm --filter @messiah/server... build

FROM base AS runner
RUN addgroup -S messiah && adduser -S messiah -G messiah
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder --chown=messiah:messiah /app .
USER messiah
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD sh -c 'wget -qO- "http://127.0.0.1:${PORT:-3001}/health/live" || exit 1'
CMD ["sh", "-c", "set -e; if [ \"${AUTO_MIGRATE_ON_BOOT:-false}\" = \"true\" ]; then ./packages/db/node_modules/.bin/prisma migrate deploy --schema=packages/db/prisma/schema.prisma; fi; exec node apps/server/dist/server.js"]
