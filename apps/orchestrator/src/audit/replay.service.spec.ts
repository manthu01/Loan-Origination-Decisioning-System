import { ReplayService } from './replay.service';

function setup(decisionOverrides: Record<string, unknown>) {
  const decision = {
    id: 'D1',
    applicationId: 'A1',
    outcome: 'REFER',
    score: 540,
    riskGrade: 'C2',
    reasonCodes: ['R204'],
    approvedAmount: null,
    interestRate: null,
    overrideProposedById: null,
    overriddenById: null,
    createdAt: new Date('2026-06-15'),
    application: {
      payload: {
        applicant: { dob: '1990-01-01', monthlyIncome: 50000, obligations: 5000 },
        application: { tenureMonths: 36, estimatedEmi: 9000 },
      },
    },
    policyVersion: { version: 'v1', product: 'PL', rules: [] },
    modelVersion: { name: 'scorecard-v1.2' },
    ...decisionOverrides,
  };
  const prisma = {
    decision: { findUnique: jest.fn().mockResolvedValue(decision) },
    decisionEvent: {
      findFirst: jest.fn().mockResolvedValue({ output: JSON.stringify({ tradelines: 2 }) }),
      findMany: jest.fn().mockResolvedValue([
        { input: JSON.stringify({ decisionId: 'D1', previousOutcome: 'REFER', approvedById: 'U-m1' }) },
      ]),
    },
  };
  const rulesEngine = { evaluate: jest.fn().mockReturnValue({ outcome: 'REFER', reasonCodes: ['R204'] }) };
  const scoringClient = { score: jest.fn().mockResolvedValue({ score: 540, riskGrade: 'C2', reasonCodes: [] }) };
  const service = new ReplayService(prisma as any, rulesEngine as any, scoringClient as any, { price: jest.fn() } as any);
  return { service, prisma };
}

describe('ReplayService', () => {
  it('compares an overridden decision against the pipeline outcome recorded in its OVERRIDE event', async () => {
    const { service } = setup({ outcome: 'APPROVE', overrideProposedById: 'U-a1', overriddenById: 'U-m1' });

    const result = await service.replay('D1');

    expect(result.differences.find((d) => d.field === 'outcome')).toBeUndefined();
    expect(result.override).toEqual({ pipelineOutcome: 'REFER', overriddenOutcome: 'APPROVE', proposedById: 'U-a1', approvedById: 'U-m1' });
  });

  it('still reports a real outcome divergence on a decision that was never overridden', async () => {
    const { service, prisma } = setup({ outcome: 'APPROVE' });

    const result = await service.replay('D1');

    expect(result.differences).toContainEqual({ field: 'outcome', original: 'APPROVE', replayed: 'REFER' });
    expect(result.override).toBeNull();
    expect(prisma.decisionEvent.findMany).not.toHaveBeenCalled();
  });
});
