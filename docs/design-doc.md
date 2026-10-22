# Design doc — CreditFlow

## One paragraph

A loan application arrives through an API. It is deduplicated, KYC-validated, enriched
with bureau data, evaluated against a versioned policy rule set, scored by a credit risk
model, assigned a limit and a risk-based price, and returned as `APPROVE` / `REFER` /
`DECLINE` with machine-readable reason codes. Every decision is written to an
append-only, hash-chained audit log and can be replayed months later against the exact
policy version and model version that were live at the time. A credit-ops console lets a
non-engineer edit policy, simulate the impact of a change on historical applications, and
manually review referred cases under maker-checker approval.

## Why each piece matters to a bank

| Component | Why a bank cares |
|---|---|
| Policy as versioned data, not code | Credit policy changes weekly. Redeploying the app for a threshold change is a non-starter in a regulated institution. |
| What-if simulator | No credit head approves a policy change without knowing the projected approval-rate and bad-rate impact. |
| Reason codes on every decline | Regulatory requirement for adverse-action communication, and the most common reason black-box models get rejected in lending. |
| WOE/IV scorecard over raw XGBoost | Explainability and regulatory defensibility. The industry still ships logistic regression for exactly this reason. |
| Hash-chained audit log | Auditability. An inspection asks "why was this customer declined in March" and you must be able to answer exactly. |
| Idempotency keys | A retried application must not create a duplicate loan. Basic in payments, often skipped elsewhere. |
| Maker-checker on manual overrides | Standard segregation-of-duties control in every bank. |

## Architecture

```
                    ┌────────────────────────┐   ┌──────────────────────────┐
                    │ Next.js applicant portal│   │ Next.js credit-ops console│
                    └───────────┬─────────────┘   └────────────┬─────────────┘
                                └───────────────┬───────────────┘
                                                 ▼
                                  ┌───────────────────────────┐
                                  │ NestJS API layer           │
                                  │ auth · idempotency · rate  │
                                  │ limiting                   │
                                  └─────────────┬──────────────┘
                                                 ▼
                                  ┌───────────────────────────┐
                                  │      Decision Orchestrator │
                                  └──┬────┬──────┬───────┬─────┘
                                     ▼    ▼      ▼       ▼
                                Dedupe  KYC   Bureau   Rules      ──calls──▶  Scoring (FastAPI)
                                svc     svc  (mock svc) Engine                scorecard.json +
                                                                              XGBoost challenger
                                     │      │      │       │                       │
                                     ▼      ▼      ▼       ▼                       ▼
                              ┌─────────────────────────────────────────────────────────┐
                              │           Redis (cache, idempotency)  ·  PostgreSQL      │
                              │  applications · decisions · decision_events (hash chain) │
                              │  policy_versions · model_versions · reason_codes · users │
                              └─────────────────────────────────────────────────────────┘
```

## Stack choice rationale

- **NestJS + TypeScript** for the orchestration layer — a module/DI structure maps
  cleanly onto a service-per-stage pipeline (dedupe → KYC → bureau → rules → score →
  limit → price → persist).
- **FastAPI + Python** for scoring only. The modelling ecosystem lives in Python, and
  keeping it a separate service is deliberate: model deploys and application deploys have
  different cadences and different owners in a real bank.
- **PostgreSQL** — relational integrity matters for financial records; Prisma for
  migrations and type-safe access.
- **Redis** — bureau response cache and the idempotency-key store.

## Data model

See [`packages/db/prisma/schema.prisma`](../packages/db/prisma/schema.prisma) for the
full schema. `DecisionEvent` is append-only by convention and by a Postgres rule that
rejects `UPDATE`/`DELETE` — see the migration that adds it.

## What's simulated vs. real

- **Bureau service**: mocked (200–800ms latency, 2% timeout rate, 1% 500-error rate). The
  point is exercising the bureau's failure modes (circuit breaker, fallback), not a real
  bureau integration.
- **Credit dataset**: the scorecard pipeline is written against the Home Credit Default
  Risk schema (`application_train.csv` + `bureau.csv`) and uses it when present under
  `ml/scorecard/data/`. A synthetic generator with the same schema and realistic feature
  correlations ships alongside it, so the pipeline runs without a Kaggle account.
- **Deployment**: Docker Compose and CI configs are real; standing up Vercel / Render /
  Neon / Upstash accounts is a manual step, since it needs real cloud credentials.
- **Multi-product policy**: the rules engine and data model support any product
  (`PL`/`BL`/`AUTO`), but only `PL` has a seeded policy, which is why `scripts/seed.js`
  only submits `PL` applications. Authoring `BL`/`AUTO` policies is a content task; the
  plumbing is there.

## Engineering notes / bugs found

Each component was verified against a real running stack (Postgres, Redis, the actual
scoring service, and a real browser for the console), not only unit tests. These bugs
surfaced that way:

- **False tamper verdicts from jsonb float round-tripping.** With audit payloads in
  `jsonb` columns, Postgres re-serializes the numbers on read, so a float like
  `2000/120000` could come back as a different decimal string than the one that was
  hashed, and an untouched row would fail chain verification. Fix: store event payloads as
  pre-canonicalized text so re-hashing reproduces the original bytes. Details in
  [`apps/orchestrator/README.md`](../apps/orchestrator/README.md).
- **Policy simulator missing the derived `age` field.** The simulator replayed historical
  applicant context without the server-derived `age`, so every `AGE_*` rule failed on every
  record. Fix: age derivation moved into a shared helper (`common/date.ts`) used by the
  live pipeline, replay, and the simulator.
- **Replay ignoring scorecard reason codes.** Replay didn't merge the scorecard's reason
  codes into its comparison, so every `REFER`/`DECLINE` showed a spurious divergence. Fix:
  shared `common/reason-codes.ts` used by both persist and replay.

The last two are covered by regression tests.
