import { PrismaClient, UserRole } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { BCRYPT_ROUNDS } from '../auth/auth.service';

export interface SeedUser {
  username: string;
  displayName: string;
  role: UserRole;
  /** set for the accounts offered on the demo role switcher */
  demoLabel?: string;
}

export const SEED_USERS: SeedUser[] = [
  { username: 'analyst1', displayName: 'Asha Rao', role: 'ANALYST', demoLabel: 'Analyst A' },
  { username: 'analyst2', displayName: 'Ben Thomas', role: 'ANALYST', demoLabel: 'Analyst B' },
  { username: 'manager1', displayName: 'Meera Iyer', role: 'CREDIT_MANAGER', demoLabel: 'Credit Manager' },
  { username: 'policy1', displayName: 'Dev Patel', role: 'POLICY_ADMIN', demoLabel: 'Policy Admin' },
  { username: 'viewer1', displayName: 'Vik Sharma', role: 'VIEWER' },
];

export function seedPassword(): string {
  const password = process.env.SEED_USER_PASSWORD;
  if (password) return password;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('SEED_USER_PASSWORD must be set in production');
  }
  return 'creditflow-dev';
}

/** Idempotent: re-running resets each seeded user's role, display name and password. */
export async function seedUsers(prisma: PrismaClient, log: (line: string) => void = console.log) {
  const passwordHash = await bcrypt.hash(seedPassword(), BCRYPT_ROUNDS);
  for (const { demoLabel: _label, ...u } of SEED_USERS) {
    await prisma.user.upsert({
      where: { username: u.username },
      create: { ...u, passwordHash },
      update: { displayName: u.displayName, role: u.role, passwordHash },
    });
    log(`seeded ${u.username} (${u.role})`);
  }
}
