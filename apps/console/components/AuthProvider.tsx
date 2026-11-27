'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { DemoInfo, demoLogin, fetchDemoInfo, login, logout, refreshSession, SessionUser, subscribe } from '@/lib/session';

type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

interface AuthContextValue {
  status: AuthStatus;
  user: SessionUser | null;
  demo: DemoInfo;
  login: typeof login;
  demoLogin: typeof demoLogin;
  logout: typeof logout;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUser] = useState<SessionUser | null>(null);
  const [demo, setDemo] = useState<DemoInfo>({ enabled: false, users: [] });

  useEffect(() => {
    const unsubscribe = subscribe((u) => {
      setUser(u);
      setStatus(u ? 'authenticated' : 'anonymous');
    });
    // restore the session from the refresh cookie on first load
    refreshSession().then((ok) => {
      if (!ok) setStatus('anonymous');
    });
    fetchDemoInfo().then(setDemo);
    return unsubscribe;
  }, []);

  return <AuthContext.Provider value={{ status, user, demo, login, demoLogin, logout }}>{children}</AuthContext.Provider>;
}

/** Client-side route gate: everything except /login needs a session. The API enforces
 * auth on its own; this only avoids rendering pages that would just 401. */
export function AuthGate({ children }: { children: React.ReactNode }) {
  const { status } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const isLoginPage = pathname === '/login';

  useEffect(() => {
    if (status === 'anonymous' && !isLoginPage) {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    }
  }, [status, isLoginPage, pathname, router]);

  if (isLoginPage) return <>{children}</>;
  if (status !== 'authenticated') return <div className="py-12 text-center text-sm text-slate-400">Loading…</div>;
  return <>{children}</>;
}
