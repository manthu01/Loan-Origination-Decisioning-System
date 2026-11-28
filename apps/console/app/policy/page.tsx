'use client';

import { useEffect, useRef, useState } from 'react';
import { api, ApiError, Policy, PolicyRule, SimulationResult } from '@/lib/api';
import { can, requires } from '@/lib/roles';
import { useAuth } from '@/components/AuthProvider';

// Fallback only: the editor starts from the active policy when one exists, so a simulation
// compares like with like instead of dropping every rule this template lacks.
const DEFAULT_RULES: PolicyRule[] = [
  { id: 'AGE_MIN', priority: 10, expr: 'applicant.age >= 21', onFail: 'DECLINE', reason: 'R101' },
  { id: 'MIN_INCOME', priority: 20, expr: 'applicant.monthlyIncome >= 25000', onFail: 'DECLINE', reason: 'R110' },
  {
    id: 'FOIR_CAP',
    priority: 30,
    expr: '(applicant.obligations + application.estimatedEmi) / applicant.monthlyIncome <= 0.55',
    onFail: 'REFER',
    reason: 'R204',
  },
  { id: 'SCORE_FLOOR', priority: 50, expr: 'score.value >= 560', onFail: 'DECLINE', reason: 'R400' },
];

export default function PolicyPage() {
  const { user } = useAuth();
  const canDraft = can(user, 'draftPolicy');
  const canSimulate = can(user, 'simulatePolicy');
  const canReview = can(user, 'reviewPolicy');
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [product, setProduct] = useState('PL');
  const [version, setVersion] = useState('');
  const [rulesText, setRulesText] = useState(JSON.stringify(DEFAULT_RULES, null, 2));
  const [simResult, setSimResult] = useState<SimulationResult | null>(null);
  const [rejecting, setRejecting] = useState<{ version: string; reason: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // set once the user edits the rules or loads a policy, so a refresh never overwrites their draft
  const editorTouched = useRef(false);

  function loadIntoEditor(p: Policy) {
    editorTouched.current = true;
    fillEditor(p);
  }

  function fillEditor(p: Policy) {
    setProduct(p.product);
    // saved versions are immutable, so a Policy Admin loading one starts a new draft from its rules
    setVersion(canDraft ? '' : p.version);
    setRulesText(JSON.stringify(p.rules, null, 2));
    setSimResult(null);
  }

  function loadPolicies() {
    api
      .policies()
      .then((ps) => {
        setPolicies(ps);
        if (editorTouched.current) return;
        const active = ps.find((p) => p.status === 'ACTIVE' && p.product === product);
        if (active) fillEditor(active);
      })
      .catch((e) => setError(String(e)));
  }
  // load once on mount; later reloads after save/activate/reject call loadPolicies directly
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(loadPolicies, []);

  function parseRules(): PolicyRule[] | null {
    try {
      const parsed = JSON.parse(rulesText);
      if (!Array.isArray(parsed)) throw new Error('rules must be a JSON array');
      return parsed;
    } catch (e) {
      setError(`invalid rules JSON: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  }

  async function runSimulation() {
    const rules = parseRules();
    if (!rules) return;
    setError(null);
    setBusy('simulate');
    try {
      setSimResult(await api.simulate({ product, rules, sampleSize: 10000 }));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function saveDraft() {
    const rules = parseRules();
    if (!rules || !version) {
      setError('a version and valid rules JSON are required');
      return;
    }
    setError(null);
    setBusy('save');
    try {
      await api.createPolicy({ version, product, rules });
      loadPolicies();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function activate(v: string) {
    setError(null);
    setBusy('activate');
    try {
      await api.activatePolicy(v);
      loadPolicies();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function reject() {
    if (!rejecting) return;
    setError(null);
    setBusy('reject');
    try {
      await api.rejectPolicy(rejecting.version, rejecting.reason.trim());
      setRejecting(null);
      loadPolicies();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  function reviewActions(p: Policy) {
    if (!canReview) return <span className="text-xs text-slate-400">{requires('reviewPolicy')}</span>;
    if (p.createdBy === user?.id) return <span className="text-xs text-slate-400">You drafted this</span>;
    return (
      <>
        <button className="text-xs font-medium text-slate-900 hover:underline" disabled={busy !== null} onClick={() => activate(p.version)}>
          Activate
        </button>
        <button
          className="text-xs font-medium text-red-700 hover:underline"
          disabled={busy !== null}
          onClick={() => setRejecting({ version: p.version, reason: '' })}
        >
          Reject
        </button>
      </>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold">Policy editor</h1>
        <p className="text-sm text-slate-500">
          A Policy Admin drafts policy JSON and simulates its impact against recent applications; a different Credit Manager
          reviews the draft and activates or rejects it.
        </p>
      </div>

      {error && <div className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      <div className="grid gap-4 lg:grid-cols-2">
        {canSimulate ? (
          <div className="card space-y-3">
            <h2 className="text-sm font-semibold">{canDraft ? 'Draft' : 'Simulate a draft'}</h2>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Product</label>
                <select className="input" value={product} onChange={(e) => setProduct(e.target.value)}>
                  <option value="PL">PL</option>
                  <option value="BL">BL</option>
                  <option value="AUTO">AUTO</option>
                </select>
              </div>
              <div>
                <label className="label">Version</label>
                <input
                  className="input"
                  value={version}
                  onChange={(e) => setVersion(e.target.value)}
                  placeholder="2026.03.2"
                  disabled={!canDraft}
                />
              </div>
            </div>
            <div>
              <label className="label">Rules (JSON)</label>
              <textarea
                className="input font-mono text-xs"
                rows={16}
                value={rulesText}
                onChange={(e) => {
                  editorTouched.current = true;
                  setRulesText(e.target.value);
                }}
                spellCheck={false}
              />
            </div>
            <div className="flex items-center gap-2">
              <button className="btn-secondary" disabled={busy !== null} onClick={runSimulation}>
                {busy === 'simulate' ? 'Simulating…' : 'Simulate'}
              </button>
              <button
                className="btn-primary"
                disabled={busy !== null || !canDraft}
                title={canDraft ? undefined : requires('draftPolicy')}
                onClick={saveDraft}
              >
                {busy === 'save' ? 'Saving…' : 'Save as draft'}
              </button>
              {!canDraft && <span className="text-xs text-slate-500">Saving a draft: {requires('draftPolicy')}</span>}
            </div>
          </div>
        ) : (
          <div className="card text-sm text-slate-500">Drafting and simulating policy: {requires('simulatePolicy')}.</div>
        )}

        <div className="space-y-4">
          {simResult && <SimulationPanel result={simResult} />}

          <div className="card">
            <h2 className="mb-2 text-sm font-semibold">Existing policies</h2>
            <div className="overflow-x-auto">
              <table>
                <thead>
                  <tr>
                    <th>Version</th>
                    <th>Product</th>
                    <th>Status</th>
                    <th>Drafted by</th>
                    <th>Reviewed by</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {policies.map((p) => (
                    <tr key={p.id}>
                      <td className="font-mono">{p.version}</td>
                      <td>{p.product}</td>
                      <td>
                        <span
                          className={`rounded px-2 py-0.5 text-xs font-semibold ${
                            p.status === 'ACTIVE'
                              ? 'bg-green-100 text-green-800'
                              : p.status === 'DRAFT'
                                ? 'bg-amber-100 text-amber-800'
                                : p.status === 'REJECTED'
                                  ? 'bg-red-50 text-red-700'
                                  : 'bg-slate-100 text-slate-400'
                          }`}
                          title={p.rejectionReason ?? undefined}
                        >
                          {p.status}
                        </span>
                      </td>
                      <td>{p.createdByName ?? p.createdBy}</td>
                      <td>{p.approvedByName ?? p.rejectedByName ?? '—'}</td>
                      <td className="space-x-2 whitespace-nowrap text-right">
                        {canSimulate && (
                          <button className="text-xs text-slate-500 hover:underline" onClick={() => loadIntoEditor(p)}>
                            {canDraft ? 'Copy to editor' : 'Load'}
                          </button>
                        )}
                        {p.status === 'DRAFT' && reviewActions(p)}
                      </td>
                    </tr>
                  ))}
                  {rejecting && (
                    <tr>
                      <td colSpan={6} className="bg-red-50/50">
                        <label className="label">Reason for rejecting {rejecting.version} (min 10 characters)</label>
                        <div className="flex gap-2">
                          <input
                            className="input"
                            value={rejecting.reason}
                            onChange={(e) => setRejecting({ ...rejecting, reason: e.target.value })}
                            autoFocus
                          />
                          <button className="btn-primary" disabled={busy !== null || rejecting.reason.trim().length < 10} onClick={reject}>
                            Reject
                          </button>
                          <button className="btn-secondary" onClick={() => setRejecting(null)}>
                            Cancel
                          </button>
                        </div>
                      </td>
                    </tr>
                  )}
                  {policies.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-4 text-center text-slate-400">
                        No policies yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function pct(n: number) {
  return `${(n * 100).toFixed(1)}%`;
}

function SimulationPanel({ result }: { result: SimulationResult }) {
  return (
    <div className="card">
      <h2 className="mb-3 text-sm font-semibold">Simulation result ({result.sampleSize.toLocaleString()} applications replayed)</h2>
      <div className="grid grid-cols-2 gap-4 text-sm">
        <div>
          <p className="mb-1 text-xs font-semibold uppercase text-slate-500">Current policy</p>
          <Row k="Approval rate" v={pct(result.current.approvalRate)} />
          <Row k="Refer rate" v={pct(result.current.referRate)} />
          <Row k="Decline rate" v={pct(result.current.declineRate)} />
          <Row k="Avg score" v={result.current.avgScore} />
          <Row k="Projected bad rate" v={pct(result.current.projectedBadRate)} />
        </div>
        <div>
          <p className="mb-1 text-xs font-semibold uppercase text-slate-500">Draft policy</p>
          <Row k="Approval rate" v={pct(result.draft.approvalRate)} />
          <Row k="Refer rate" v={pct(result.draft.referRate)} />
          <Row k="Decline rate" v={pct(result.draft.declineRate)} />
          <Row k="Avg score" v={result.draft.avgScore} />
          <Row k="Projected bad rate" v={pct(result.draft.projectedBadRate)} />
        </div>
      </div>

      <div className="mt-3 flex gap-4 rounded-md bg-slate-50 p-2 text-sm">
        <span>
          Δ approval rate:{' '}
          <b className={result.delta.approvalRate < 0 ? 'text-red-700' : 'text-green-700'}>
            {result.delta.approvalRate >= 0 ? '+' : ''}
            {pct(result.delta.approvalRate)}
          </b>
        </span>
        <span>
          Δ projected bad rate:{' '}
          <b className={result.delta.projectedBadRate > 0 ? 'text-red-700' : 'text-green-700'}>
            {result.delta.projectedBadRate >= 0 ? '+' : ''}
            {pct(result.delta.projectedBadRate)}
          </b>
        </span>
      </div>

      <div className="mt-3">
        <p className="mb-1 text-xs font-semibold uppercase text-slate-500">Swap set — who changes outcome</p>
        <div className="flex gap-4 text-sm">
          <span className="text-red-700">{result.swapSet.approvedNowDeclined} approved → declined (lost)</span>
          <span className="text-green-700">{result.swapSet.declinedNowApproved} declined → approved (gained)</span>
        </div>
        {Object.keys(result.swapSet.byReason).length > 0 && (
          <ul className="mt-1 text-xs text-slate-500">
            {Object.entries(result.swapSet.byReason).map(([code, count]) => (
              <li key={code}>
                {code}: {count}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between">
      <span className="text-slate-500">{k}</span>
      <span className="font-medium">{v}</span>
    </div>
  );
}
