#!/usr/bin/env node
/**
 * Checks, against a running stack, that no endpoint works without a valid token and the
 * right role. See scripts/README.md.
 *
 *   API_URL=http://localhost:3001 SEED_USER_PASSWORD=... JWT_ACCESS_SECRET=... node scripts/check-access.js
 *
 * Changes no business data: denied calls stop at the guards, and allowed calls use an
 * empty body or an ID that doesn't exist, so they end in 400/404 after passing them.
 */
const { createHmac } = require('node:crypto');
const { readdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');

const API = (process.env.API_URL || 'http://localhost:3001').replace(/\/$/, '');
const PASSWORD = process.env.SEED_USER_PASSWORD;
const SECRET = process.env.JWT_ACCESS_SECRET;
if (!PASSWORD || !SECRET) {
  console.error('Set SEED_USER_PASSWORD and JWT_ACCESS_SECRET to the values the stack runs with.');
  process.exit(2);
}

const NO_ID = '00000000-0000-0000-0000-000000000000';
const [A, M, P, V] = ['ANALYST', 'CREDIT_MANAGER', 'POLICY_ADMIN', 'VIEWER'];
const USERS = { [A]: 'analyst1', [M]: 'manager1', [P]: 'policy1', [V]: 'viewer1' };

// The expected policy, written out by hand on purpose: reading it from the decorators
// would only prove the code agrees with itself.
const PUBLIC = [
  'GET /health', 'POST /applications', 'POST /auth/login', 'GET /auth/demo',
  'POST /auth/demo-login', 'POST /auth/refresh', 'POST /auth/logout',
];
const PROTECTED = {
  'GET /applications': [A, M, P],
  'GET /applications/:id': [A, M, P],
  'GET /audit/verify': [A, M, P, V],
  'POST /decisions/:id/replay': [A, M, P],
  'GET /auth/me': [A, M, P, V],
  'GET /decisions/stats': [A, M, P, V],
  'POST /decisions/:id/override-proposals': [A],
  'GET /override-proposals': [A, M],
  'POST /override-proposals/:id/approve': [M],
  'POST /override-proposals/:id/reject': [M],
  'POST /policy': [P],
  'GET /policy': [A, M, P, V],
  'GET /policy/active': [A, M, P, V],
  'GET /policy/:version': [A, M, P, V],
  'POST /policy/:version/activate': [M],
  'POST /policy/:version/reject': [M],
  'POST /policy/simulate': [P, M],
};

/** Every route declared in a controller, so a new one can't be missed here. */
function routesInSource() {
  const src = join(__dirname, '../apps/orchestrator/src');
  return readdirSync(src, { recursive: true })
    .filter((f) => f.endsWith('.controller.ts'))
    .flatMap((f) => {
      const text = readFileSync(join(src, f), 'utf8');
      const base = text.match(/@Controller\((?:'([^']*)')?\)/)?.[1] ?? '';
      return [...text.matchAll(/@(Get|Post|Put|Patch|Delete|All)\((?:'([^']*)')?\)/g)].map(
        ([, verb, path = '']) => `${verb.toUpperCase()} /${[base, path].filter(Boolean).join('/')}`,
      );
    });
}

const b64 = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
function sign(payload, { secret = SECRET, alg = 'HS256', ttl = 900 } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg, typ: 'JWT' })}.${b64({ iat: now - 1000, exp: now + ttl, ...payload })}`;
  return `${body}.${alg === 'none' ? '' : createHmac('sha256', secret).update(body).digest('base64url')}`;
}

async function call(route, token, methodOverride) {
  const [method, path] = route.split(' ');
  const m = methodOverride ?? method;
  const res = await fetch(API + path.replace(/:\w+/g, NO_ID), {
    method: m,
    headers: { 'content-type': 'application/json', ...(token && { authorization: token }) },
    body: m === 'POST' ? '{}' : undefined,
  });
  return { status: res.status, body: await res.text() };
}

let checks = 0;
const failures = [];
function expect(name, got, ok) {
  checks += 1;
  if (!ok) failures.push(`${name}: got ${got}`);
}

async function main() {
  const listed = new Set([...PUBLIC, ...Object.keys(PROTECTED)]);
  const actual = new Set(routesInSource());
  for (const r of actual) expect(`${r} is in the code but not in this script`, 'missing', listed.has(r));
  for (const r of listed) expect(`${r} is in this script but not in the code`, 'missing', actual.has(r));

  const tokens = {};
  const ids = {};
  for (const [role, username] of Object.entries(USERS)) {
    const res = await fetch(`${API}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password: PASSWORD }),
    });
    if (!res.ok) throw new Error(`login as ${username} failed: ${res.status}`);
    const data = await res.json();
    if (data.user.role !== role) throw new Error(`${username} is ${data.user.role}, expected ${role}`);
    tokens[role] = data.accessToken;
    ids[role] = data.user.id;
  }

  const analyst = { sub: ids[A], username: USERS[A], role: A };
  const bad = {
    'no token': undefined,
    'garbage token': 'Bearer not.a.token',
    'wrong signing key': `Bearer ${sign(analyst, { secret: 'some-other-secret' })}`,
    'alg none': `Bearer ${sign(analyst, { alg: 'none' })}`,
    'expired token': `Bearer ${sign(analyst, { ttl: -60 })}`,
    'unknown user': `Bearer ${sign({ ...analyst, sub: NO_ID })}`,
    'Basic scheme': `Basic ${tokens[M]}`,
  };
  // Proves the forged tokens above fail for the intended reason, not because sign() is broken.
  const control = await call('GET /auth/me', `Bearer ${sign(analyst)}`);
  expect('control: correctly signed token', control.status, control.status === 200);

  await Promise.all(
    Object.entries(PROTECTED).map(async ([route, allowed]) => {
      for (const [name, token] of Object.entries(bad)) {
        const { status } = await call(route, token);
        expect(`${route} with ${name}`, status, status === 401);
      }
      if (route.startsWith('GET')) {
        const { status } = await call(route, undefined, 'HEAD');
        expect(`${route} via HEAD, no token`, status, status === 401);
      }
      for (const role of Object.keys(USERS)) {
        const { status } = await call(route, `Bearer ${tokens[role]}`);
        if (allowed.includes(role)) {
          expect(`${route} as ${role} (allowed)`, status, status !== 401 && status !== 403 && status < 500);
        } else {
          expect(`${route} as ${role} (not allowed)`, status, status === 403);
        }
      }
      // A validly signed token that lies about its role gets the role in the database.
      if (!allowed.includes(A)) {
        const { status } = await call(route, `Bearer ${sign({ ...analyst, role: allowed[0] })}`);
        expect(`${route} as an analyst whose token claims ${allowed[0]}`, status, status === 403);
      }
    }),
  );

  console.log(`${actual.size} routes, ${checks} checks, ${failures.length} failed`);
  for (const f of failures) console.log(`  FAIL ${f}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(2);
});
