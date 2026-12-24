# CreditFlow — Digital Loan Origination & Credit Decisioning Platform

> [Design doc](docs/design-doc.md) · [Measured metrics](docs/measured-metrics.md)

![CreditFlow demo: an analyst proposes an override on a REFER case, a credit manager approves it, the audit entry records both, then a what-if simulation of a stricter income rule](docs/demo.gif)

*An analyst proposes an override on a REFER case; a different user, the credit manager,
approves it; the audit entry records both. Then a what-if run of a stricter minimum-income
rule against the last 500 applications.*

A loan application arrives through an API. It is deduplicated, KYC-validated, enriched
with bureau data, evaluated against a versioned policy rule set, scored by a credit risk
model, assigned a limit and a risk-based price, and returned as `APPROVE` / `REFER` /
`DECLINE` with machine-readable reason codes. Every decision is written to an
append-only, hash-chained audit log and can be replayed months later against the exact
policy version and model version that were live at the time. A credit-ops console lets a
non-engineer edit policy, simulate the impact of a change on historical applications, and
manually review referred cases under maker-checker approval.

The versioned policy engine, the what-if simulator, and the replayable audit log are the
point of this project — see [why each piece matters to a bank](docs/design-doc.md#why-each-piece-matters-to-a-bank).

## Status

Fully built and verified end to end against a real Postgres/Redis/scoring-service stack
in a running browser, not just unit tests: the scorecard, the scoring service, the rules
engine + versioned policy + what-if simulator, the full orchestration pipeline, the
hash-chained audit log + replay, and the credit-ops console. Access is behind JWT auth
with roles (analyst, credit manager, policy admin), and overrides and policy changes need
two different people (maker-checker). Seeded with 500+ applications
run through the real pipeline for demo content. See the
[engineering notes](docs/design-doc.md#engineering-notes--bugs-found) in the design doc
for bugs found by using the built system and how they were fixed.

Known gaps: only the `PL` product has a seeded policy (`BL`/`AUTO` policies would need
their own rule sets — the engine supports it, none are authored); the applicant portal
was deprioritized behind the core decisioning work (the REST API and the console's queue are the
front door); there is no hosted deployment yet (see [Demo image](#demo-image)).

## Architecture

See [`docs/design-doc.md`](docs/design-doc.md#architecture).

## Repo layout

```
apps/
  scoring-service/   FastAPI — loads the scorecard, serves /score, /models, /health
  orchestrator/      NestJS — dedupe, KYC, bureau, rules, scoring, limit/pricing,
                      hash-chained audit log, replay, queue/dashboard/override endpoints
  console/           Next.js — credit-ops console (queue, case detail, policy editor,
                      dashboard)
packages/
  db/                Prisma schema shared by the orchestrator and seed script
ml/
  scorecard/         WOE/IV scorecard training pipeline + XGBoost challenger
scripts/
  seed.js            Seeds realistic applications through the real pipeline
  nightly-reset.sh   Seeds and nightly-resets the public demo
  check-access.js    Checks every route against the expected roles on a running stack
docs/
  design-doc.md
  measured-metrics.md
```

## Local setup

```bash
cp .env.example .env
docker compose up
node scripts/seed.js 500   # populate the console/dashboard/simulator with real content
```

Console: http://localhost:3000 · Orchestrator API: http://localhost:3001 · Scoring
service: http://localhost:8000.

## Demo image

The whole stack also builds as one container ([`deploy/hf/`](deploy/hf)): Postgres,
Redis, the scoring service, the orchestrator and the console in one image, with
`DEMO_MODE=true` (role switcher, "resets nightly" banner, per-IP intake limit). The
console proxies `/api/*` to the orchestrator, so the browser sees one origin and the
refresh cookie stays first-party and `SameSite=strict`.

```bash
docker build -f deploy/hf/Dockerfile --build-context src=. -t creditflow-hf .
docker run --rm -p 7860:7860 creditflow-hf   # http://localhost:7860
```

Each boot starts from a freshly seeded demo (500 applications through the real
pipeline). Data lives in the container's `/tmp`, and a timer inside the container
re-runs the demo reset at 03:00 IST.

There is no hosted demo yet. The image is ready to run as a Hugging Face Docker Space,
which now needs a paid HF plan: the Space holds only `deploy/hf/Dockerfile` and
`deploy/hf/README.md`, and its build clones this repo at `REF` (default `main`). Open
the direct `*.hf.space` URL, not the Space page: inside the page's iframe the refresh
cookie is third-party and session refresh is blocked.

## Running the demo on a server

[`docker-compose.prod.yml`](docker-compose.prod.yml) runs the same public demo as separate
containers on one VM, behind a reverse proxy that terminates TLS (Caddy, on the external
`demo-proxy` Docker network). Only the console joins that network, and no container
publishes a host port.

```bash
cp .env.prod.example .env.prod        # hostname and four generated secrets
docker network create demo-proxy      # once per VM
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build --wait
```

```
credit.example.com {
  reverse_proxy creditflow-console:3000
}
```

The `demo-reset` service seeds 500 applications on first boot and resets the demo at
03:00 IST every night. To check access control on the running stack:

```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod exec orchestrator \
  sh -c 'API_URL=http://localhost:3001 node ../../scripts/check-access.js'
```

## Model documentation

See [`ml/scorecard/MODEL_CARD.md`](ml/scorecard/MODEL_CARD.md): variables used, IV
table, performance metrics (KS 0.305, Gini 0.420, AUC 0.710 out-of-time), decile
gains/lift table, and validation approach.

## Design decisions and trade-offs

Documented inline in [`docs/design-doc.md`](docs/design-doc.md) and in the model card —
notably why the platform ships a WOE/IV logistic scorecard as champion with an XGBoost
challenger in shadow mode rather than shipping XGBoost directly, and why the hash-chained
audit log stores event payloads as pre-canonicalized text rather than native `jsonb` (a
real bug found and fixed during this build — see `apps/orchestrator/README.md`).

## What breaks at 100x scale

At the current measured throughput (~15 req/s, bureau-mock-latency-bound — see
[`docs/measured-metrics.md`](docs/measured-metrics.md)), 100x is ~1,500 req/s, which
nothing here is close to sustaining today, but the bottleneck ordering is:

1. **The bureau mock's artificial 200–800ms latency times concurrency** is the actual
   ceiling right now — a real bureau's SLA would set the real number, and it's very
   unlikely to be zero-latency either. Fix: this is exactly the kind of dependency a real
   system would call in parallel with other non-dependent stages, or cache aggressively
   (Redis is already provisioned for this).
2. **The global hash chain's advisory lock serializes every `DecisionEvent` write**
   across every concurrent request, by design — the whole point is one chain proving
   nothing anywhere was altered. At 100x steady load this is the first thing to profile
   before assuming it's fine; a per-shard chain (e.g. per policy product) with a periodic
   cross-shard checkpoint would trade a slightly weaker single-chain guarantee for real
   write concurrency.
3. **The orchestrator itself is stateless** (Postgres + Redis hold all state), so it
   scales horizontally behind a load balancer without any code change — this is not the
   bottleneck.
4. **Scoring service is a pure in-memory lookup**, no external calls, sub-20ms warm — also
   not the bottleneck; it scales the same way the orchestrator does.

Full write-up with the actual numbers this reasoning is based on:
[`docs/measured-metrics.md`](docs/measured-metrics.md).
