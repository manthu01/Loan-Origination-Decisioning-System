'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/components/AuthProvider';
import { homePath } from '@/lib/roles';
import type { SessionUser } from '@/lib/session';

/** Only same-origin paths, never a full URL -- `next` comes from the address bar. */
function safeNext(user: SessionUser): string {
  const next = new URLSearchParams(window.location.search).get('next');
  return next && next.startsWith('/') && !next.startsWith('//') && next !== '/login' ? next : homePath(user);
}

export default function LoginPage() {
  const router = useRouter();
  const { status, user, login } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // already signed in (e.g. session restored from the refresh cookie)
  useEffect(() => {
    if (status === 'authenticated' && user) router.replace(safeNext(user));
  }, [status, user, router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await login(username, password);
      // the effect above redirects once the session is set
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto mt-16 max-w-sm">
      <h1 className="mb-1 text-lg font-semibold">CreditFlow · credit-ops</h1>
      <p className="mb-6 text-sm text-slate-500">Sign in with your staff account.</p>
      <form className="card space-y-3" onSubmit={submit}>
        <div>
          <label className="label" htmlFor="username">
            Username
          </label>
          <input id="username" className="input" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus />
        </div>
        <div>
          <label className="label" htmlFor="password">
            Password
          </label>
          <input
            id="password"
            className="input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        {error && <p className="text-xs text-red-700">{error}</p>}
        <button className="btn-primary w-full" type="submit" disabled={submitting || !username || !password}>
          {submitting ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  );
}
