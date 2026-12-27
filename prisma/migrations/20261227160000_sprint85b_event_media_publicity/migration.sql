-- Sprint 8.5B: Event Media, Winner Recognition & External Registration Governance
-- Forward-only additive migration. Does not modify existing migrations or delete data.

ALTER TABLE "Event"
  ADD COLUMN IF NOT EXISTS "externalRegistrationUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "externalRegistrationApproved" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "EventParticipation"
  ADD COLUMN IF NOT EXISTS "publicRecognitionApproved" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "publicDisplayName" TEXT,
  ADD COLUMN IF NOT EXISTS "publicRecognitionConsentAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "EventPublicMedia" (
  "id" TEXT NOT NULL,
  "institution_id" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "documentId" TEXT,
  "mediaUrl" TEXT NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'PHOTO',
  "isCover" BOOLEAN NOT NULL DEFAULT false,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "caption" TEXT,
  "altText" TEXT NOT NULL DEFAULT '',
  "approvalStatus" TEXT NOT NULL DEFAULT 'PRIVATE',
  "consentBasis" TEXT,
  "consentConfirmed" BOOLEAN NOT NULL DEFAULT false,
  "uploadedByUserId" TEXT NOT NULL,
  "approvedByUserId" TEXT,
  "approvedAt" TIMESTAMP(3),
  "withdrawnAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "EventPublicMedia_pkey" PRIMARY KEY ("institution_id", "id"),
  CONSTRAINT "EventPublicMedia_kind_check" CHECK ("kind" IN ('POSTER', 'PHOTO')),
  CONSTRAINT "EventPublicMedia_status_check" CHECK ("approvalStatus" IN ('PRIVATE', 'PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN')),
  CONSTRAINT "EventPublicMedia_institution_id_fkey"
    FOREIGN KEY ("institution_id") REFERENCES "Institution"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EventPublicMedia_institution_id_eventId_fkey"
    FOREIGN KEY ("institution_id", "eventId") REFERENCES "Event"("institution_id", "id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "EventPublicMedia_institution_id_eventId_approvalStatus_sortOrde"
  ON "EventPublicMedia"("institution_id", "eventId", "approvalStatus", "sortOrder");

CREATE INDEX IF NOT EXISTS "EventPublicMedia_institution_id_eventId_kind_idx"
  ON "EventPublicMedia"("institution_id", "eventId", "kind");

ALTER TABLE "EventPublicMedia" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "EventPublicMedia" FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE "EventPublicMedia" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE "EventPublicMedia" FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON TABLE "EventPublicMedia" FROM service_role;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'attainly_runtime') THEN
    REVOKE ALL ON TABLE "EventPublicMedia" FROM attainly_runtime;
    GRANT SELECT, INSERT, UPDATE ON TABLE "EventPublicMedia" TO attainly_runtime;

    DROP POLICY IF EXISTS event_public_media_runtime_select ON "EventPublicMedia";
    DROP POLICY IF EXISTS event_public_media_runtime_insert ON "EventPublicMedia";
    DROP POLICY IF EXISTS event_public_media_runtime_update ON "EventPublicMedia";

    CREATE POLICY event_public_media_runtime_select ON "EventPublicMedia"
      FOR SELECT TO attainly_runtime USING (true);
    CREATE POLICY event_public_media_runtime_insert ON "EventPublicMedia"
      FOR INSERT TO attainly_runtime WITH CHECK (true);
    CREATE POLICY event_public_media_runtime_update ON "EventPublicMedia"
      FOR UPDATE TO attainly_runtime USING (true) WITH CHECK (true);
  END IF;
END
$$;
