import { INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ThrottlerModule } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { UserRole } from '@prisma/client';
import request from 'supertest';
import { ApplicationsController } from '../applications/applications.controller';
import { ApplicationsService } from '../applications/applications.service';
import { AuditController } from '../audit/audit.controller';
import { ReplayService } from '../audit/replay.service';
import { HashChainService } from '../common/hash-chain.service';
import { IdempotencyService } from '../common/idempotency.service';
import { INTAKE_RATE_LIMIT_PER_MINUTE } from '../common/intake-throttler.guard';
import { PrismaService } from '../common/prisma.service';
import { validationPipeOptions } from '../common/validation';
import { DecisionsController } from '../decisions/decisions.controller';
import { DecisionsService } from '../decisions/decisions.service';
import { OverrideProposalsService } from '../decisions/override-proposals.service';
import { HealthController } from '../health.controller';
import { PolicySimulatorService } from '../policy/policy-simulator.service';
import { PolicyController } from '../policy/policy.controller';
import { PolicyService } from '../policy/policy.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { jwtAccessSecret } from './auth.config';
import { IS_PUBLIC_KEY, ROLES_KEY } from './decorators';
import { JwtAuthGuard, RolesGuard } from './guards';
import { JwtStrategy } from './jwt.strategy';

const CONTROLLERS = [AuthController, HealthController, ApplicationsController, DecisionsController, PolicyController, AuditController];

const USERS: Record<string, { id: string; username: string; displayName: string; role: UserRole }> = {
  'U-a1': { id: 'U-a1', username: 'analyst1', displayName: 'Analyst A', role: 'ANALYST' },
  'U-m1': { id: 'U-m1', username: 'manager1', displayName: 'Credit Manager', role: 'CREDIT_MANAGER' },
  'U-p1': { id: 'U-p1', username: 'policy1', displayName: 'Policy Admin', role: 'POLICY_ADMIN' },
  'U-v1': { id: 'U-v1', username: 'viewer1', displayName: 'Viewer', role: 'VIEWER' },
};

const validApplication = {
  applicant: {
    fullName: 'Test Applicant',
    pan: 'ABCDE1234F',
    dob: '1990-01-01',
    mobile: '9876543210',
    employmentType: 'SALARIED',
    employmentTenureMonths: 24,
    monthlyIncome: 80000,
    obligations: 5000,
    numDependents: 1,
  },
  application: { product: 'PL', requestedAmount: 300000, tenureMonths: 36, estimatedEmi: 9000 },
};

describe('authorization (HTTP, real guards + validation)', () => {
  let app: INestApplication;
  let jwt: JwtService;
  const overrides = { propose: jest.fn(), approve: jest.fn(), reject: jest.fn(), list: jest.fn() };
  const policy = { createDraft: jest.fn(), activate: jest.fn(), reject: jest.fn(), list: jest.fn(), findActive: jest.fn(), findByVersion: jest.fn() };
  const applications = { submit: jest.fn(), findById: jest.fn() };
  const decisions = { stats: jest.fn(), queue: jest.fn() };
  const auth = {
    findByUsername: jest.fn(async (username: string) => Object.values(USERS).find((u) => u.username === username) ?? null),
    issueTokens: jest.fn(async () => ({ accessToken: 'demo-token', refreshToken: 'r', refreshTokenExpiresAt: new Date(Date.now() + 60_000) })),
  };

  const tokenFor = (userId: string, roleClaim?: UserRole) =>
    jwt.sign({ sub: userId, username: USERS[userId].username, role: roleClaim ?? USERS[userId].role }, { secret: jwtAccessSecret(), expiresIn: '5m' });
  const as = (userId: string) => ({ Authorization: `Bearer ${tokenFor(userId)}` });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({}), ThrottlerModule.forRoot([{ ttl: 60_000, limit: 1000 }])],
      controllers: CONTROLLERS,
      providers: [
        JwtStrategy,
        { provide: PrismaService, useValue: { user: { findUnique: jest.fn(async ({ where }: any) => USERS[where.id] ?? null) } } },
        { provide: AuthService, useValue: auth },
        { provide: OverrideProposalsService, useValue: overrides },
        { provide: DecisionsService, useValue: decisions },
        { provide: PolicyService, useValue: policy },
        { provide: PolicySimulatorService, useValue: { simulate: jest.fn() } },
        { provide: ApplicationsService, useValue: applications },
        { provide: IdempotencyService, useValue: {} },
        { provide: HashChainService, useValue: { verifyChain: jest.fn().mockResolvedValue({ valid: true, firstBreakId: null }) } },
        { provide: ReplayService, useValue: { replay: jest.fn() } },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe(validationPipeOptions));
    await app.init();
    jwt = moduleRef.get(JwtService);
  });

  afterAll(() => app.close());
  beforeEach(() => jest.clearAllMocks());

  it('every route declares either @Public or @Roles', () => {
    const undeclared: string[] = [];
    for (const controller of CONTROLLERS) {
      for (const name of Object.getOwnPropertyNames(controller.prototype)) {
        const handler = (controller.prototype as unknown as Record<string, object>)[name];
        if (name === 'constructor' || Reflect.getMetadata(METHOD_METADATA, handler) === undefined) continue;
        const declared = Reflect.getMetadata(IS_PUBLIC_KEY, handler) || Reflect.getMetadata(ROLES_KEY, handler);
        if (!declared) undeclared.push(`${controller.name}.${name} (${Reflect.getMetadata(PATH_METADATA, handler)})`);
      }
    }
    expect(undeclared).toEqual([]);
  });

  describe('authentication', () => {
    it.each([
      ['get', '/applications'],
      ['get', '/applications/A1'],
      ['get', '/decisions/stats'],
      ['get', '/override-proposals'],
      ['post', '/override-proposals/OP1/approve'],
      ['get', '/policy'],
      ['post', '/policy/v1/activate'],
      ['get', '/audit/verify'],
      ['get', '/auth/me'],
    ])('%s %s without a token is 401', async (method, path) => {
      await (request(app.getHttpServer()) as any)[method](path).expect(401);
    });

    it('rejects a token signed with a different secret', async () => {
      const forged = jwt.sign({ sub: 'U-m1', username: 'manager1', role: 'CREDIT_MANAGER' }, { secret: 'attacker-secret' });
      await request(app.getHttpServer()).get('/decisions/stats').set('Authorization', `Bearer ${forged}`).expect(401);
    });

    it('health and application intake stay public', async () => {
      await request(app.getHttpServer()).get('/health').expect(200);
      applications.submit.mockResolvedValue({ decision: { outcome: 'APPROVE' } });
      await request(app.getHttpServer()).post('/applications').send(validApplication).expect(201);
    });
  });

  describe('role enforcement', () => {
    it('an analyst cannot approve or reject an override', async () => {
      await request(app.getHttpServer()).post('/override-proposals/OP1/approve').set(as('U-a1')).send({}).expect(403);
      await request(app.getHttpServer()).post('/override-proposals/OP1/reject').set(as('U-a1')).send({ note: 'long enough note' }).expect(403);
      expect(overrides.approve).not.toHaveBeenCalled();
      expect(overrides.reject).not.toHaveBeenCalled();
    });

    it('a credit manager cannot propose an override', async () => {
      await request(app.getHttpServer())
        .post('/decisions/D1/override-proposals')
        .set(as('U-m1'))
        .send({ proposedOutcome: 'APPROVE', justification: 'manager trying to be the maker' })
        .expect(403);
    });

    it('a viewer cannot create, activate or simulate policy, but can read the dashboard', async () => {
      await request(app.getHttpServer()).post('/policy').set(as('U-v1')).send({ version: 'v9', product: 'PL', rules: [] }).expect(403);
      await request(app.getHttpServer()).post('/policy/v9/activate').set(as('U-v1')).expect(403);
      await request(app.getHttpServer()).post('/policy/simulate').set(as('U-v1')).send({ product: 'PL', rules: [] }).expect(403);
      expect(policy.createDraft).not.toHaveBeenCalled();
      decisions.stats.mockResolvedValue({});
      await request(app.getHttpServer()).get('/decisions/stats').set(as('U-v1')).expect(200);
    });

    it('a policy admin can draft but cannot activate their own (or any) draft', async () => {
      policy.createDraft.mockResolvedValue({ version: 'v9' });
      await request(app.getHttpServer()).post('/policy').set(as('U-p1')).send({ version: 'v9', product: 'PL', rules: [] }).expect(201);
      expect(policy.createDraft).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'U-p1' }));
      await request(app.getHttpServer()).post('/policy/v9/activate').set(as('U-p1')).expect(403);
    });

    it('authorizes on the role stored for the user, not the role claimed in the token', async () => {
      const inflated = jwt.sign({ sub: 'U-v1', username: 'viewer1', role: 'CREDIT_MANAGER' }, { secret: jwtAccessSecret() });
      await request(app.getHttpServer()).post('/override-proposals/OP1/approve').set('Authorization', `Bearer ${inflated}`).send({}).expect(403);
    });
  });

  describe('intake rate limit', () => {
    afterEach(() => {
      delete process.env.INTAKE_RATE_LIMIT_EXEMPT_LOOPBACK;
    });

    it('returns 429 once a client exceeds the per-minute limit', async () => {
      process.env.INTAKE_RATE_LIMIT_EXEMPT_LOOPBACK = 'false'; // supertest connects over loopback
      applications.submit.mockResolvedValue({ decision: { outcome: 'APPROVE' } });
      const statuses: number[] = [];
      for (let i = 0; i < INTAKE_RATE_LIMIT_PER_MINUTE + 1; i++) {
        statuses.push((await request(app.getHttpServer()).post('/applications').send(validApplication)).status);
      }
      expect(statuses.slice(0, -1).every((s) => s === 201)).toBe(true);
      expect(statuses.at(-1)).toBe(429);
    });
  });

  describe('demo mode', () => {
    afterEach(() => {
      delete process.env.DEMO_MODE;
    });

    it('is off by default: no demo users advertised, demo-login is a 404', async () => {
      const res = await request(app.getHttpServer()).get('/auth/demo').expect(200);
      expect(res.body).toEqual({ enabled: false, users: [] });
      await request(app.getHttpServer()).post('/auth/demo-login').send({ username: 'analyst1' }).expect(404);
      expect(auth.issueTokens).not.toHaveBeenCalled();
    });

    it('when on, signs in as a switcher account without a password and sets the refresh cookie', async () => {
      process.env.DEMO_MODE = 'true';
      const listed = await request(app.getHttpServer()).get('/auth/demo').expect(200);
      expect(listed.body.users.map((u: { label: string }) => u.label)).toEqual(['Analyst A', 'Analyst B', 'Credit Manager', 'Policy Admin']);

      const res = await request(app.getHttpServer()).post('/auth/demo-login').send({ username: 'manager1' }).expect(200);
      expect(res.body.user).toEqual(expect.objectContaining({ username: 'manager1', role: 'CREDIT_MANAGER' }));
      expect(res.headers['set-cookie']?.[0]).toMatch(/HttpOnly/);
    });

    it('when on, still refuses accounts that are not on the switcher', async () => {
      process.env.DEMO_MODE = 'true';
      await request(app.getHttpServer()).post('/auth/demo-login').send({ username: 'viewer1' }).expect(401);
      await request(app.getHttpServer()).post('/auth/demo-login').send({ username: 'someone-real' }).expect(401);
      expect(auth.issueTokens).not.toHaveBeenCalled();
    });
  });

  describe('identities come from the JWT, never the body', () => {
    it('rejects a proposal body that tries to name the proposer', async () => {
      await request(app.getHttpServer())
        .post('/decisions/D1/override-proposals')
        .set(as('U-a1'))
        .send({ proposedOutcome: 'APPROVE', justification: 'verified income manually', proposedBy: 'U-someone-else' })
        .expect(400);
      expect(overrides.propose).not.toHaveBeenCalled();
    });

    it('rejects an approval body that tries to name the approver', async () => {
      await request(app.getHttpServer()).post('/override-proposals/OP1/approve').set(as('U-m1')).send({ approvedBy: 'U-m2' }).expect(400);
      expect(overrides.approve).not.toHaveBeenCalled();
    });

    it('rejects policy bodies carrying createdBy / approvedBy', async () => {
      await request(app.getHttpServer())
        .post('/policy')
        .set(as('U-p1'))
        .send({ version: 'v9', product: 'PL', rules: [], createdBy: 'U-m1' })
        .expect(400);
      await request(app.getHttpServer()).post('/policy/v9/activate').set(as('U-m1')).send({ approvedBy: 'U-x' }).expect(400);
      expect(policy.createDraft).not.toHaveBeenCalled();
      expect(policy.activate).not.toHaveBeenCalled();
    });

    it('passes the authenticated analyst to the service as the proposer', async () => {
      overrides.propose.mockResolvedValue({ id: 'OP1' });
      await request(app.getHttpServer())
        .post('/decisions/D1/override-proposals')
        .set(as('U-a1'))
        .send({ proposedOutcome: 'APPROVE', justification: 'verified income manually' })
        .expect(201);
      expect(overrides.propose).toHaveBeenCalledWith('D1', expect.objectContaining({ id: 'U-a1', role: 'ANALYST' }), expect.anything());
    });

    it('passes the authenticated manager to the service as the approver', async () => {
      overrides.approve.mockResolvedValue({ id: 'OP1', status: 'APPROVED' });
      await request(app.getHttpServer()).post('/override-proposals/OP1/approve').set(as('U-m1')).send({ note: 'ok' }).expect(200);
      expect(overrides.approve).toHaveBeenCalledWith('OP1', expect.objectContaining({ id: 'U-m1' }), { note: 'ok' });
    });
  });
});
