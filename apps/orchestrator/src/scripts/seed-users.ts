/**
 * Upserts the staff accounts the console and the demo run on. Idempotent: re-running
 * resets each seeded user's role, display name and password to what's listed here.
 *
 * Usage (from apps/orchestrator, after `nest build`):
 *   SEED_USER_PASSWORD=... node dist/scripts/seed-users.js
 * In production SEED_USER_PASSWORD is required; locally it falls back to a dev default.
 */
import { PrismaClient, UserRole } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { BCRYPT_ROUNDS } from '../auth/auth.service';

export const SEED_USERS: { username: string; displayName: string; role: UserRole }[] = [
  { username: 'analyst1', displayName: 'Analyst A', role: 'ANALYST' },
  { username: 'analyst2', displayName: 'Analyst B', role: 'ANALYST' },
  { username: 'manager1', displayName: 'Credit Manager', role: 'CREDIT_MANAGER' },
  { username: 'policy1', displayName: 'Policy Admin', role: 'POLICY_ADMIN' },
  { username: 'viewer1', displayName: 'Viewer', role: 'VIEWER' },
];

function seedPassword(): string {
  const password = process.env.SEED_USER_PASSWORD;
  if (password) return password;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('SEED_USER_PASSWORD must be set in production');
  }
  return 'creditflow-dev';
}

async function main() {
  const prisma = new PrismaClient();
  try {
    const passwordHash = await bcrypt.hash(seedPassword(), BCRYPT_ROUNDS);
    for (const u of SEED_USERS) {
      await prisma.user.upsert({
        where: { username: u.username },
        create: { ...u, passwordHash },
        update: { displayName: u.displayName, role: u.role, passwordHash },
      });
      console.log(`seeded ${u.username} (${u.role})`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
