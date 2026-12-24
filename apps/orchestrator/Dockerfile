# Built from the repo root:  docker build -f apps/orchestrator/Dockerfile .
FROM node:22-slim AS base
# Prisma picks its engine by the installed OpenSSL, so it must be there at build and run time.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /repo

FROM base AS build
# Every workspace manifest, or `npm ci` rejects the lockfile.
COPY package.json package-lock.json ./
COPY packages/db/package.json packages/db/
COPY apps/orchestrator/package.json apps/orchestrator/
COPY apps/console/package.json apps/console/
RUN npm ci --no-audit --no-fund --workspace=apps/orchestrator --workspace=packages/db --include-workspace-root

COPY packages/db packages/db
COPY apps/orchestrator apps/orchestrator
# the demo reset runs in this image too: scripts/nightly-reset.sh -> demo-reset.js -> seed.js
COPY scripts scripts
RUN npx prisma generate --schema=packages/db/prisma/schema.prisma \
 && npm run build --workspace=apps/orchestrator

FROM base
COPY --from=build /repo /repo
WORKDIR /repo/apps/orchestrator
USER node

EXPOSE 3001
# apply pending migrations, then start -- the append-only DecisionEvent rule and every
# other schema change ships as a migration, never as `prisma db push` against prod
CMD ["sh", "-c", "npx prisma migrate deploy --schema=../../packages/db/prisma/schema.prisma && exec node dist/main.js"]
