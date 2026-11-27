import { SEED_USERS } from '../common/seed-users';

/** Public demo mode: one-click role switching, the "resets nightly" banner, and the
 * demo-reset script are all gated on this single orchestrator flag. */
export function isDemoMode(): boolean {
  return process.env.DEMO_MODE === 'true';
}

export const DEMO_USERS = SEED_USERS.filter((u) => u.demoLabel).map((u) => ({
  username: u.username,
  displayName: u.displayName,
  role: u.role,
  label: u.demoLabel!,
}));
