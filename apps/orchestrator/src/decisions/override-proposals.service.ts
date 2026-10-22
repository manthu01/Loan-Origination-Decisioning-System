import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { OverrideProposalStatus, Prisma } from '@prisma/client';
import { AuthUser } from '../auth/auth.types';
import { HashChainService } from '../common/hash-chain.service';
import { PrismaService } from '../common/prisma.service';
import { ProposeOverrideDto, ReviewOverrideDto } from './dto/override-proposal.dto';

const PROPOSAL_INCLUDE = {
  proposedBy: { select: { id: true, username: true, displayName: true } },
  reviewedBy: { select: { id: true, username: true, displayName: true } },
} satisfies Prisma.OverrideProposalInclude;

/**
 * Maker-checker for manual overrides as two separate requests by two authenticated
 * users. An ANALYST proposes; a CREDIT_MANAGER who is not the proposer approves or
 * rejects. Every identity comes from the caller's JWT (the controller passes the
 * authenticated user in), and every step writes its own hash-chained audit event.
 */
@Injectable()
export class OverrideProposalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hashChain: HashChainService,
  ) {}

  async propose(decisionId: string, proposer: AuthUser, dto: ProposeOverrideDto) {
    const decision = await this.prisma.decision.findUnique({ where: { id: decisionId } });
    if (!decision) throw new NotFoundException(`decision ${decisionId} not found`);
    if (decision.outcome !== 'REFER') {
      throw new BadRequestException(`only a REFER decision can be manually overridden (this one is ${decision.outcome})`);
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const proposal = await tx.overrideProposal.create({
          data: {
            decisionId,
            proposedOutcome: dto.proposedOutcome,
            justification: dto.justification,
            proposedById: proposer.id,
          },
          include: PROPOSAL_INCLUDE,
        });

        await this.hashChain.appendEvent(tx, {
          applicationId: decision.applicationId,
          stage: 'OVERRIDE_PROPOSED',
          input: { proposalId: proposal.id, decisionId, previousOutcome: decision.outcome, proposedById: proposer.id, proposedByUsername: proposer.username },
          output: { proposedOutcome: dto.proposedOutcome, justification: dto.justification },
          durationMs: 0,
        });

        return proposal;
      });
    } catch (err) {
      // OverrideProposal_one_pending_per_decision (partial unique index)
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('this decision already has a pending override proposal');
      }
      throw err;
    }
  }

  async approve(proposalId: string, approver: AuthUser, dto: ReviewOverrideDto) {
    const proposal = await this.loadPendingForReview(proposalId, approver);

    return this.prisma.$transaction(async (tx) => {
      await this.claim(tx, proposalId, 'APPROVED', approver, dto.note);

      const decision = await tx.decision.findUniqueOrThrow({ where: { id: proposal.decisionId } });
      if (decision.outcome !== 'REFER') {
        throw new ConflictException(`decision is no longer REFER (now ${decision.outcome})`);
      }

      await tx.decision.update({
        where: { id: decision.id },
        data: {
          outcome: proposal.proposedOutcome,
          overrideProposedById: proposal.proposedById,
          overriddenById: approver.id,
          overrideJustification: proposal.justification,
        },
      });

      await this.hashChain.appendEvent(tx, {
        applicationId: decision.applicationId,
        stage: 'OVERRIDE',
        input: {
          proposalId,
          decisionId: decision.id,
          previousOutcome: decision.outcome,
          proposedById: proposal.proposedById,
          approvedById: approver.id,
          approvedByUsername: approver.username,
        },
        output: { newOutcome: proposal.proposedOutcome, justification: proposal.justification, note: dto.note ?? null },
        durationMs: 0,
      });

      await tx.application.update({ where: { id: decision.applicationId }, data: { status: 'DECIDED' } });

      return tx.overrideProposal.findUniqueOrThrow({ where: { id: proposalId }, include: PROPOSAL_INCLUDE });
    });
  }

  async reject(proposalId: string, reviewer: AuthUser, dto: ReviewOverrideDto) {
    if (!dto.note || dto.note.trim().length < 10) {
      throw new BadRequestException('a rejection needs a note of at least 10 characters explaining why');
    }
    const proposal = await this.loadPendingForReview(proposalId, reviewer);

    return this.prisma.$transaction(async (tx) => {
      await this.claim(tx, proposalId, 'REJECTED', reviewer, dto.note);

      const decision = await tx.decision.findUniqueOrThrow({ where: { id: proposal.decisionId } });
      await this.hashChain.appendEvent(tx, {
        applicationId: decision.applicationId,
        stage: 'OVERRIDE_REJECTED',
        input: {
          proposalId,
          decisionId: decision.id,
          proposedById: proposal.proposedById,
          rejectedById: reviewer.id,
          rejectedByUsername: reviewer.username,
        },
        output: { proposedOutcome: proposal.proposedOutcome, note: dto.note },
        durationMs: 0,
      });

      return tx.overrideProposal.findUniqueOrThrow({ where: { id: proposalId }, include: PROPOSAL_INCLUDE });
    });
  }

  list(filters: { status?: OverrideProposalStatus; decisionId?: string }) {
    return this.prisma.overrideProposal.findMany({
      where: { ...(filters.status ? { status: filters.status } : {}), ...(filters.decisionId ? { decisionId: filters.decisionId } : {}) },
      include: {
        ...PROPOSAL_INCLUDE,
        decision: {
          select: {
            id: true,
            applicationId: true,
            outcome: true,
            score: true,
            riskGrade: true,
            reasonCodes: true,
            application: { select: { product: true, requestedAmount: true, applicant: { select: { fullName: true } } } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  private async loadPendingForReview(proposalId: string, reviewer: AuthUser) {
    const proposal = await this.prisma.overrideProposal.findUnique({ where: { id: proposalId } });
    if (!proposal) throw new NotFoundException(`override proposal ${proposalId} not found`);
    if (proposal.proposedById === reviewer.id) {
      throw new ForbiddenException('maker-checker violation: the user who proposed an override cannot also review it');
    }
    if (proposal.status !== 'PENDING') {
      throw new ConflictException(`override proposal ${proposalId} is already ${proposal.status}`);
    }
    return proposal;
  }

  /** Atomically moves PENDING -> APPROVED/REJECTED. Two managers reviewing the same
   * proposal at once: exactly one UPDATE matches `status: PENDING`, the other gets 409. */
  private async claim(tx: Prisma.TransactionClient, proposalId: string, status: 'APPROVED' | 'REJECTED', reviewer: AuthUser, note?: string) {
    const { count } = await tx.overrideProposal.updateMany({
      where: { id: proposalId, status: 'PENDING' },
      data: { status, reviewedById: reviewer.id, reviewNote: note ?? null, reviewedAt: new Date() },
    });
    if (count === 0) throw new ConflictException(`override proposal ${proposalId} was already reviewed`);
  }
}
