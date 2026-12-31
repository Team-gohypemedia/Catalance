-- Round 4 (D): projects and accounts in admin, real dashboard numbers.
-- Additive only: new nullable columns or columns with a DEFAULT, one new table, new indexes.
-- No existing row or value changes.

-- Projects: soft delete / cancel with a reason (7-day restore, then kept hidden; never purged) and the
-- "internal project" flag (no payment steps, left out of revenue).
ALTER TABLE "OnGoingProjects" ADD COLUMN "deletedAt" TIMESTAMP(3);
ALTER TABLE "OnGoingProjects" ADD COLUMN "deletedById" TEXT;
ALTER TABLE "OnGoingProjects" ADD COLUMN "deleteReason" TEXT;
ALTER TABLE "OnGoingProjects" ADD COLUMN "deleteKind" TEXT;
ALTER TABLE "OnGoingProjects" ADD COLUMN "statusBeforeDelete" TEXT;
ALTER TABLE "OnGoingProjects" ADD COLUMN "isInternal" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "OnGoingProjects_deletedAt_idx" ON "OnGoingProjects"("deletedAt");

-- Accounts: the "test account" flag (left out of every number) and the admin soft delete.
ALTER TABLE "User" ADD COLUMN "isTest" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN "deletedAt" TIMESTAMP(3);

-- Experts: the admin "Open to Work" switch (ON | OFF; NULL = automatic, as before).
ALTER TABLE "FreelancerProfile" ADD COLUMN "openToWorkOverride" TEXT;

-- Voided (test) payments: taken out of dashboard revenue. Project.spent is never changed.
-- No foreign keys, like project_refunds.
CREATE TABLE "project_payment_voids" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "installment" INTEGER,
    "label" TEXT,
    "amount" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "voidedById" TEXT NOT NULL,
    "voidedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undoneAt" TIMESTAMP(3),
    "undoneById" TEXT,

    CONSTRAINT "project_payment_voids_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "project_payment_voids_projectId_idx" ON "project_payment_voids"("projectId");
CREATE INDEX "project_payment_voids_undoneAt_idx" ON "project_payment_voids"("undoneAt");
