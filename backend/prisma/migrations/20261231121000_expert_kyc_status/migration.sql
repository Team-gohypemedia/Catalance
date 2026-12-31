-- Round 4 (C1): expert KYC review and account review, separate from User.isVerified (which also means
-- "code verified"). Additive only: new columns with a DEFAULT or nullable. No existing row or value changes
-- (every expert starts with kycStatus 'PENDING' = "KYC not reviewed yet"; nothing is backfilled).

-- KYC: PENDING | APPROVED | REJECTED, who reviewed it, when, and the note sent to the expert.
ALTER TABLE "FreelancerProfile" ADD COLUMN "kycStatus" TEXT NOT NULL DEFAULT 'PENDING';
ALTER TABLE "FreelancerProfile" ADD COLUMN "kycReviewedAt" TIMESTAMP(3);
ALTER TABLE "FreelancerProfile" ADD COLUMN "kycReviewedById" TEXT;
ALTER TABLE "FreelancerProfile" ADD COLUMN "kycNote" TEXT;

-- Account review: APPROVED | REJECTED (NULL = not reviewed with the new screens). A rejected account is
-- SUSPENDED like before, with this status and reason so admin shows "Rejected", not "Suspended".
ALTER TABLE "FreelancerProfile" ADD COLUMN "reviewStatus" TEXT;
ALTER TABLE "FreelancerProfile" ADD COLUMN "reviewNote" TEXT;
ALTER TABLE "FreelancerProfile" ADD COLUMN "reviewedAt" TIMESTAMP(3);
ALTER TABLE "FreelancerProfile" ADD COLUMN "reviewedById" TEXT;
