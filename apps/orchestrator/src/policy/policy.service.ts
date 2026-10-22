import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthUser } from '../auth/auth.types';
import { HashChainService } from '../common/hash-chain.service';
import { PrismaService } from '../common/prisma.service';
import { deriveAge } from '../common/date';
import { RawApplicationPayload } from '../common/domain.types';
import { RulesEngineService } from '../common/rules-engine.service';
import { PolicyDocument, RuleEvaluationContext } from '../common/rules-engine.types';
import { CreatePolicyDto } from './dto/create-policy.dto';
import { SimulationRecord } from './policy.types';

/**
 * Policy is versioned data, not code -- see docs/design-doc.md. A DRAFT is created by one
 * authenticated user (a POLICY_ADMIN) and only activated or rejected by a different one (a
 * CREDIT_MANAGER) -- maker-checker, enforced here on user ids from the JWT, never on
 * names from a request body. Each step is a hash-chained audit event.
 */
@Injectable()
export class PolicyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rulesEngine: RulesEngineService,
    private readonly hashChain: HashChainService,
  ) {}

  async createDraft(dto: CreatePolicyDto, author: AuthUser) {
    const policyDoc: PolicyDocument = { policyVersion: dto.version, product: dto.product, rules: dto.rules };
    this.rulesEngine.validate(policyDoc);

    const existing = await this.prisma.policyVersion.findUnique({ where: { version: dto.version } });
    if (existing) {
      throw new ConflictException(`policy version ${dto.version} already exists`);
    }

    return this.prisma.$transaction(async (tx) => {
      const draft = await tx.policyVersion.create({
        data: {
          version: dto.version,
          product: dto.product,
          rules: dto.rules as any,
          status: 'DRAFT',
          createdBy: author.id,
        },
      });
      await this.hashChain.appendEvent(tx, {
        applicationId: null,
        stage: 'POLICY_DRAFTED',
        input: { policyVersionId: draft.id, version: draft.version, product: draft.product, createdById: author.id, createdByUsername: author.username },
        output: { rules: dto.rules },
        durationMs: 0,
      });
      return draft;
    });
  }

  async activate(version: string, approver: AuthUser) {
    const draft = await this.loadDraftForReview(version, approver, 'approve');

    return this.prisma.$transaction(async (tx) => {
      const retiring = await tx.policyVersion.findMany({ where: { product: draft.product, status: 'ACTIVE' }, select: { version: true } });
      await tx.policyVersion.updateMany({
        where: { product: draft.product, status: 'ACTIVE' },
        data: { status: 'RETIRED', retiredAt: new Date() },
      });
      // conditional on still being DRAFT, so two managers activating at once can't both win
      const { count } = await tx.policyVersion.updateMany({
        where: { version, status: 'DRAFT' },
        data: { status: 'ACTIVE', approvedBy: approver.id, activatedAt: new Date() },
      });
      if (count === 0) throw new ConflictException(`policy version ${version} was already reviewed`);

      await this.hashChain.appendEvent(tx, {
        applicationId: null,
        stage: 'POLICY_ACTIVATED',
        input: { policyVersionId: draft.id, version, product: draft.product, createdById: draft.createdBy, approvedById: approver.id, approvedByUsername: approver.username },
        output: { retiredVersions: retiring.map((p) => p.version) },
        durationMs: 0,
      });
      return tx.policyVersion.findUniqueOrThrow({ where: { version } });
    });
  }

  async reject(version: string, reviewer: AuthUser, reason: string) {
    const draft = await this.loadDraftForReview(version, reviewer, 'reject');

    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.policyVersion.updateMany({
        where: { version, status: 'DRAFT' },
        data: { status: 'REJECTED', rejectedBy: reviewer.id, rejectionReason: reason },
      });
      if (count === 0) throw new ConflictException(`policy version ${version} was already reviewed`);

      await this.hashChain.appendEvent(tx, {
        applicationId: null,
        stage: 'POLICY_REJECTED',
        input: { policyVersionId: draft.id, version, product: draft.product, createdById: draft.createdBy, rejectedById: reviewer.id, rejectedByUsername: reviewer.username },
        output: { reason },
        durationMs: 0,
      });
      return tx.policyVersion.findUniqueOrThrow({ where: { version } });
    });
  }

  private async loadDraftForReview(version: string, reviewer: AuthUser, action: 'approve' | 'reject') {
    const draft = await this.prisma.policyVersion.findUnique({ where: { version } });
    if (!draft) throw new NotFoundException(`policy version ${version} not found`);
    if (draft.status !== 'DRAFT') {
      throw new ConflictException(`policy version ${version} is ${draft.status}, only a DRAFT can be reviewed`);
    }
    if (draft.createdBy === reviewer.id) {
      throw new ForbiddenException(`maker-checker violation: the user who created a draft policy cannot also ${action} it`);
    }
    return draft;
  }

  async findActive(product: string) {
    const policy = await this.prisma.policyVersion.findFirst({ where: { product, status: 'ACTIVE' } });
    if (!policy) throw new NotFoundException(`no ACTIVE policy for product ${product}`);
    return policy;
  }

  async findByVersion(version: string) {
    const policy = await this.prisma.policyVersion.findUnique({ where: { version } });
    if (!policy) throw new NotFoundException(`policy version ${version} not found`);
    const [named] = await this.withUserNames([policy]);
    return named;
  }

  async list(product?: string, status?: string) {
    const policies = await this.prisma.policyVersion.findMany({
      where: { ...(product ? { product } : {}), ...(status ? { status: status as any } : {}) },
      orderBy: { createdAt: 'desc' },
    });
    return this.withUserNames(policies);
  }

  /** createdBy/approvedBy/rejectedBy hold User ids; attach display names for the console.
   * An id with no matching user (e.g. rows written before accounts existed) maps to null. */
  private async withUserNames<T extends { createdBy: string; approvedBy: string | null; rejectedBy: string | null }>(policies: T[]) {
    const ids = [...new Set(policies.flatMap((p) => [p.createdBy, p.approvedBy, p.rejectedBy]).filter((id): id is string => !!id))];
    const users = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true } }) : [];
    const name = new Map(users.map((u) => [u.id, u.displayName]));
    const lookup = (id: string | null) => (id ? name.get(id) ?? null : null);
    return policies.map((p) => ({
      ...p,
      createdByName: lookup(p.createdBy),
      approvedByName: lookup(p.approvedBy),
      rejectedByName: lookup(p.rejectedBy),
    }));
  }

  /**
   * Pulls the most recent `sampleSize` decided applications for a product as replay
   * fixtures for the simulator. Reconstructs each rule-evaluation context from the
   * application's stored payload plus its BUREAU and SCORE pipeline events -- see
   * common/domain.types.ts for the payload shapes this assumes.
   */
  async getSimulationRecords(product: string, sampleSize: number): Promise<SimulationRecord[]> {
    const applications = await this.prisma.application.findMany({
      where: { product, status: 'DECIDED' },
      take: sampleSize,
      orderBy: { createdAt: 'desc' },
      include: {
        decisions: { orderBy: { createdAt: 'desc' }, take: 1 },
        events: { where: { stage: 'BUREAU' }, orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });

    const records: SimulationRecord[] = [];
    for (const app of applications) {
      const decision = app.decisions[0];
      const bureauEvent = app.events[0];
      if (!decision || !bureauEvent) continue;

      const payload = app.payload as unknown as RawApplicationPayload;
      // payload.applicant only has dob, not the computed `age` the live pipeline derives
      // at KYC time and merges into its rule context -- reconstruct it the same way, or
      // every AGE_* rule would see `age: undefined` and fail for every replayed record.
      const applicantWithAge = { ...payload.applicant, age: deriveAge(new Date(payload.applicant.dob), decision.createdAt) };
      const context: RuleEvaluationContext = {
        applicant: applicantWithAge as unknown as Record<string, unknown>,
        application: payload.application as unknown as Record<string, unknown>,
        bureau: JSON.parse(bureauEvent.output) as Record<string, unknown>,
        score: { value: decision.score },
      };

      records.push({
        applicationId: app.id,
        context,
        currentOutcome: decision.outcome as SimulationRecord['currentOutcome'],
        probabilityOfDefault: Number(decision.probabilityOfDefault),
        score: decision.score,
      });
    }
    return records;
  }
}
