'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { api, ApiError, ApplicationDetail, ReplayResult } from '@/lib/api';
import { can, requires } from '@/lib/roles';
import { useAuth } from '@/components/AuthProvider';
import { OutcomeBadge } from '@/components/OutcomeBadge';
import { ProposalSummary, ReviewActions } from '@/components/OverrideReview';
import { RoleNotice } from '@/components/RoleNotice';

const STAGE_LABELS: Record<string, string> = {
  DEDUPE: 'Dedupe',
  KYC: 'KYC',
  BUREAU: 'Bureau pull',
  SCORE: 'Scoring',
  RULES: 'Policy rules',
  LIMIT: 'Limit assignment',
  PRICE: 'Pricing',
  PERSIST: 'Persist decision',
  OVERRIDE_PROPOSED: 'Override proposed',
  OVERRIDE: 'Override approved',
  OVERRIDE_REJECTED: 'Override rejected',
};

type Decision = ApplicationDetail['decisions'][number];

export default function CaseDetailPage() {
  const { user } = useAuth();
  if (!can(user, 'viewQueue')) return <RoleNotice reason={requires('viewQueue')} />;
  return <CaseDetail />;
}

function CaseDetail() {
  const params = useParams<{ id: string }>();
  const [data, setData] = useState<ApplicationDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [replayResult, setReplayResult] = useState<ReplayResult | { error: string } | null>(null);
  const [replaying, setReplaying] = useState(false);

  function load() {
    setError(null);
    api
      .application(params.id)
      .then(setData)
      .catch((e) => setError(e instanceof ApiError ? e.message : String(e)));
  }

  useEffect(load, [params.id]);

  if (error) return <div className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</div>;
  if (!data) return <div className="text-slate-400">Loading…</div>;

  const decision = data.decisions[0];
  const applicant = data.payload?.applicant ?? {};

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-lg font-semibold">{String(applicant.fullName ?? 'Applicant')}</h1>
          <p className="font-mono text-xs text-slate-400">{data.id}</p>
        </div>
        {decision && <OutcomeBadge outcome={decision.outcome} />}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="card">
          <h2 className="mb-2 text-xs font-semibold uppercase text-slate-500">Application</h2>
          <dl className="space-y-1 text-sm">
            <Row k="Product" v={data.product} />
            <Row k="Requested" v={Number(data.requestedAmount).toLocaleString('en-IN')} />
            <Row k="Tenure" v={`${data.tenureMonths} mo`} />
            <Row k="Income" v={Number(data.income).toLocaleString('en-IN')} />
            <Row k="Obligations" v={Number(data.obligations).toLocaleString('en-IN')} />
            <Row k="Status" v={data.status} />
          </dl>
        </div>

        {decision && (
          <div className="card">
            <h2 className="mb-2 text-xs font-semibold uppercase text-slate-500">Decision</h2>
            <dl className="space-y-1 text-sm">
              <Row k="Score" v={decision.score} />
              <Row k="PD" v={`${(Number(decision.probabilityOfDefault) * 100).toFixed(2)}%`} />
              <Row k="Grade" v={decision.riskGrade} />
              <Row k="Approved amount" v={decision.approvedAmount ? Number(decision.approvedAmount).toLocaleString('en-IN') : '—'} />
              <Row k="Interest rate" v={decision.interestRate ? `${(Number(decision.interestRate) * 100).toFixed(2)}%` : '—'} />
              <Row k="Reason codes" v={decision.reasonCodes.join(', ') || '—'} />
              <Row k="Latency" v={`${decision.latencyMs} ms`} />
              {decision.challengerScore !== null && <Row k="Challenger score" v={decision.challengerScore} />}
            </dl>
          </div>
        )}

        <div className="card">
          <h2 className="mb-2 text-xs font-semibold uppercase text-slate-500">Determinism check</h2>
          <p className="mb-2 text-xs text-slate-500">
            Re-runs SCORE/RULES/LIMIT/PRICE against the exact policy and model version recorded on this decision.
          </p>
          <button
            className="btn-secondary"
            disabled={!decision || replaying}
            onClick={async () => {
              if (!decision) return;
              setReplaying(true);
              try {
                setReplayResult(await api.replay(decision.id));
              } catch (e) {
                setReplayResult({ error: e instanceof ApiError ? e.message : String(e) });
              } finally {
                setReplaying(false);
              }
            }}
          >
            {replaying ? 'Replaying…' : 'Replay decision'}
          </button>
          {replayResult && 'error' in replayResult && (
            <div className="mt-2 rounded-md bg-red-50 p-2 text-xs text-red-800">{replayResult.error}</div>
          )}
          {replayResult && !('error' in replayResult) && (
            <div className={`mt-2 rounded-md p-2 text-xs ${replayResult.matches ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-800'}`}>
              {replayResult.matches ? (
                <>
                  Matches stored decision exactly.
                  {replayResult.override && (
                    <p className="mt-1 text-slate-600">
                      Compared against the pipeline&apos;s own {replayResult.override.pipelineOutcome}; the stored{' '}
                      {replayResult.override.overriddenOutcome} is an approved manual override.
                    </p>
                  )}
                </>
              ) : (
                <div>
                  <p className="font-semibold">Diverged:</p>
                  <ul className="list-disc pl-4">
                    {replayResult.differences.map((d) => (
                      <li key={d.field}>
                        {d.field}: {JSON.stringify(d.original)} → {JSON.stringify(d.replayed)}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {decision && <OverridePanel decision={decision} onDone={load} />}

      <div>
        <h2 className="mb-2 text-sm font-semibold">Pipeline trace</h2>
        <div className="space-y-2">
          {data.events.map((event) => (
            <details key={event.id} className="card">
              <summary className="cursor-pointer text-sm font-medium">
                {STAGE_LABELS[event.stage] ?? event.stage}
                <span className="ml-2 text-xs font-normal text-slate-400">{event.durationMs} ms</span>
              </summary>
              <div className="mt-3 grid gap-3 text-xs sm:grid-cols-2">
                <div>
                  <p className="mb-1 font-semibold text-slate-500">Input</p>
                  <pre className="overflow-x-auto rounded bg-slate-50 p-2">{JSON.stringify(event.input, null, 2)}</pre>
                </div>
                <div>
                  <p className="mb-1 font-semibold text-slate-500">Output</p>
                  <pre className="overflow-x-auto rounded bg-slate-50 p-2">{JSON.stringify(event.output, null, 2)}</pre>
                </div>
              </div>
              <p className="mt-2 truncate font-mono text-[10px] text-slate-400">hash {event.hash}</p>
            </details>
          ))}
        </div>
      </div>
    </div>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-2">
      <dt className="text-slate-500">{k}</dt>
      <dd className="font-medium">{v}</dd>
    </div>
  );
}

function OverridePanel({ decision, onDone }: { decision: Decision; onDone: () => void }) {
  const pending = decision.overrideProposals.find((p) => p.status === 'PENDING');
  const approved = decision.overrideProposals.find((p) => p.status === 'APPROVED');
  const rejected = decision.overrideProposals.filter((p) => p.status === 'REJECTED');

  return (
    <>
      {approved && (
        <div className="card border-amber-200 bg-amber-50">
          <h2 className="mb-1 text-xs font-semibold uppercase text-amber-700">Manually overridden to {approved.proposedOutcome}</h2>
          <p className="text-sm">
            Proposed by <b>{approved.proposedBy.displayName}</b>, approved by <b>{approved.reviewedBy?.displayName}</b>
            {approved.reviewedAt && <span className="text-slate-500"> · {new Date(approved.reviewedAt).toLocaleString()}</span>}
          </p>
          <p className="mt-1 text-sm italic text-slate-600">&ldquo;{approved.justification}&rdquo;</p>
          {approved.reviewNote && <p className="mt-1 text-xs text-slate-600">Reviewer note: {approved.reviewNote}</p>}
        </div>
      )}

      {decision.outcome === 'REFER' &&
        (pending ? (
          <div className="card space-y-3 border-amber-200 bg-amber-50/60">
            <h2 className="text-sm font-semibold">
              Override to {pending.proposedOutcome} proposed, awaiting Credit Manager review
            </h2>
            <ProposalSummary proposal={pending} />
            <ReviewActions proposalId={pending.id} proposerId={pending.proposedById} onDone={onDone} />
          </div>
        ) : (
          <ProposeOverride decisionId={decision.id} onDone={onDone} />
        ))}

      {rejected.length > 0 && (
        <div className="card">
          <h2 className="mb-2 text-xs font-semibold uppercase text-slate-500">Rejected override proposals</h2>
          <ul className="space-y-2 text-sm">
            {rejected.map((p) => (
              <li key={p.id}>
                <b>{p.proposedBy.displayName}</b> proposed {p.proposedOutcome}: <i>&ldquo;{p.justification}&rdquo;</i>
                <br />
                <span className="text-xs text-slate-500">
                  Rejected by {p.reviewedBy?.displayName}: {p.reviewNote}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function ProposeOverride({ decisionId, onDone }: { decisionId: string; onDone: () => void }) {
  const { user } = useAuth();
  const [proposedOutcome, setProposedOutcome] = useState<'APPROVE' | 'DECLINE'>('APPROVE');
  const [justification, setJustification] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const allowed = can(user, 'proposeOverride');

  async function submit() {
    setSubmitting(true);
    setError(null);
    try {
      await api.proposeOverride(decisionId, { proposedOutcome, justification });
      onDone();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="card border-amber-200 bg-amber-50/60">
      <h2 className="mb-1 text-sm font-semibold">Manual review: propose an override for this REFER</h2>
      <p className="mb-3 text-xs text-slate-600">
        {allowed
          ? 'Your proposal goes to a Credit Manager, who approves or rejects it. Justification is mandatory.'
          : `${requires('proposeOverride')}. An analyst proposes; a different Credit Manager approves.`}
      </p>
      <fieldset disabled={!allowed} className="disabled:opacity-60">
        <div className="grid gap-3 sm:grid-cols-4">
          <div>
            <label className="label">Proposed outcome</label>
            <select className="input" value={proposedOutcome} onChange={(e) => setProposedOutcome(e.target.value as 'APPROVE' | 'DECLINE')}>
              <option value="APPROVE">Approve</option>
              <option value="DECLINE">Decline</option>
            </select>
          </div>
          <div className="sm:col-span-3">
            <label className="label">Justification (mandatory, min 10 characters)</label>
            <textarea className="input" rows={2} value={justification} onChange={(e) => setJustification(e.target.value)} />
          </div>
        </div>
        <div className="mt-3 flex items-center gap-3">
          <button
            className="btn-primary"
            disabled={submitting || justification.trim().length < 10}
            title={allowed ? undefined : requires('proposeOverride')}
            onClick={submit}
          >
            {submitting ? 'Submitting…' : 'Propose override'}
          </button>
          {!allowed && <span className="text-xs text-slate-500">{requires('proposeOverride')}</span>}
        </div>
      </fieldset>
      {error && <p className="mt-2 text-xs text-red-700">{error}</p>}
    </div>
  );
}
