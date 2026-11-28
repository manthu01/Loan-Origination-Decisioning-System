# Public demo as a single container, for a Hugging Face Docker Space.
# A Space runs one container as uid 1000 and sends traffic to port 7860, so Postgres,
# Redis, the scoring service, the orchestrator and the console all run here, started
# by start.sh. Data lives in /tmp, so a restart (or the Space waking from sleep) is a
# freshly seeded demo, and an in-container timer re-runs the demo reset nightly.
#
# The Space repo holds only this file and a README. The source is cloned from GitHub at
# REF; bump REF to deploy a new commit (that also busts the build cache). To build the
# local working tree instead of GitHub, override the `src` stage:
#   docker build -f deploy/hf/Dockerfile --build-context src=. -t creditflow-hf .

FROM alpine/git:2.47.2 AS clone
ARG REPO=https://github.com/manthu01/Loan-Origination-Decisioning-System.git
ARG REF=main
RUN git init -q /src && cd /src && git remote add origin "$REPO" \
 && git fetch -q --depth 1 origin "$REF" && git checkout -q FETCH_HEAD && rm -rf .git

# The source at /, so a local --build-context src=. has the same layout as the clone.
FROM scratch AS src
COPY --from=clone /src /

FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl openssl redis-server \
      python3 python3-venv \
 && install -d /usr/share/postgresql-common/pgdg \
 && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc \
 && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" \
      > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends postgresql-16 \
 && rm -rf /var/lib/apt/lists/*

# The node image's `node` user is uid 1000, the uid Spaces run as.
RUN mkdir /app && chown node:node /app
USER node
WORKDIR /app

# Scoring service: its own venv. xgboost-cpu is the same `xgboost` module without the
# CUDA/NCCL wheels the plain package pulls in; pytest and httpx are test-only.
COPY --from=src --chown=node:node /apps/scoring-service/requirements.txt apps/scoring-service/requirements.txt
RUN python3 -m venv /app/.venv \
 && grep -v -E '^(xgboost|pytest|httpx)==' apps/scoring-service/requirements.txt > /tmp/req.txt \
 && echo "xgboost-cpu==$(grep -E '^xgboost==' apps/scoring-service/requirements.txt | cut -d= -f3)" >> /tmp/req.txt \
 && /app/.venv/bin/pip install --no-cache-dir -r /tmp/req.txt

# Node workspaces: manifests first, so installs stay cached until a package.json changes.
COPY --from=src --chown=node:node /package.json /package-lock.json ./
COPY --from=src --chown=node:node /packages/db/package.json packages/db/
COPY --from=src --chown=node:node /apps/orchestrator/package.json apps/orchestrator/
COPY --from=src --chown=node:node /apps/console/package.json apps/console/
RUN npm ci --no-audit --no-fund

COPY --from=src --chown=node:node / /app

# The console proxies /api/* to the orchestrator on loopback (next.config.js), so the
# browser sees one origin and the refresh cookie stays first-party and SameSite=strict.
# Both values are baked in at build time.
RUN npx prisma generate --schema=packages/db/prisma/schema.prisma \
 && npm run build --workspace=apps/orchestrator \
 && ORCHESTRATOR_INTERNAL_URL=http://127.0.0.1:3001 NEXT_PUBLIC_API_BASE_URL=/api \
      npm run build --workspace=apps/console

ENV NODE_ENV=production \
    DEMO_MODE=true \
    DEMO_SEED_COUNT=500 \
    PORT=3001 \
    DATABASE_URL=postgresql://creditflow@127.0.0.1:5432/creditflow?schema=public \
    REDIS_URL=redis://127.0.0.1:6379 \
    SCORING_SERVICE_URL=http://127.0.0.1:8000 \
    SCORECARD_MODEL_PATH=/app/apps/scoring-service/artifacts/scorecard-v1.2.json \
    CHALLENGER_MODEL_PATH=/app/apps/scoring-service/artifacts/xgb-v0.4.json \
    REFRESH_COOKIE_PATH=/api/auth \
    INTAKE_RATE_LIMIT_PER_MINUTE=20

EXPOSE 7860
CMD ["bash", "deploy/hf/start.sh"]
