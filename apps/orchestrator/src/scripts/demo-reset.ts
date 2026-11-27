/**
 * Nightly reset for the public demo: wipes the database back to an empty, fully migrated
 * schema, clears cached idempotency responses, re-seeds the staff accounts, and
 * re-submits fresh applications through the real pipeline, so the demo never fills up
 * with visitors' junk.
 *
 * The append-only rule on DecisionEvent means rows can't be deleted, only the schema
 * dropped -- `prisma migrate reset` does exactly that, then re-applies every migration.
 *
 * Refuses to run unless DEMO_MODE=true: this must never be pointed at a real database.
 *
 * Usage, inside the orchestrator container (the orchestrator must be running, since the
 * applications go through its HTTP pipeline):
 *   node dist/scripts/demo-reset.js [count=500]
 */
import { execFileSync } from 'child_process';
import { existsSync } from 'fs';
import { resolve } from 'path';
import { PrismaClient } from '@prisma/client';
import Redis from 'ioredis';
import { isDemoMode } from '../auth/demo';
import { seedUsers } from '../common/seed-users';

/** First path that exists: the container layout (/app/...) or the monorepo checkout. */
function locate(candidates: string[]): string {
  const found = candidates.map((p) => resolve(p)).find((p) => existsSync(p));
  if (!found) throw new Error(`none of ${candidates.join(', ')} exist`);
  return found;
}

async function clearIdempotencyKeys(redisUrl: string) {
  const redis = new Redis(redisUrl);
  try {
    let cursor = '0';
    let cleared = 0;
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', 'idempotency:*', 'COUNT', 500);
      if (keys.length) cleared += await redis.del(...keys);
      cursor = next;
    } while (cursor !== '0');
    console.log(`cleared ${cleared} idempotency keys`);
  } finally {
    await redis.quit();
  }
}

async function main() {
  if (!isDemoMode()) {
    throw new Error('refusing to reset: DEMO_MODE is not "true" -- this wipes the whole database');
  }
  const count = process.argv[2] ?? process.env.DEMO_SEED_COUNT ?? '500';
  const schema = locate(['prisma/schema.prisma', '../../packages/db/prisma/schema.prisma']);
  const seedScript = locate(['scripts/seed.js', '../../scripts/seed.js']);

  console.log('dropping and re-migrating the schema');
  execFileSync('npx', ['prisma', 'migrate', 'reset', '--force', '--skip-seed', '--skip-generate', `--schema=${schema}`], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });

  await clearIdempotencyKeys(process.env.REDIS_URL ?? 'redis://localhost:6379');

  const prisma = new PrismaClient();
  try {
    await seedUsers(prisma);
  } finally {
    await prisma.$disconnect();
  }

  // 127.0.0.1, not localhost: a loopback socket is what exempts the seed from the
  // intake rate limit (see common/intake-throttler.guard.ts)
  console.log(`seeding ${count} applications`);
  execFileSync(process.execPath, [seedScript, count], {
    stdio: 'inherit',
    env: { ...process.env, ORCHESTRATOR_URL: process.env.ORCHESTRATOR_URL ?? `http://127.0.0.1:${process.env.PORT ?? 3001}` },
  });
  console.log('demo reset complete');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
