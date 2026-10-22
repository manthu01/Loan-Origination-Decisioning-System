-- Real maker-checker: authenticated users with roles, refresh-token sessions, and
-- override proposals as their own two-step record. Governance actions (override
-- proposals/reviews, policy draft/activate/reject) all land on the existing hash chain.

-- AlterEnum: new audit stages and a terminal state for rejected policy drafts
ALTER TYPE "PipelineStage" ADD VALUE 'OVERRIDE_PROPOSED';
ALTER TYPE "PipelineStage" ADD VALUE 'OVERRIDE_REJECTED';
ALTER TYPE "PipelineStage" ADD VALUE 'POLICY_DRAFTED';
ALTER TYPE "PipelineStage" ADD VALUE 'POLICY_ACTIVATED';
ALTER TYPE "PipelineStage" ADD VALUE 'POLICY_REJECTED';
ALTER TYPE "PolicyStatus" ADD VALUE 'REJECTED';

CREATE TYPE "OverrideProposalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- The original User table was a placeholder nothing ever wrote to; replace it outright
-- rather than migrating rows that don't exist.
DROP TABLE "User";
DROP TYPE "UserRole";
CREATE TYPE "UserRole" AS ENUM ('ANALYST', 'CREDIT_MANAGER', 'POLICY_ADMIN', 'VIEWER');

CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- Policy events have no application, so DecisionEvent.applicationId becomes nullable.
-- The FK becomes RESTRICT: an application with audit events can never be deleted.
ALTER TABLE "DecisionEvent" DROP CONSTRAINT "DecisionEvent_applicationId_fkey";
ALTER TABLE "DecisionEvent" ALTER COLUMN "applicationId" DROP NOT NULL;
ALTER TABLE "DecisionEvent" ADD CONSTRAINT "DecisionEvent_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PolicyVersion" ADD COLUMN "rejectedBy" TEXT,
ADD COLUMN "rejectionReason" TEXT;

CREATE TABLE "RefreshToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RefreshToken_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "RefreshToken_tokenHash_key" ON "RefreshToken"("tokenHash");
CREATE INDEX "RefreshToken_userId_idx" ON "RefreshToken"("userId");
ALTER TABLE "RefreshToken" ADD CONSTRAINT "RefreshToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "OverrideProposal" (
    "id" TEXT NOT NULL,
    "decisionId" TEXT NOT NULL,
    "proposedOutcome" "DecisionOutcome" NOT NULL,
    "justification" TEXT NOT NULL,
    "status" "OverrideProposalStatus" NOT NULL DEFAULT 'PENDING',
    "proposedById" TEXT NOT NULL,
    "reviewedById" TEXT,
    "reviewNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),

    CONSTRAINT "OverrideProposal_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "OverrideProposal_decisionId_idx" ON "OverrideProposal"("decisionId");
CREATE INDEX "OverrideProposal_status_idx" ON "OverrideProposal"("status");
ALTER TABLE "OverrideProposal" ADD CONSTRAINT "OverrideProposal_decisionId_fkey" FOREIGN KEY ("decisionId") REFERENCES "Decision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OverrideProposal" ADD CONSTRAINT "OverrideProposal_proposedById_fkey" FOREIGN KEY ("proposedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OverrideProposal" ADD CONSTRAINT "OverrideProposal_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- At most one PENDING proposal per decision -- Prisma can't express a partial unique
-- index, so it lives only here. Two analysts racing to propose on the same case get a
-- unique violation instead of two competing proposals.
CREATE UNIQUE INDEX "OverrideProposal_one_pending_per_decision" ON "OverrideProposal"("decisionId") WHERE "status" = 'PENDING';
