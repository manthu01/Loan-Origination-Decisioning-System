import type { Role, SessionUser } from './session';

export const ROLE_LABELS: Record<Role, string> = {
  ANALYST: 'Analyst',
  CREDIT_MANAGER: 'Credit Manager',
  POLICY_ADMIN: 'Policy Admin',
  VIEWER: 'Viewer',
};

// Mirrors the @Roles(...) on each orchestrator route. This only decides what the UI
// shows; the API enforces the same rules regardless.
const PERMISSIONS = {
  viewQueue: ['ANALYST', 'CREDIT_MANAGER', 'POLICY_ADMIN'],
  replay: ['ANALYST', 'CREDIT_MANAGER', 'POLICY_ADMIN'],
  proposeOverride: ['ANALYST'],
  reviewOverride: ['CREDIT_MANAGER'],
  draftPolicy: ['POLICY_ADMIN'],
  simulatePolicy: ['POLICY_ADMIN', 'CREDIT_MANAGER'],
  reviewPolicy: ['CREDIT_MANAGER'],
} satisfies Record<string, Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(user: SessionUser | null, permission: Permission): boolean {
  return !!user && (PERMISSIONS[permission] as Role[]).includes(user.role);
}

/** "Requires Credit Manager" -- the short reason shown next to a disabled action. */
export function requires(permission: Permission): string {
  return `Requires ${(PERMISSIONS[permission] as Role[]).map((r) => ROLE_LABELS[r]).join(' or ')}`;
}

export function homePath(user: SessionUser): string {
  return can(user, 'viewQueue') ? '/' : '/dashboard';
}
