import { API_BASE_URL, getAccessToken, refreshSession } from './session';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function send(path: string, init?: RequestInit) {
  const token = getAccessToken();
  return fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init?.headers,
    },
    cache: 'no-store',
  });
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response = await send(path, init);
  // access tokens live 15 minutes; on expiry refresh once (cookie-based) and retry. If the
  // refresh fails the session is cleared and AuthGate sends the user to /login.
  if (response.status === 401 && (await refreshSession())) {
    response = await send(path, init);
  }
  if (!response.ok) {
    const body = await response.text();
    let message = body;
    try {
      message = JSON.parse(body).message ?? body;
    } catch {
      // body wasn't JSON, use as-is
    }
    throw new ApiError(response.status, Array.isArray(message) ? message.join('; ') : message);
  }
  if (response.status === 204) return undefined as T;
  return response.json();
}

// ---- types (mirror the orchestrator's response shapes) --------------------------------

export type Outcome = 'APPROVE' | 'REFER' | 'DECLINE';

export interface QueueRow {
  applicationId: string;
  decisionId: string;
  applicantName: string;
  product: string;
  status: string;
  outcome: Outcome;
  score: number;
  riskGrade: string;
  reasonCodes: string[];
  approvedAmount: number | null;
  createdAt: string;
}

export interface QueueResponse {
  total: number;
  rows: QueueRow[];
}

export interface DecisionEventRow {
  id: string;
  applicationId: string;
  stage: string;
  input: unknown;
  output: unknown;
  durationMs: number;
  prevHash: string;
  hash: string;
  createdAt: string;
}

export interface ApplicationDetail {
  id: string;
  applicantId: string;
  product: string;
  requestedAmount: string;
  tenureMonths: number;
  income: string;
  obligations: string;
  employmentType: string;
  payload: { applicant: Record<string, unknown>; application: Record<string, unknown> };
  status: string;
  createdAt: string;
  decisions: Array<{
    id: string;
    outcome: Outcome;
    score: number;
    probabilityOfDefault: string;
    riskGrade: string;
    approvedAmount: string | null;
    interestRate: string | null;
    reasonCodes: string[];
    policyVersionId: string;
    modelVersionId: string;
    challengerScore: number | null;
    latencyMs: number;
    overrideProposedById: string | null;
    overriddenById: string | null;
    overrideJustification: string | null;
    createdAt: string;
    overrideProposals: OverrideProposal[];
  }>;
  events: DecisionEventRow[];
}

export interface UserRef {
  id: string;
  username: string;
  displayName: string;
}

export interface OverrideProposal {
  id: string;
  decisionId: string;
  proposedOutcome: 'APPROVE' | 'DECLINE';
  justification: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  proposedById: string;
  proposedBy: UserRef;
  reviewedById: string | null;
  reviewedBy: UserRef | null;
  reviewNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export interface PendingProposal extends OverrideProposal {
  decision: {
    id: string;
    applicationId: string;
    outcome: Outcome;
    score: number;
    riskGrade: string;
    reasonCodes: string[];
    application: { product: string; requestedAmount: string; applicant: { fullName: string } };
  };
}

export interface PolicyRule {
  id: string;
  priority: number;
  expr: string;
  onFail: 'DECLINE' | 'REFER';
  reason: string;
}

export interface Policy {
  id: string;
  version: string;
  product: string;
  rules: PolicyRule[];
  status: 'DRAFT' | 'ACTIVE' | 'RETIRED' | 'REJECTED';
  createdBy: string;
  createdByName: string | null;
  approvedBy: string | null;
  approvedByName: string | null;
  rejectedBy: string | null;
  rejectedByName: string | null;
  rejectionReason: string | null;
  activatedAt: string | null;
  retiredAt: string | null;
  createdAt: string;
}

export interface SimulationResult {
  current: { approvalRate: number; referRate: number; declineRate: number; avgScore: number; projectedBadRate: number };
  draft: { approvalRate: number; referRate: number; declineRate: number; avgScore: number; projectedBadRate: number };
  delta: { approvalRate: number; projectedBadRate: number };
  swapSet: { approvedNowDeclined: number; declinedNowApproved: number; byReason: Record<string, number> };
  sampleSize: number;
}

export interface ReplayResult {
  decisionId: string;
  applicationId: string;
  policyVersion: string;
  modelVersion: string;
  matches: boolean;
  differences: Array<{ field: string; original: unknown; replayed: unknown }>;
  override: { pipelineOutcome: string; overriddenOutcome: string; proposedById: string | null; approvedById: string | null } | null;
}

export interface DashboardStats {
  windowDays: number;
  totalDecisions: number;
  approvalRateOverTime: Array<{ day: string; approvalRate: number; total: number }>;
  scoreDistribution: Array<{ rangeStart: number; rangeEnd: number; count: number }>;
  reasonCodeFrequency: Array<{ code: string; count: number }>;
  latencyMs: { p50: number; p95: number; p99: number };
  championVsChallenger: { correlation: number | null; points: Array<{ score: number; challengerScore: number }> };
}

// ---- API calls --------------------------------------------------------------------------

/** Fired after any override proposal changes, so the nav's pending-approvals badge can re-count. */
export const PROPOSALS_CHANGED = 'creditflow:proposals-changed';

function notifyProposalsChanged<T>(result: T): T {
  window.dispatchEvent(new Event(PROPOSALS_CHANGED));
  return result;
}

export const api = {
  queue: (params: Record<string, string | undefined>) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]);
    return request<QueueResponse>(`/applications?${qs.toString()}`);
  },
  application: (id: string) => request<ApplicationDetail>(`/applications/${id}`),
  policies: (product?: string) => request<Policy[]>(`/policy${product ? `?product=${product}` : ''}`),
  policy: (version: string) => request<Policy>(`/policy/${version}`),
  // the author/approver is whoever is signed in -- the API rejects bodies that name one
  createPolicy: (dto: { version: string; product: string; rules: PolicyRule[] }) =>
    request<Policy>('/policy', { method: 'POST', body: JSON.stringify(dto) }),
  activatePolicy: (version: string) => request<Policy>(`/policy/${version}/activate`, { method: 'POST' }),
  rejectPolicy: (version: string, reason: string) =>
    request<Policy>(`/policy/${version}/reject`, { method: 'POST', body: JSON.stringify({ reason }) }),
  simulate: (dto: { product: string; rules: PolicyRule[]; sampleSize?: number }) =>
    request<SimulationResult>('/policy/simulate', { method: 'POST', body: JSON.stringify(dto) }),
  proposeOverride: (decisionId: string, dto: { proposedOutcome: 'APPROVE' | 'DECLINE'; justification: string }) =>
    request<OverrideProposal>(`/decisions/${decisionId}/override-proposals`, { method: 'POST', body: JSON.stringify(dto) }).then(
      notifyProposalsChanged,
    ),
  pendingProposals: () => request<PendingProposal[]>('/override-proposals?status=PENDING'),
  approveProposal: (id: string, note?: string) =>
    request<OverrideProposal>(`/override-proposals/${id}/approve`, { method: 'POST', body: JSON.stringify(note ? { note } : {}) }).then(
      notifyProposalsChanged,
    ),
  rejectProposal: (id: string, note: string) =>
    request<OverrideProposal>(`/override-proposals/${id}/reject`, { method: 'POST', body: JSON.stringify({ note }) }).then(
      notifyProposalsChanged,
    ),
  replay: (decisionId: string) => request<ReplayResult>(`/decisions/${decisionId}/replay`, { method: 'POST' }),
  verifyChain: () => request<{ valid: boolean; firstBreakId: string | null }>('/audit/verify'),
  stats: (product?: string, days?: number) => {
    const qs = new URLSearchParams();
    if (product) qs.set('product', product);
    if (days) qs.set('days', String(days));
    return request<DashboardStats>(`/decisions/stats?${qs.toString()}`);
  },
};
