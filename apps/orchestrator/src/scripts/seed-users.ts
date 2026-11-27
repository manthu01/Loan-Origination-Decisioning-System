/**
 * Upserts the staff accounts the console and the demo run on (see common/seed-users.ts).
 *
 * Usage (from apps/orchestrator, after `nest build`):
 *   SEED_USER_PASSWORD=... node dist/scripts/seed-users.js
 * In production SEED_USER_PASSWORD is required; locally it falls back to a dev default.
 */
import { PrismaClient } from '@prisma/client';
import { seedUsers } from '../common/seed-users';

async function main() {
  const prisma = new PrismaClient();
  try {
    await seedUsers(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
