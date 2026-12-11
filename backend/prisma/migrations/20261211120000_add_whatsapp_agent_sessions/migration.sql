-- CreateTable
-- WhatsApp AI agent conversation state. Additive only: no foreign keys to existing tables.
CREATE TABLE IF NOT EXISTS "whatsapp_agent_sessions" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "userId" TEXT,
    "mode" TEXT NOT NULL DEFAULT 'unknown',
    "step" TEXT,
    "stateJson" JSONB NOT NULL DEFAULT '{}',
    "draft" JSONB,
    "lastProjectId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_agent_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "whatsapp_agent_sessions_phone_key" ON "whatsapp_agent_sessions"("phone");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "whatsapp_agent_sessions_userId_idx" ON "whatsapp_agent_sessions"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "whatsapp_agent_sessions_updatedAt_idx" ON "whatsapp_agent_sessions"("updatedAt");
