import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { AuthUser } from '../auth/auth.types';
import { RulesEngineService } from '../common/rules-engine.service';
import { RuleDefinition } from '../common/rules-engine.types';
import { PolicyService } from './policy.service';

function makePrismaMock() {
  return {
    policyVersion: {
      findUnique: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
      update: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    application: { findMany: jest.fn() },
    $transaction: jest.fn(async (fn: any) => fn({ policyVersion: (undefined as any) })),
  };
}

function makeHashChainMock() {
  return { appendEvent: jest.fn().mockResolvedValue(undefined) };
}

function makeTx(overrides: Record<string, jest.Mock> = {}) {
  return {
    policyVersion: {
      create: jest.fn(),
      findMany: jest.fn().mockResolvedValue([{ version: 'v1' }]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn(),
      ...overrides,
    },
  };
}

const validRule: RuleDefinition = {
  id: 'AGE_MIN',
  priority: 10,
  expr: 'applicant.age >= 21',
  onFail: 'DECLINE',
  reason: 'R101',
};

const alice: AuthUser = { id: 'U-alice', username: 'policy1', displayName: 'Alice', role: 'POLICY_ADMIN' };
const bob: AuthUser = { id: 'U-bob', username: 'manager1', displayName: 'Bob', role: 'CREDIT_MANAGER' };

describe('PolicyService', () => {
  let prisma: ReturnType<typeof makePrismaMock>;
  let hashChain: ReturnType<typeof makeHashChainMock>;
  let service: PolicyService;

  beforeEach(() => {
    prisma = makePrismaMock();
    hashChain = makeHashChainMock();
    service = new PolicyService(prisma as any, new RulesEngineService(), hashChain as any);
  });

  describe('createDraft', () => {
    it('rejects a policy whose rule expression does not parse', async () => {
      await expect(
        service.createDraft({ version: 'v1', product: 'PL', rules: [{ ...validRule, expr: 'applicant.age >=>' }] }, alice),
      ).rejects.toThrow();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects creating a version that already exists', async () => {
      prisma.policyVersion.findUnique.mockResolvedValue({ version: 'v1' });
      await expect(service.createDraft({ version: 'v1', product: 'PL', rules: [validRule] }, alice)).rejects.toThrow(ConflictException);
    });

    it('creates a DRAFT authored by the authenticated user and audits it on the hash chain', async () => {
      prisma.policyVersion.findUnique.mockResolvedValue(null);
      const tx = makeTx({ create: jest.fn().mockResolvedValue({ id: 'P1', version: 'v1', product: 'PL', status: 'DRAFT' }) });
      prisma.$transaction.mockImplementation(async (fn: any) => fn(tx));

      const result = await service.createDraft({ version: 'v1', product: 'PL', rules: [validRule] }, alice);

      expect(tx.policyVersion.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: 'DRAFT', createdBy: 'U-alice' }) }),
      );
      expect(hashChain.appendEvent).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({ applicationId: null, stage: 'POLICY_DRAFTED', input: expect.objectContaining({ createdById: 'U-alice' }) }),
      );
      expect(result.status).toBe('DRAFT');
    });
  });

  describe('activate (maker-checker)', () => {
    const draft = { id: 'P2', version: 'v2', status: 'DRAFT', createdBy: 'U-alice', product: 'PL' };

    it('rejects activation by the same user who created the draft', async () => {
      prisma.policyVersion.findUnique.mockResolvedValue(draft);
      await expect(service.activate('v2', { ...bob, id: 'U-alice' })).rejects.toThrow(ForbiddenException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects activating a version that is not in DRAFT status', async () => {
      prisma.policyVersion.findUnique.mockResolvedValue({ ...draft, status: 'ACTIVE' });
      await expect(service.activate('v2', bob)).rejects.toThrow(ConflictException);
    });

    it('rejects activating a version that does not exist', async () => {
      prisma.policyVersion.findUnique.mockResolvedValue(null);
      await expect(service.activate('missing', bob)).rejects.toThrow(NotFoundException);
    });

    it('rejects when another reviewer already claimed the draft (lost race)', async () => {
      prisma.policyVersion.findUnique.mockResolvedValue(draft);
      const tx = makeTx({ updateMany: jest.fn().mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 }) });
      prisma.$transaction.mockImplementation(async (fn: any) => fn(tx));
      await expect(service.activate('v2', bob)).rejects.toThrow(ConflictException);
      expect(hashChain.appendEvent).not.toHaveBeenCalled();
    });

    it('activates when a different user approves a DRAFT, retiring the prior ACTIVE policy, and audits the approver id', async () => {
      prisma.policyVersion.findUnique.mockResolvedValue(draft);
      const tx = makeTx({ findUniqueOrThrow: jest.fn().mockResolvedValue({ version: 'v2', status: 'ACTIVE', approvedBy: 'U-bob' }) });
      prisma.$transaction.mockImplementation(async (fn: any) => fn(tx));

      const result = await service.activate('v2', bob);

      expect(tx.policyVersion.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { product: 'PL', status: 'ACTIVE' } }));
      expect(tx.policyVersion.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { version: 'v2', status: 'DRAFT' }, data: expect.objectContaining({ approvedBy: 'U-bob' }) }),
      );
      expect(hashChain.appendEvent).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          applicationId: null,
          stage: 'POLICY_ACTIVATED',
          input: expect.objectContaining({ createdById: 'U-alice', approvedById: 'U-bob' }),
          output: { retiredVersions: ['v1'] },
        }),
      );
      expect(result.status).toBe('ACTIVE');
    });
  });

  describe('reject (maker-checker)', () => {
    const draft = { id: 'P2', version: 'v2', status: 'DRAFT', createdBy: 'U-alice', product: 'PL' };

    it('rejects a rejection by the draft author', async () => {
      prisma.policyVersion.findUnique.mockResolvedValue(draft);
      await expect(service.reject('v2', { ...bob, id: 'U-alice' }, 'not calibrated yet')).rejects.toThrow(ForbiddenException);
    });

    it('marks the draft REJECTED with the reviewer id and audits it', async () => {
      prisma.policyVersion.findUnique.mockResolvedValue(draft);
      const tx = makeTx({ findUniqueOrThrow: jest.fn().mockResolvedValue({ version: 'v2', status: 'REJECTED' }) });
      prisma.$transaction.mockImplementation(async (fn: any) => fn(tx));

      await service.reject('v2', bob, 'score floor is unreachable');

      expect(tx.policyVersion.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: 'REJECTED', rejectedBy: 'U-bob' }) }),
      );
      expect(hashChain.appendEvent).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({ stage: 'POLICY_REJECTED', input: expect.objectContaining({ rejectedById: 'U-bob' }) }),
      );
    });
  });

  describe('getSimulationRecords', () => {
    it('derives applicant.age from dob (stored payload only has dob, not age) so AGE_* rules work on replay', async () => {
      const decisionCreatedAt = new Date('2026-06-15');
      prisma.application.findMany.mockResolvedValue([
        {
          id: 'APP1',
          payload: {
            applicant: { dob: '2000-06-15', monthlyIncome: 50000, obligations: 5000 },
            application: { estimatedEmi: 8000 },
          },
          decisions: [{ outcome: 'APPROVE', score: 650, probabilityOfDefault: 0.03, createdAt: decisionCreatedAt }],
          events: [{ output: JSON.stringify({ tradelines: 2 }) }],
        },
      ]);

      const records = await service.getSimulationRecords('PL', 10);

      expect(records).toHaveLength(1);
      expect((records[0].context.applicant as any).age).toBe(26); // 2000-06-15 -> 2026-06-15
    });

    it('skips applications missing a decision or a BUREAU event', async () => {
      prisma.application.findMany.mockResolvedValue([
        { id: 'APP1', payload: {}, decisions: [], events: [{ output: '{}' }] },
        { id: 'APP2', payload: {}, decisions: [{ outcome: 'APPROVE', score: 600, probabilityOfDefault: 0.05, createdAt: new Date() }], events: [] },
      ]);

      const records = await service.getSimulationRecords('PL', 10);

      expect(records).toHaveLength(0);
    });
  });
});
