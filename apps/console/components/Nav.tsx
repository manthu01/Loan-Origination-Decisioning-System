'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, PROPOSALS_CHANGED } from '@/lib/api';
import { can, Permission, ROLE_LABELS } from '@/lib/roles';
import { useAuth } from './AuthProvider';

const LINKS: { href: string; label: string; permission?: Permission }[] = [
  { href: '/', label: 'Queue', permission: 'viewQueue' },
  { href: '/approvals', label: 'Approvals', permission: 'reviewOverride' },
  { href: '/policy', label: 'Policy' },
  { href: '/dashboard', label: 'Dashboard' },
];

export function Nav() {
  const pathname = usePathname();
  const router = useRouter();
  const { status, user, demo, logout } = useAuth();
  const [pendingCount, setPendingCount] = useState<number | null>(null);
  const isManager = can(user, 'reviewOverride');

  // re-count on every navigation (picks up proposals made by others) and whenever this tab
  // proposes, approves or rejects one
  useEffect(() => {
    if (!isManager) return;
    const recount = () =>
      api
        .pendingProposals()
        .then((rows) => setPendingCount(rows.length))
        .catch(() => setPendingCount(null));
    recount();
    window.addEventListener(PROPOSALS_CHANGED, recount);
    return () => window.removeEventListener(PROPOSALS_CHANGED, recount);
  }, [isManager, pathname]);

  if (pathname === '/login' || status !== 'authenticated' || !user) return null;

  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-6xl items-center gap-6 px-4 py-3">
        <span className="text-sm font-bold tracking-tight">CreditFlow · credit-ops</span>
        <nav className="flex gap-1">
          {LINKS.filter((l) => !l.permission || can(user, l.permission)).map((l) => {
            const active = l.href === '/' ? pathname === '/' || pathname.startsWith('/applications') : pathname.startsWith(l.href);
            return (
              <Link
                key={l.href}
                href={l.href}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium ${
                  active ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {l.label}
                {l.href === '/approvals' && !!pendingCount && (
                  <span
                    aria-label={`${pendingCount} pending`}
                    className={`rounded-full px-1.5 text-[10px] font-bold ${active ? 'bg-white text-slate-900' : 'bg-amber-500 text-white'}`}
                  >
                    {pendingCount}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-3 text-sm">
          <span className="text-slate-700">
            {user.displayName}
            <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-600">{ROLE_LABELS[user.role]}</span>
          </span>
          {demo.enabled && (
            // back to the switcher, then straight back to this page as the new role --
            // the propose-as-analyst / approve-as-manager hand-off in one click each
            <button
              className="text-xs font-medium text-slate-700 hover:underline"
              onClick={async () => {
                await logout();
                router.replace(`/login?next=${encodeURIComponent(pathname)}`);
              }}
            >
              Switch role
            </button>
          )}
          <button
            className="text-xs text-slate-500 hover:underline"
            onClick={async () => {
              await logout();
              router.replace('/login');
            }}
          >
            Sign out
          </button>
        </div>
      </div>
    </header>
  );
}
