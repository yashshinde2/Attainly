-- Sprint 3.0: Additive Individual Delegated Access Control Foundation
-- Safe, forward-only migration creating AccessGrant, AccessGrantCapability, and AccessGrantAuditLog.
-- Tenant isolation is enforced via composite (institution_id, id) foreign keys matching existing models.

CREATE TABLE "AccessGrant" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "recipientUserId" TEXT NOT NULL,
    "grantedByUserId" TEXT NOT NULL,
    "resourceType" TEXT NOT NULL DEFAULT 'EVENT',
    "eventId" TEXT NOT NULL,
    "responsibilityName" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "validFrom" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedByUserId" TEXT,
    "revocationReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccessGrant_pkey" PRIMARY KEY ("institution_id", "id"),
    CONSTRAINT "AccessGrant_valid_window_chk" CHECK ("expiresAt" > "validFrom"),
    CONSTRAINT "AccessGrant_resource_type_chk" CHECK ("resourceType" IN ('EVENT'))
);

CREATE TABLE "AccessGrantCapability" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "grantId" TEXT NOT NULL,
    "capability" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccessGrantCapability_pkey" PRIMARY KEY ("institution_id", "id")
);

CREATE TABLE "AccessGrantAuditLog" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "grantId" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "recipientUserId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "capability" TEXT,
    "reason" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccessGrantAuditLog_pkey" PRIMARY KEY ("institution_id", "id")
);

-- Indexes
CREATE INDEX "AccessGrant_institution_id_recipientUserId_revokedAt_expire_idx"
    ON "AccessGrant"("institution_id", "recipientUserId", "revokedAt", "expiresAt");
CREATE INDEX "AccessGrant_institution_id_eventId_revokedAt_idx"
    ON "AccessGrant"("institution_id", "eventId", "revokedAt");
CREATE INDEX "AccessGrant_expiresAt_idx"
    ON "AccessGrant"("expiresAt");

CREATE UNIQUE INDEX "AccessGrantCapability_institution_id_grantId_capability_key"
    ON "AccessGrantCapability"("institution_id", "grantId", "capability");
CREATE INDEX "AccessGrantCapability_institution_id_capability_idx"
    ON "AccessGrantCapability"("institution_id", "capability");

CREATE INDEX "AccessGrantAuditLog_institution_id_grantId_createdAt_idx"
    ON "AccessGrantAuditLog"("institution_id", "grantId", "createdAt");
CREATE INDEX "AccessGrantAuditLog_institution_id_recipientUserId_createdA_idx"
    ON "AccessGrantAuditLog"("institution_id", "recipientUserId", "createdAt");

-- Tenant-enforced Foreign Keys
ALTER TABLE "AccessGrant"
    ADD CONSTRAINT "AccessGrant_institution_id_fkey"
    FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AccessGrant"
    ADD CONSTRAINT "AccessGrant_institution_id_recipientUserId_fkey"
    FOREIGN KEY ("institution_id", "recipientUserId") REFERENCES "User"("institution_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "AccessGrant"
    ADD CONSTRAINT "AccessGrant_institution_id_grantedByUserId_fkey"
    FOREIGN KEY ("institution_id", "grantedByUserId") REFERENCES "User"("institution_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "AccessGrant"
    ADD CONSTRAINT "AccessGrant_institution_id_revokedByUserId_fkey"
    FOREIGN KEY ("institution_id", "revokedByUserId") REFERENCES "User"("institution_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "AccessGrant"
    ADD CONSTRAINT "AccessGrant_institution_id_eventId_fkey"
    FOREIGN KEY ("institution_id", "eventId") REFERENCES "Event"("institution_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "AccessGrantCapability"
    ADD CONSTRAINT "AccessGrantCapability_institution_id_grantId_fkey"
    FOREIGN KEY ("institution_id", "grantId") REFERENCES "AccessGrant"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AccessGrantAuditLog"
    ADD CONSTRAINT "AccessGrantAuditLog_institution_id_fkey"
    FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AccessGrantAuditLog"
    ADD CONSTRAINT "AccessGrantAuditLog_institution_id_grantId_fkey"
    FOREIGN KEY ("institution_id", "grantId") REFERENCES "AccessGrant"("institution_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-Level Security & External Role Revocation (matches Phase 13A.5-P0.1 / P0.3)
ALTER TABLE "AccessGrant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AccessGrantCapability" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AccessGrantAuditLog" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "AccessGrant" FROM PUBLIC;
REVOKE ALL ON TABLE "AccessGrantCapability" FROM PUBLIC;
REVOKE ALL ON TABLE "AccessGrantAuditLog" FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON TABLE "AccessGrant" FROM anon;
        REVOKE ALL ON TABLE "AccessGrantCapability" FROM anon;
        REVOKE ALL ON TABLE "AccessGrantAuditLog" FROM anon;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON TABLE "AccessGrant" FROM authenticated;
        REVOKE ALL ON TABLE "AccessGrantCapability" FROM authenticated;
        REVOKE ALL ON TABLE "AccessGrantAuditLog" FROM authenticated;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'attainly_runtime') THEN
        GRANT SELECT, INSERT, UPDATE ON TABLE "AccessGrant" TO attainly_runtime;
        GRANT SELECT, INSERT, UPDATE ON TABLE "AccessGrantCapability" TO attainly_runtime;
        GRANT SELECT, INSERT ON TABLE "AccessGrantAuditLog" TO attainly_runtime;
    END IF;
END
$$;
