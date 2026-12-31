-- Round 4 (E2): Contact Inquiries get a status (NEW / REPLIED / CLOSED) and a reply log.
-- Additive only: existing rows become NEW; no data is changed.
ALTER TABLE "ContactInquiry" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'NEW';
ALTER TABLE "ContactInquiry" ADD COLUMN "repliedAt" TIMESTAMP(3);
ALTER TABLE "ContactInquiry" ADD COLUMN "repliedById" TEXT;
ALTER TABLE "ContactInquiry" ADD COLUMN "replyNote" TEXT;

CREATE INDEX "ContactInquiry_status_createdAt_idx" ON "ContactInquiry"("status", "createdAt");
