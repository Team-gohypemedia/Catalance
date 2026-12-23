-- CreateTable
CREATE TABLE "whatsapp_bot_settings" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_bot_settings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "whatsapp_leads" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "userId" TEXT,
    "projectId" TEXT,
    "stage" TEXT NOT NULL DEFAULT 'hello',
    "language" TEXT NOT NULL DEFAULT 'en',
    "displayName" TEXT,
    "ctwaClid" TEXT,
    "referral" JSONB,
    "brief" JSONB NOT NULL DEFAULT '{}',
    "options" JSONB,
    "chosenOption" TEXT,
    "amount" INTEGER,
    "lastInboundAt" TIMESTAMP(3),
    "lastOutboundAt" TIMESTAMP(3),
    "followUpStage" TEXT,
    "followUpCount" INTEGER NOT NULL DEFAULT 0,
    "nextFollowUpAt" TIMESTAMP(3),
    "followUpsStopped" BOOLEAN NOT NULL DEFAULT false,
    "remindAt" TIMESTAMP(3),
    "remindSentAt" TIMESTAMP(3),
    "talkToExpertAt" TIMESTAMP(3),
    "highValueAlertAt" TIMESTAMP(3),
    "leadEventSentAt" TIMESTAMP(3),
    "addOnOfferedAt" TIMESTAMP(3),
    "requestsSentAt" TIMESTAMP(3),
    "noAcceptNotifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_leads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_lead_events" (
    "id" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "data" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_lead_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_prepayments" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "installment" INTEGER NOT NULL DEFAULT 1,
    "referenceId" TEXT NOT NULL,
    "paymentLinkId" TEXT NOT NULL,
    "shortUrl" TEXT NOT NULL,
    "clientPrice" INTEGER NOT NULL,
    "baseAmount" INTEGER NOT NULL,
    "gstAmount" INTEGER NOT NULL,
    "totalAmount" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CREATED',
    "razorpayPaymentId" TEXT,
    "paidAt" TIMESTAMP(3),
    "appliedAt" TIMESTAMP(3),
    "appliedProposalId" TEXT,
    "retryOfId" TEXT,
    "refundId" TEXT,
    "refundRequestedAt" TIMESTAMP(3),
    "refundedAt" TIMESTAMP(3),
    "lastCheckedAt" TIMESTAMP(3),
    "notes" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_prepayments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_leads_phone_key" ON "whatsapp_leads"("phone");

-- CreateIndex
CREATE INDEX "whatsapp_leads_userId_idx" ON "whatsapp_leads"("userId");

-- CreateIndex
CREATE INDEX "whatsapp_leads_projectId_idx" ON "whatsapp_leads"("projectId");

-- CreateIndex
CREATE INDEX "whatsapp_leads_nextFollowUpAt_idx" ON "whatsapp_leads"("nextFollowUpAt");

-- CreateIndex
CREATE INDEX "whatsapp_leads_remindAt_idx" ON "whatsapp_leads"("remindAt");

-- CreateIndex
CREATE INDEX "whatsapp_leads_stage_requestsSentAt_idx" ON "whatsapp_leads"("stage", "requestsSentAt");

-- CreateIndex
CREATE INDEX "whatsapp_lead_events_leadId_createdAt_idx" ON "whatsapp_lead_events"("leadId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_prepayments_referenceId_key" ON "whatsapp_prepayments"("referenceId");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_prepayments_paymentLinkId_key" ON "whatsapp_prepayments"("paymentLinkId");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_prepayments_razorpayPaymentId_key" ON "whatsapp_prepayments"("razorpayPaymentId");

-- CreateIndex
CREATE INDEX "whatsapp_prepayments_projectId_idx" ON "whatsapp_prepayments"("projectId");

-- CreateIndex
CREATE INDEX "whatsapp_prepayments_status_createdAt_idx" ON "whatsapp_prepayments"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "whatsapp_lead_events" ADD CONSTRAINT "whatsapp_lead_events_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "whatsapp_leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

