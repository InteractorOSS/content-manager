-- An organization's own writing rules for AI clients (Settings → Organization).
-- Nullable with no default: every existing org simply has none set.
ALTER TABLE "organizations" ADD COLUMN "writing_rules" TEXT;
