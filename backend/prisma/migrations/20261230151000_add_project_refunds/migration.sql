-- Refunds from the project page (WS-F1). Additive: one new table, no change to any existing table or row.

-- CreateTable
CREATE TABLE "project_refunds" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "paymentRef" TEXT NOT NULL,
    "razorpayPaymentId" TEXT,
    "razorpayRefundId" TEXT,
    "amountPaise" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CREATING',
    "idempotencyKey" TEXT NOT NULL,
    "lockKey" TEXT,
    "requestedById" TEXT NOT NULL,
    "requestedByRole" TEXT NOT NULL,
    "spentDelta" INTEGER NOT NULL DEFAULT 0,
    "spentKey" TEXT,
    "spentAppliedAt" TIMESTAMP(3),
    "clientNotifiedAt" TIMESTAMP(3),
    "failureReason" TEXT,
    "processedAt" TIMESTAMP(3),
    "lastCheckedAt" TIMESTAMP(3),
    "notes" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "project_refunds_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "project_refunds_razorpayRefundId_key" ON "project_refunds"("razorpayRefundId");

-- CreateIndex
CREATE UNIQUE INDEX "project_refunds_idempotencyKey_key" ON "project_refunds"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "project_refunds_lockKey_key" ON "project_refunds"("lockKey");

-- CreateIndex
CREATE UNIQUE INDEX "project_refunds_spentKey_key" ON "project_refunds"("spentKey");

-- CreateIndex
CREATE INDEX "project_refunds_projectId_createdAt_idx" ON "project_refunds"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX "project_refunds_razorpayPaymentId_idx" ON "project_refunds"("razorpayPaymentId");

-- CreateIndex
CREATE INDEX "project_refunds_status_updatedAt_idx" ON "project_refunds"("status", "updatedAt");
