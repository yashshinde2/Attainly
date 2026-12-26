-- Sprint 7.0.8: Additive durable GitHub synchronization metadata.
-- All columns are nullable or have safe defaults; preserves all existing rows,
-- IDs, RLS policies, runtime privileges, and column-specific ON DELETE SET NULL FKs.

ALTER TABLE "GitHubProjectSource"
  ADD COLUMN IF NOT EXISTS "liveDemoUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "previousSyncedDescription" TEXT,
  ADD COLUMN IF NOT EXISTS "previousSyncedTechStack" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "removedTechSuggestions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "lastCheckedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "contentFingerprint" TEXT;
