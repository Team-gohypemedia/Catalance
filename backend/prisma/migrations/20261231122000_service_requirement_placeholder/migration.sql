-- Website requirement box placeholder per service (round 4, E1). Additive: one nullable column.
-- Admin -> Services -> "Requirement box placeholder"; null = the website default text.

-- AlterTable
ALTER TABLE "Service" ADD COLUMN IF NOT EXISTS "requirementPlaceholder" TEXT;
