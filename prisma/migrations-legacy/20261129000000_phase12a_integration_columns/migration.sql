-- Phase 12A: Grading scale preservation, import rollback snapshots, and faculty certification expiry
ALTER TABLE "StudentSemesterRecord"
  ADD COLUMN IF NOT EXISTS "gradingScaleType" TEXT NOT NULL DEFAULT 'CGPA_10',
  ADD COLUMN IF NOT EXISTS "gradingScaleMax" DOUBLE PRECISION NOT NULL DEFAULT 10;

ALTER TABLE "ImportJobRow"
  ADD COLUMN IF NOT EXISTS "beforeSnapshotJson" JSONB;

ALTER TABLE "FacultyCertification"
  ADD COLUMN IF NOT EXISTS "expiresAt" TIMESTAMP(3);
