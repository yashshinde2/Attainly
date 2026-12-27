-- Sprint 8.1: Universal Public Verification & Social Sharing Foundation
-- Forward-only additive migration. Does not modify existing tables or records.

CREATE TABLE "PublicVerification" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "recordType" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "sourceVersion" INTEGER NOT NULL DEFAULT 1,
    "publicToken" TEXT NOT NULL,
    "verificationRef" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "showRecipientName" BOOLEAN NOT NULL DEFAULT true,
    "showDescription" BOOLEAN NOT NULL DEFAULT true,
    "showInstitutionName" BOOLEAN NOT NULL DEFAULT true,
    "consentScope" TEXT NOT NULL DEFAULT 'PUBLIC_CREDENTIAL_SUMMARY',
    "consentedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokedByUserId" TEXT,
    "revocationReason" TEXT,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PublicVerification_pkey" PRIMARY KEY ("institution_id", "id"),
    CONSTRAINT "PublicVerification_status_check" CHECK ("status" IN ('ACTIVE', 'DISABLED', 'REVOKED')),
    CONSTRAINT "PublicVerification_sourceVersion_check" CHECK ("sourceVersion" >= 1)
);

-- Cryptographically random token and human-readable verification reference uniqueness
CREATE UNIQUE INDEX "PublicVerification_publicToken_key" ON "PublicVerification"("publicToken");
CREATE UNIQUE INDEX "PublicVerification_verificationRef_key" ON "PublicVerification"("verificationRef");

-- Enforce at most ONE active public link per record inside an institution (prevents concurrent duplicates)
CREATE UNIQUE INDEX "PublicVerification_one_active_per_record_idx"
    ON "PublicVerification"("institution_id", "recordType", "recordId")
    WHERE "status" = 'ACTIVE';

-- Fast owner and record lookup indexes
CREATE INDEX "PublicVerification_institution_id_ownerUserId_recordType_record_idx"
    ON "PublicVerification"("institution_id", "ownerUserId", "recordType", "recordId");
CREATE INDEX "PublicVerification_institution_id_recordType_recordId_status_idx"
    ON "PublicVerification"("institution_id", "recordType", "recordId", "status");

-- Tenant-scoped foreign keys
ALTER TABLE "PublicVerification"
    ADD CONSTRAINT "PublicVerification_institution_id_fkey"
    FOREIGN KEY ("institution_id") REFERENCES "Institution"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PublicVerification"
    ADD CONSTRAINT "PublicVerification_institution_id_ownerUserId_fkey"
    FOREIGN KEY ("institution_id", "ownerUserId") REFERENCES "User"("institution_id", "id")
    ON DELETE CASCADE ON UPDATE CASCADE;

-- Row Level Security (deny-by-default for PUBLIC, anon, authenticated)
ALTER TABLE "PublicVerification" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "PublicVerification" FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON TABLE "PublicVerification" FROM anon;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON TABLE "PublicVerification" FROM authenticated;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        REVOKE ALL ON TABLE "PublicVerification" FROM service_role;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'attainly_runtime') THEN
        REVOKE ALL ON TABLE "PublicVerification" FROM attainly_runtime;
        GRANT SELECT, INSERT, UPDATE ON TABLE "PublicVerification" TO attainly_runtime;

        DROP POLICY IF EXISTS public_verification_runtime_select ON "PublicVerification";
        DROP POLICY IF EXISTS public_verification_runtime_insert ON "PublicVerification";
        DROP POLICY IF EXISTS public_verification_runtime_update ON "PublicVerification";

        CREATE POLICY public_verification_runtime_select ON "PublicVerification"
            FOR SELECT TO attainly_runtime USING (true);
        CREATE POLICY public_verification_runtime_insert ON "PublicVerification"
            FOR INSERT TO attainly_runtime WITH CHECK (true);
        CREATE POLICY public_verification_runtime_update ON "PublicVerification"
            FOR UPDATE TO attainly_runtime USING (true) WITH CHECK (true);
    END IF;
END
$$;
