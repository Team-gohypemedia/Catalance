-- Round 8 (P2): a team member's alert email (Admin → Project managers → "Login and alert email").
-- When set, team and manager alert emails go here instead of the login email. Additive only.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "alertEmail" TEXT;
