'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, ApiError, PendingProposal } from '@/lib/api';
import { can, requires } from '@/lib/roles';
import { useAuth } from '@/components/AuthProvider';
import { OutcomeBadge } from '@/components/OutcomeBadge';
import { ProposalSummary, ReviewActions } from '@/components/OverrideReview';
import { RoleNotice } from '@/components/RoleNotice';

export default function ApprovalsPage() {
  const { user } = useAuth();
  if (!can(user, 'reviewOverride')) return <RoleNotice reason={requires('reviewOverride')} />;
  return <PendingApprovals />;
}

function PendingApprovals() {
  const [rows, setRows] = useState<PendingProposal[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  function load() {
    api
      .pendingProposals()
      .then(setRows)
      .catch((e) => setError(e instanceof ApiError ? e.message : String(e)));
  }
  useEffect(load, []);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold">Pending approvals</h1>
        <p className="text-sm text-slate-500">
          Override proposals from analysts on REFER cases. You can&apos;t review a proposal you made yourself.
        </p>
      </div>

      {error && <div className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {!rows && !error && <div className="text-slate-400">Loading…</div>}
      {rows?.length === 0 && <div className="card text-center text-sm text-slate-400">Nothing waiting for review.</div>}

      {rows?.map((p) => (
        <ProposalCard key={p.id} proposal={p} onDone={load} />
      ))}
    </div>
  );
}

function ProposalCard({ proposal: p, onDone }: { proposal: PendingProposal; onDone: () => void }) {
  return (
    <div className="card space-y-3">
      <div className="flex items-start justify-between gap-4">
        <div>
          <Link href={`/applications/${p.decision.applicationId}`} className="font-medium hover:underline">
            {p.decision.application.applicant.fullName}
          </Link>
          <p className="text-xs text-slate-500">
            {p.decision.application.product} · requested {Number(p.decision.application.requestedAmount).toLocaleString('en-IN')} · score{' '}
            {p.decision.score} ({p.decision.riskGrade}) · {p.decision.reasonCodes.join(', ') || 'no reason codes'}
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <OutcomeBadge outcome="REFER" />→<OutcomeBadge outcome={p.proposedOutcome} />
        </div>
      </div>
      <ProposalSummary proposal={p} />
      <ReviewActions proposalId={p.id} proposerId={p.proposedById} onDone={onDone} />
    </div>
  );
}
