// Client-side session: the access token lives only in memory (never localStorage), and
// the refresh token only in the orchestrator's httpOnly cookie. A page load restores the
// session by calling /auth/refresh; any 401 triggers one refresh-and-retry.

export const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001';

export type Role = 'ANALYST' | 'CREDIT_MANAGER' | 'POLICY_ADMIN' | 'VIEWER';

export interface SessionUser {
  id: string;
  username: string;
  displayName: string;
  role: Role;
}

interface AuthResponse {
  accessToken: string;
  user: SessionUser;
}

let accessToken: string | null = null;
let currentUser: SessionUser | null = null;
let inFlightRefresh: Promise<boolean> | null = null;
const listeners = new Set<(user: SessionUser | null) => void>();

export function getAccessToken() {
  return accessToken;
}

export function subscribe(listener: (user: SessionUser | null) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function setSession(session: AuthResponse | null) {
  accessToken = session?.accessToken ?? null;
  currentUser = session?.user ?? null;
  listeners.forEach((l) => l(currentUser));
}

async function postAuth(path: string, body?: unknown): Promise<Response> {
  return fetch(`${API_BASE_URL}${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
}

export async function login(username: string, password: string): Promise<SessionUser> {
  const res = await postAuth('/auth/login', { username, password });
  if (!res.ok) {
    const message = res.status === 429 ? 'Too many sign-in attempts. Try again in a few minutes.' : 'Incorrect username or password.';
    throw new Error(message);
  }
  const session = (await res.json()) as AuthResponse;
  setSession(session);
  return session.user;
}

export interface DemoInfo {
  enabled: boolean;
  users: Array<SessionUser & { label: string }>;
}

/** Whether the orchestrator runs with DEMO_MODE=true, and which accounts the role
 * switcher offers. Discovered at runtime, so demo mode needs no console rebuild. */
export async function fetchDemoInfo(): Promise<DemoInfo> {
  try {
    const res = await fetch(`${API_BASE_URL}/auth/demo`, { cache: 'no-store' });
    return res.ok ? ((await res.json()) as DemoInfo) : { enabled: false, users: [] };
  } catch {
    return { enabled: false, users: [] };
  }
}

/** One-click sign-in as a seeded demo account (demo mode only; no password involved). */
export async function demoLogin(username: string): Promise<SessionUser> {
  const res = await postAuth('/auth/demo-login', { username });
  if (!res.ok) throw new Error(res.status === 429 ? 'Too many sign-ins. Try again in a few minutes.' : 'Demo sign-in is unavailable right now.');
  const session = (await res.json()) as AuthResponse;
  setSession(session);
  return session.user;
}

export async function logout() {
  try {
    await postAuth('/auth/logout');
  } finally {
    setSession(null);
  }
}

async function doRefresh(): Promise<boolean> {
  const res = await postAuth('/auth/refresh');
  if (!res.ok) {
    setSession(null);
    return false;
  }
  setSession((await res.json()) as AuthResponse);
  return true;
}

/**
 * Refresh tokens are single-use, so two refreshes with the same cookie must never race:
 * the loser's token looks replayed. One in-flight promise dedupes calls inside this tab
 * (e.g. React Strict Mode mounting twice); a Web Lock serializes across tabs, so a second
 * tab waits and then refreshes with the cookie the first one just received.
 */
export function refreshSession(): Promise<boolean> {
  if (!inFlightRefresh) {
    const run = (): Promise<boolean> => doRefresh().catch(() => false);
    // lib.dom types request() as Promise<Promise<T>> for an async callback; at runtime it
    // resolves to the callback's own resolved value
    const locked =
      typeof navigator !== 'undefined' && navigator.locks
        ? (navigator.locks.request('creditflow-refresh', run) as unknown as Promise<boolean>)
        : run();
    inFlightRefresh = locked.finally(() => {
      inFlightRefresh = null;
    });
  }
  return inFlightRefresh as Promise<boolean>;
}
