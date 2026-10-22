# console

Next.js (App Router) credit-ops console. All client components hitting the
orchestrator's REST API directly (`NEXT_PUBLIC_API_BASE_URL`).

## Sign-in and roles

Staff sign in at `/login` (seeded accounts: `analyst1`, `analyst2`, `manager1`, `policy1`,
`viewer1`; see `apps/orchestrator/README.md`). The access token is held only in memory
(`lib/session.ts`); the refresh token lives in the orchestrator's httpOnly cookie, so a
page load restores the session with one `/auth/refresh`, and any 401 triggers a single
refresh-and-retry. Refreshes are serialized (one in-flight promise per tab, a Web Lock
across tabs) because refresh tokens are single-use.

The UI hides or disables actions by role with a short reason ("Requires Credit
Manager"), mirroring the orchestrator's `@Roles` (`lib/roles.ts`). That's presentation
only; the API enforces every rule itself.

- **Queue** (`/`) — applications filterable by status, outcome, reason code, and score
  band. Not shown to viewers (applicant PII); they land on the dashboard.
- **Case detail** (`/applications/[id]`) — application + decision, a "replay this
  decision" determinism check, the override panel (an analyst proposes with a
  justification; a credit manager approves or rejects), and the full hash-chained
  pipeline trace (expand any stage to see its input/output and hash).
- **Approvals** (`/approvals`, credit managers) — pending override proposals with the
  proposer's justification, approve/reject inline. The nav shows a pending count.
- **Policy editor** (`/policy`) — a policy admin edits draft policy JSON, runs the what-if
  simulator against recent applications (approval-rate deltas, swap set) and saves a
  draft; a different credit manager activates or rejects it.
- **Dashboard** (`/dashboard`) — approval rate over time, score distribution, reason-code
  frequency, decision latency p50/p95/p99, champion-vs-challenger score correlation. Hand-
  rolled inline SVG charts, no charting library.

## Run it

```bash
cp .env.example .env   # point NEXT_PUBLIC_API_BASE_URL at the orchestrator
npm install             # from the repo root
npm run dev --workspace=apps/console
```

Locally the console (`:3000`) and orchestrator (`:3001`) are different origins but the
same site, so the `SameSite=Strict` refresh cookie still flows. Set `CONSOLE_ORIGIN` on the
orchestrator to the console's origin; credentialed CORS needs an explicit origin.

## Verified

Every page was exercised against a live orchestrator + scoring service + Postgres/Redis
in a real browser during this phase, not just built and assumed correct — the queue,
case detail (including a real manual override end to end), policy simulate, and
dashboard. Two real bugs surfaced this way and were fixed in the orchestrator, not the
console: the replay endpoint wasn't merging the scorecard's own reason codes into its
comparison (spurious "diverged" verdicts on every REFER/DECLINE), and the policy
simulator was replaying applicant context without the derived `age` field (every AGE_*
rule failed on every replayed record). See the orchestrator's git history for both.
