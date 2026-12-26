-- Sprint 7.1.2: Explicit unlink lifecycle column.
-- Distinguishes intentional unlinking (unlinkedAt IS NOT NULL) from temporary
-- repository unavailability (availabilityState = 'UNAVAILABLE' AND unlinkedAt IS NULL).
-- Nullable additive column; preserves all existing rows, RLS, privileges, and FKs.

ALTER TABLE "GitHubProjectSource"
  ADD COLUMN IF NOT EXISTS "unlinkedAt" TIMESTAMP(3);
