-- WhatsApp bot admin controls (senior's doc "Admin Controls Needed", 28 Dec 2026).
-- Additive only: two nullable columns and three new tables, no foreign keys, nothing existing changes.

-- AlterTable: the payment plan an admin sets per service (null = the default plan).
ALTER TABLE "Service" ADD COLUMN IF NOT EXISTS "paymentPlan" JSONB;

-- AlterTable: the plan copied onto a project when it is made, so later admin edits never change a
-- live project's payments (null = the project's paymentPlanVersion, as before).
ALTER TABLE "OnGoingProjects" ADD COLUMN IF NOT EXISTS "paymentPlan" JSONB;

-- CreateTable: one row per funnel step of a WhatsApp chat (Admin → WhatsApp → Funnel).
CREATE TABLE IF NOT EXISTS "whatsapp_funnel_events" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "engine" TEXT NOT NULL,
    "step" TEXT NOT NULL,
    "service" TEXT,
    "data" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_funnel_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable: saved copies of admin settings before each change, for undo.
CREATE TABLE IF NOT EXISTS "whatsapp_setting_versions" (
    "id" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_setting_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable: chats the team has taken over from the WhatsApp Inbox (the bot stays quiet).
CREATE TABLE IF NOT EXISTS "whatsapp_takeovers" (
    "phone" TEXT NOT NULL,
    "byUserId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_takeovers_pkey" PRIMARY KEY ("phone")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "whatsapp_funnel_events_step_createdAt_idx" ON "whatsapp_funnel_events"("step", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "whatsapp_funnel_events_phone_step_idx" ON "whatsapp_funnel_events"("phone", "step");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "whatsapp_funnel_events_createdAt_idx" ON "whatsapp_funnel_events"("createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "whatsapp_setting_versions_scope_createdAt_idx" ON "whatsapp_setting_versions"("scope", "createdAt");
