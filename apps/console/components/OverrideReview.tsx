'use client';

import { useState } from 'react';
import { api, ApiError, OverrideProposal } from '@/lib/api';
import { can, requires } from '@/lib/roles';
import { useAuth } from './AuthProvider';

export function ProposalSummary({ proposal: p }: { proposal: Pick<OverrideProposal, 'proposedBy' | 'createdAt' | 'justification'> }) {
  return (
    <div className="rounded-md bg-slate-50 p-3 text-sm">
      <p className="text-xs text-slate-500">
        Proposed by <b className="text-slate-700">{p.proposedBy.displayName}</b> ({p.proposedBy.username}) ·{' '}
        {new Date(p.createdAt).toLocaleString()}
      </p>
      <p className="mt-1 italic text-slate-700">&ldquo;{p.justification}&rdquo;</p>
    </div>
  );
}

/** Approve (optional note) or reject (note required). Shared with the case detail page. */
export function ReviewActions({ proposalId, proposerId, onDone }: { proposalId: string; proposerId: string; onDone: () => void }) {
  const { user } = useAuth();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!can(user, 'reviewOverride')) {
    return <p className="text-xs text-slate-500">Awaiting review · {requires('reviewOverride')}</p>;
  }
  if (user?.id === proposerId) {
    return <p className="text-xs text-slate-500">You proposed this, so a different Credit Manager has to review it.</p>;
  }

  async function act(kind: 'approve' | 'reject') {
    setBusy(kind);
    setError(null);
    try {
      if (kind === 'approve') await api.approveProposal(proposalId, note.trim() || undefined);
      else await api.rejectProposal(proposalId, note.trim());
      onDone();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  const rejectable = note.trim().length >= 10;
  return (
    <div className="space-y-2">
      <div>
        <label className="label">Review note (optional to approve, required to reject, min 10 characters)</label>
        <textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <div className="flex items-center gap-2">
        <button className="btn-primary" disabled={busy !== null} onClick={() => act('approve')}>
          {busy === 'approve' ? 'Approving…' : 'Approve override'}
        </button>
        <button
          className="btn-secondary"
          disabled={busy !== null || !rejectable}
          title={rejectable ? undefined : 'Add a note explaining the rejection'}
          onClick={() => act('reject')}
        >
          {busy === 'reject' ? 'Rejecting…' : 'Reject'}
        </button>
      </div>
      {error && <p className="text-xs text-red-700">{error}</p>}
    </div>
  );
}
