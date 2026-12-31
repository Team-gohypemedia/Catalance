-- AI usage analytics (round 5, P7). Additive only.
ALTER TABLE "AIUsage" ADD COLUMN IF NOT EXISTS "isTest" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS "AIUsage_createdAt_idx" ON "AIUsage"("createdAt");
CREATE INDEX IF NOT EXISTS "AIUsage_featureKey_createdAt_idx" ON "AIUsage"("featureKey", "createdAt");
CREATE INDEX IF NOT EXISTS "AIUsage_projectId_createdAt_idx" ON "AIUsage"("projectId", "createdAt");
CREATE INDEX IF NOT EXISTS "AIUsage_userId_createdAt_idx" ON "AIUsage"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "AIUsage_model_createdAt_idx" ON "AIUsage"("model", "createdAt");
