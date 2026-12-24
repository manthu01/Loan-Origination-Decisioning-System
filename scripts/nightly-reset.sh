#!/usr/bin/env bash
# Resets the public demo every night at 03:00 IST (21:30 UTC), as its banner promises.
# Runs until stopped, from the orchestrator's directory (it needs dist/ and its env).
#   nightly-reset.sh              reset nightly
#   nightly-reset.sh --seed-now   also seed at once if there are no applications yet
set -uo pipefail
log() { printf '[nightly-reset] %s\n' "$*" >&2; }

reset() { node dist/scripts/demo-reset.js; }

is_empty() {
  node -e '
    const { PrismaClient } = require("@prisma/client");
    const db = new PrismaClient();
    db.application.count().then((n) => process.exit(n === 0 ? 0 : 1), () => process.exit(2));'
}

if [ "${1:-}" = "--seed-now" ] && is_empty; then
  log "no applications yet: seeding"
  # Exit so the restart policy retries: an empty demo until 03:00 is no use.
  reset || { log "first seed failed"; exit 1; }
fi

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
  # A failed reset is retried the next night; it never takes the demo down.
  reset || log "demo reset failed"
done
