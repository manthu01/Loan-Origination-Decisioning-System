import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../auth/auth.types';
import { OverrideProposalsService } from './override-proposals.service';

const analystA: AuthUser = { id: 'U-a1', username: 'analyst1', displayName: 'Analyst A', role: 'ANALYST' };
const manager: AuthUser = { id: 'U-m1', username: 'manager1', displayName: 'Credit Manager', role: 'CREDIT_MANAGER' };

const pendingProposal = {
  id: 'OP1',
  decisionId: 'D1',
  proposedOutcome: 'APPROVE',
  justification: 'verified income manually via payslip',
  status: 'PENDING',
  proposedById: 'U-a1',
};

function makeTx() {
  return {
    overrideProposal: {
      create: jest.fn().mockResolvedValue({ id: 'OP1' }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'OP1' }),
    },
    decision: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'D1', outcome: 'REFER', applicationId: 'A1' }),
      update: jest.fn(),
    },
    application: { update: jest.fn() },
  };
}

function setup() {
  const tx = makeTx();
  const prisma = {
    decision: { findUnique: jest.fn() },
    overrideProposal: { findUnique: jest.fn(), findMany: jest.fn() },
    $transaction: jest.fn(async (fn: any) => fn(tx)),
  };
  const hashChain = { appendEvent: jest.fn().mockResolvedValue(undefined) };
  const service = new OverrideProposalsService(prisma as any, hashChain as any);
  return { tx, prisma, hashChain, service };
}

const proposeDto = { proposedOutcome: 'APPROVE' as const, justification: 'verified income manually via payslip' };

describe('OverrideProposalsService.propose', () => {
  it('rejects when the decision does not exist', async () => {
    const { prisma, service } = setup();
    prisma.decision.findUnique.mockResolvedValue(null);
    await expect(service.propose('missing', analystA, proposeDto)).rejects.toThrow(NotFoundException);
  });

  it('rejects proposing on a decision that is not REFER', async () => {
    const { prisma, service } = setup();
    prisma.decision.findUnique.mockResolvedValue({ id: 'D1', outcome: 'DECLINE', applicationId: 'A1' });
    await expect(service.propose('D1', analystA, proposeDto)).rejects.toThrow(BadRequestException);
  });

  it('records the proposer from the authenticated user and writes an OVERRIDE_PROPOSED audit event', async () => {
    const { prisma, tx, hashChain, service } = setup();
    prisma.decision.findUnique.mockResolvedValue({ id: 'D1', outcome: 'REFER', applicationId: 'A1' });

    await service.propose('D1', analystA, proposeDto);

    expect(tx.overrideProposal.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ decisionId: 'D1', proposedById: 'U-a1', proposedOutcome: 'APPROVE' }) }),
    );
    expect(hashChain.appendEvent).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ applicationId: 'A1', stage: 'OVERRIDE_PROPOSED', input: expect.objectContaining({ proposedById: 'U-a1' }) }),
    );
  });

  it('maps the one-pending-per-decision unique violation to 409', async () => {
    const { prisma, tx, service } = setup();
    prisma.decision.findUnique.mockResolvedValue({ id: 'D1', outcome: 'REFER', applicationId: 'A1' });
    tx.overrideProposal.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'test' }),
    );
    await expect(service.propose('D1', analystA, proposeDto)).rejects.toThrow(ConflictException);
  });
});

describe('OverrideProposalsService.approve', () => {
  it('rejects when the approver is the proposer, before touching anything', async () => {
    const { prisma, service } = setup();
    prisma.overrideProposal.findUnique.mockResolvedValue(pendingProposal);
    // same id, even if somehow holding the manager role
    await expect(service.approve('OP1', { ...manager, id: 'U-a1' }, {})).rejects.toThrow(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects approving a proposal that is not PENDING', async () => {
    const { prisma, service } = setup();
    prisma.overrideProposal.findUnique.mockResolvedValue({ ...pendingProposal, status: 'REJECTED' });
    await expect(service.approve('OP1', manager, {})).rejects.toThrow(ConflictException);
  });

  it('rejects when another manager reviewed it first (lost race on the PENDING claim)', async () => {
    const { prisma, tx, hashChain, service } = setup();
    prisma.overrideProposal.findUnique.mockResolvedValue(pendingProposal);
    tx.overrideProposal.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.approve('OP1', manager, {})).rejects.toThrow(ConflictException);
    expect(tx.decision.update).not.toHaveBeenCalled();
    expect(hashChain.appendEvent).not.toHaveBeenCalled();
  });

  it('applies the override with both real user ids and audits it as OVERRIDE', async () => {
    const { prisma, tx, hashChain, service } = setup();
    prisma.overrideProposal.findUnique.mockResolvedValue(pendingProposal);

    await service.approve('OP1', manager, { note: 'payslip checks out' });

    expect(tx.overrideProposal.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'OP1', status: 'PENDING' }, data: expect.objectContaining({ status: 'APPROVED', reviewedById: 'U-m1' }) }),
    );
    expect(tx.decision.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'D1' },
        data: expect.objectContaining({ outcome: 'APPROVE', overrideProposedById: 'U-a1', overriddenById: 'U-m1' }),
      }),
    );
    expect(hashChain.appendEvent).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        applicationId: 'A1',
        stage: 'OVERRIDE',
        input: expect.objectContaining({ proposedById: 'U-a1', approvedById: 'U-m1' }),
      }),
    );
    expect(tx.application.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'A1' }, data: { status: 'DECIDED' } }));
  });
});

describe('OverrideProposalsService.reject', () => {
  it('requires a note explaining the rejection', async () => {
    const { service } = setup();
    await expect(service.reject('OP1', manager, { note: 'no' })).rejects.toThrow(BadRequestException);
  });

  it('rejects when the reviewer is the proposer', async () => {
    const { prisma, service } = setup();
    prisma.overrideProposal.findUnique.mockResolvedValue(pendingProposal);
    await expect(service.reject('OP1', { ...manager, id: 'U-a1' }, { note: 'withdrawing my own proposal' })).rejects.toThrow(ForbiddenException);
  });

  it('marks it REJECTED with the reviewer id, leaves the decision alone, and audits it', async () => {
    const { prisma, tx, hashChain, service } = setup();
    prisma.overrideProposal.findUnique.mockResolvedValue(pendingProposal);

    await service.reject('OP1', manager, { note: 'payslip does not match bank statement' });

    expect(tx.overrideProposal.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'REJECTED', reviewedById: 'U-m1' }) }),
    );
    expect(tx.decision.update).not.toHaveBeenCalled();
    expect(hashChain.appendEvent).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ stage: 'OVERRIDE_REJECTED', input: expect.objectContaining({ proposedById: 'U-a1', rejectedById: 'U-m1' }) }),
    );
  });
});
