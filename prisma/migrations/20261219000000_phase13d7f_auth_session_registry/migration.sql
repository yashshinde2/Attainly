-- Phase 13D.7F: Server-side authoritative session registry for expiration, revocation, and multi-tab consistency.
-- Note: Prepared locally for isolated PG17 and separate owner-authorized production review.

CREATE TABLE "AuthSession" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "AuthSession_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AuthSession_institution_id_userId_revokedAt_idx" ON "AuthSession"("institution_id", "userId", "revokedAt");
CREATE INDEX "AuthSession_expiresAt_idx" ON "AuthSession"("expiresAt");

ALTER TABLE "AuthSession"
    ADD CONSTRAINT "AuthSession_institution_id_userId_fkey"
    FOREIGN KEY ("institution_id", "userId")
    REFERENCES "User"("institution_id", "id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AuthSession" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "AuthSession" FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON TABLE "AuthSession" FROM anon;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON TABLE "AuthSession" FROM authenticated;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'attainly_runtime') THEN
        GRANT SELECT, INSERT, UPDATE ON TABLE "AuthSession" TO attainly_runtime;
        IF NOT EXISTS (
            SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'AuthSession' AND policyname = 'auth_session_runtime_all'
        ) THEN
            CREATE POLICY auth_session_runtime_all ON "AuthSession" FOR ALL TO attainly_runtime USING (true) WITH CHECK (true);
        END IF;
    END IF;
END
$$;
