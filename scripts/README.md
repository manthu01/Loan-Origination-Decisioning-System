# scripts

## seed.js

Populates the running stack with realistic decided applications so the console (queue,
case detail, dashboard) and the policy simulator have real content — "a demo with three
rows looks like a toy."

```bash
docker compose up -d
node scripts/seed.js 500        # count defaults to 500 if omitted
```

Goes through the real `POST /applications` pipeline (dedupe, KYC, the bureau mock, a
real scoring call, real rule evaluation) rather than writing rows directly — that's what
makes the resulting audit chain and decisions legitimate to replay against. Creates and
activates a `PL` policy first if none is active yet. Only submits `PL` applications;
`BL`/`AUTO` have no seeded policy, so requests for those products would 404 (the rules
engine supports multiple products, this script just doesn't author policies for them).

Environment variables: `ORCHESTRATOR_URL` (default `http://localhost:3001`),
`SEED_CONCURRENCY` (default `20`), `SEED_DEBUG=1` to print individual failure reasons.

## check-access.js

Checks a running stack's access control: every protected route is called with no token, a
garbage, expired or forged token, and as each of the four roles. It holds the expected
policy itself and compares it with the routes in the controllers, so a new route fails
the check until it is added here. It changes no business data.

```bash
API_URL=http://localhost:3001 SEED_USER_PASSWORD=... JWT_ACCESS_SECRET=... \
  node scripts/check-access.js
```

Both secrets must match the ones the stack runs with. Run it against a local stack, not a
public one: it needs the signing secret to forge its test tokens.
