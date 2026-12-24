#!/usr/bin/env bash
# Starts the whole demo stack inside one container (see Dockerfile), in dependency order:
# Postgres -> migrations -> Redis -> scoring service -> orchestrator -> seed -> console.
# If any long-running process exits, the container exits so the Space restarts it.
set -euo pipefail

PGBIN=/usr/lib/postgresql/16/bin
export PGDATA=/tmp/pgdata
log() { printf '[start] %s\n' "$*" >&2; }

# Secrets: the Space's secrets when set, otherwise generated per boot. The database is
# wiped on every restart anyway, so per-boot secrets lose nothing (sessions end either way).
gen() { openssl rand -base64 32 | tr -d '\n'; }
export JWT_ACCESS_SECRET="${JWT_ACCESS_SECRET:-$(gen)}"
export SEED_USER_PASSWORD="${SEED_USER_PASSWORD:-$(gen)}"
# The console's /api rewrite reaches the orchestrator over loopback, so the loopback
# exemption from the intake rate limit would cover every visitor here. Turn it off; the
# seed and the nightly reset use the per-boot bypass token instead.
export INTAKE_RATE_LIMIT_EXEMPT_LOOPBACK=false
export INTAKE_RATE_LIMIT_BYPASS_TOKEN="$(gen)"

# Spaces set SPACE_HOST (e.g. <user>-<space>.hf.space). The console calls the API on its
# own origin through the /api rewrite, so this only matters for stray cross-origin calls.
export CONSOLE_ORIGIN="${CONSOLE_ORIGIN:-https://${SPACE_HOST:-localhost:7860}}"
# Hops in front of the orchestrator whose X-Forwarded-For entries are trusted. The console
# rewrite passes the Space proxy's header through unchanged, so 1 = the entry the Space
# proxy wrote: the real visitor. Too low only makes visitors share a rate-limit bucket;
# too high would let clients spoof theirs, so never raise it without checking.
export TRUST_PROXY="${TRUST_PROXY:-1}"

log "postgres"
if [ ! -s "$PGDATA/PG_VERSION" ]; then
  "$PGBIN/initdb" -D "$PGDATA" -U creditflow -A trust >/dev/null
fi
# loopback only, so trust auth never leaves the container
"$PGBIN/pg_ctl" -D "$PGDATA" -l /tmp/postgres.log -w \
  -o "-c listen_addresses=127.0.0.1 -c unix_socket_directories=/tmp" start
"$PGBIN/createdb" -h 127.0.0.1 -U creditflow creditflow 2>/dev/null || true
npx prisma migrate deploy --schema=packages/db/prisma/schema.prisma

log "redis"
redis-server --bind 127.0.0.1 --port 6379 --save '' --appendonly no --dir /tmp &

log "scoring service"
(cd apps/scoring-service && exec /app/.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000) &

log "orchestrator"
(cd apps/orchestrator && exec node dist/main.js) &
until curl -fsS http://127.0.0.1:3001/health >/dev/null 2>&1; do sleep 1; done

log "seeding demo users and ${DEMO_SEED_COUNT} applications"
(cd apps/orchestrator && node dist/scripts/seed-users.js)
ORCHESTRATOR_URL=http://127.0.0.1:3001 node scripts/seed.js "$DEMO_SEED_COUNT"

# Nightly reset at 03:00 IST (21:30 UTC), as the demo banner promises. A failed reset is
# logged and retried the next night; it never takes the demo down.
(
  while true; do
    now=$(date -u +%s)
    next=$(date -u -d "today 21:30" +%s)
    [ "$next" -le "$now" ] && next=$((next + 86400))
    # Re-check the clock after each sleep: if it was stepped back meanwhile, waking early
    # would reset now and then again at the real time.
    while [ "$now" -lt "$next" ]; do
      sleep $((next - now))
      now=$(date -u +%s)
    done
    log "nightly demo reset"
    (cd apps/orchestrator && node dist/scripts/demo-reset.js) || log "demo reset failed"
  done
) &

log "console on :7860"
(cd apps/console && exec npx next start -H 0.0.0.0 -p 7860) &

# The reset timer above is a long-running background job too; it loops forever, so the
# first job to exit is always a real service.
wait -n
log "a process exited; stopping the container"
exit 1
