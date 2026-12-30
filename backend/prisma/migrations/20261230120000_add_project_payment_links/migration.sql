-- AI PM payment points (WS-D, 30 Dec 2026): Razorpay payment links for a project's next installment.
-- Additive only: one new table, no foreign keys, nothing existing changes.

-- CreateTable
CREATE TABLE IF NOT EXISTS "project_payment_links" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "installment" INTEGER NOT NULL,
    "installmentKey" TEXT,
    "label" TEXT,
    "percentage" INTEGER,
    "baseAmount" INTEGER NOT NULL,
    "gstAmount" INTEGER NOT NULL,
    "totalAmount" INTEGER NOT NULL,
    "referenceId" TEXT NOT NULL,
    "razorpayLinkId" TEXT,
    "shortUrl" TEXT,
    "status" TEXT NOT NULL DEFAULT 'CREATED',
    "expiresAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "razorpayPaymentId" TEXT,
    "createdById" TEXT,
    "notes" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "project_payment_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "project_payment_links_referenceId_key" ON "project_payment_links"("referenceId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "project_payment_links_razorpayLinkId_key" ON "project_payment_links"("razorpayLinkId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "project_payment_links_razorpayPaymentId_key" ON "project_payment_links"("razorpayPaymentId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "project_payment_links_projectId_installment_idx" ON "project_payment_links"("projectId", "installment");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "project_payment_links_status_idx" ON "project_payment_links"("status");
