-- Sprint 7.0.1 — GitHub Integration Functional Completion & Hardening
-- Forward-only migration:
-- 1. Fixes A06 conflict between ON DELETE SET NULL and GitHubProjectSource_single_project_check
--    by forbidding dual-project associations while allowing NULL/NULL archival after project removal.
-- 2. Adds includeInResume flag to GitHubProjectSource for separate Resume/CV visibility control (A03).
-- 3. Adds distributed refresh lease columns on GitHubConnection for multi-instance refresh safety (A07).

ALTER TABLE "GitHubConnection"
  ADD COLUMN IF NOT EXISTS "refreshLeaseOwner" TEXT,
  ADD COLUMN IF NOT EXISTS "refreshLeaseExpiresAt" TIMESTAMP(3);

ALTER TABLE "GitHubProjectSource"
  ADD COLUMN IF NOT EXISTS "includeInResume" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "GitHubProjectSource"
  DROP CONSTRAINT IF EXISTS "GitHubProjectSource_single_project_check";

ALTER TABLE "GitHubProjectSource"
  ADD CONSTRAINT "GitHubProjectSource_single_project_check"
  CHECK (NOT ("studentProjectId" IS NOT NULL AND "facultyProjectId" IS NOT NULL));
