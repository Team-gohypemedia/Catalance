-- CreateTable
-- WhatsApp bot training edited by admins (draft + numbered published versions). Additive only:
-- no foreign keys to existing tables, nothing else changes.
CREATE TABLE IF NOT EXISTS "whatsapp_bot_brain_versions" (
    "id" TEXT NOT NULL,
    "version" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "content" JSONB NOT NULL DEFAULT '{}',
    "note" TEXT,
    "createdById" TEXT,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_bot_brain_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "whatsapp_bot_brain_versions_version_key" ON "whatsapp_bot_brain_versions"("version");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "whatsapp_bot_brain_versions_status_idx" ON "whatsapp_bot_brain_versions"("status");
