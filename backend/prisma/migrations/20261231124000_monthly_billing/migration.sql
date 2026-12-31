-- Round 4 (F, 31 Dec 2026): monthly billing for social media, SEO and ads.
-- One row per month after month 1 of a project billed monthly. Additive only: one new table, no foreign keys,
-- nothing existing changes. Money in rupees (like project_payment_links).

-- CreateTable
CREATE TABLE IF NOT EXISTS "project_billing_periods" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "periodNumber" INTEGER NOT NULL,
    "startsOn" TIMESTAMP(3) NOT NULL,
    "endsOn" TIMESTAMP(3) NOT NULL,
    "amount" INTEGER NOT NULL,
    "gstAmount" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'UPCOMING',
    "paymentLinkId" TEXT,
    "linkSentAt" TIMESTAMP(3),
    "remindedAt" TIMESTAMP(3),
    "overdueAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "razorpayPaymentId" TEXT,
    "expertShare" INTEGER,
    "aiPlanStartedAt" TIMESTAMP(3),
    "workCheckedAt" TIMESTAMP(3),
    "notes" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "project_billing_periods_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "project_billing_periods_razorpayPaymentId_key" ON "project_billing_periods"("razorpayPaymentId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "project_billing_periods_projectId_periodNumber_key" ON "project_billing_periods"("projectId", "periodNumber");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "project_billing_periods_status_idx" ON "project_billing_periods"("status");
