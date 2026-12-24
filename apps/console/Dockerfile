# Built from the repo root:  docker build -f apps/console/Dockerfile .
FROM node:22-slim AS build
WORKDIR /repo
# Every workspace manifest, or `npm ci` rejects the lockfile.
COPY package.json package-lock.json ./
COPY packages/db/package.json packages/db/
COPY apps/orchestrator/package.json apps/orchestrator/
COPY apps/console/package.json apps/console/
RUN npm ci --no-audit --no-fund --workspace=apps/console

COPY apps/console apps/console
# Both are baked in at build time (see next.config.js).
ARG NEXT_PUBLIC_API_BASE_URL
ARG ORCHESTRATOR_INTERNAL_URL
ENV NEXT_PUBLIC_API_BASE_URL=$NEXT_PUBLIC_API_BASE_URL \
    ORCHESTRATOR_INTERNAL_URL=$ORCHESTRATOR_INTERNAL_URL \
    NEXT_TELEMETRY_DISABLED=1
RUN npm run build --workspace=apps/console

FROM node:22-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=node:node /repo /repo
WORKDIR /repo/apps/console
USER node

EXPOSE 3000
CMD ["npx", "next", "start"]
