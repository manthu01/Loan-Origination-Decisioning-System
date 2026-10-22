export const ACCESS_TOKEN_TTL = '15m';
export const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const REFRESH_COOKIE_NAME = 'cf_refresh';
// Configurable because the browser-facing path differs from the orchestrator's own once
// the console proxies /api/* to it (the cookie must be scoped to /api/auth there).
export const REFRESH_COOKIE_PATH = process.env.REFRESH_COOKIE_PATH ?? '/auth';

/** Refuses to boot in production without a real secret; a fixed dev fallback otherwise,
 * so local `nest start` works with no setup. */
export function jwtAccessSecret(): string {
  const secret = process.env.JWT_ACCESS_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_ACCESS_SECRET must be set in production');
  }
  return 'dev-only-change-me';
}
