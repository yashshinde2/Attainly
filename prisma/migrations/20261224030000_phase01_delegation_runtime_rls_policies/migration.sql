-- Phase 01: Forward-only least-privilege RLS policies for attainly_runtime on delegated access tables.
-- Ensures migration-only production deployments (without CI bootstrap) allow permitted runtime
-- SELECT/INSERT/UPDATE on AccessGrant & AccessGrantCapability and append-only SELECT/INSERT on
-- AccessGrantAuditLog while denying DELETE, external roles, and unauthenticated access.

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
        REVOKE ALL ON TABLE "AccessGrant" FROM attainly_runtime;
        REVOKE ALL ON TABLE "AccessGrantCapability" FROM attainly_runtime;
        REVOKE ALL ON TABLE "AccessGrantAuditLog" FROM attainly_runtime;

        GRANT SELECT, INSERT, UPDATE ON TABLE "AccessGrant" TO attainly_runtime;
        GRANT SELECT, INSERT, UPDATE ON TABLE "AccessGrantCapability" TO attainly_runtime;
        GRANT SELECT, INSERT ON TABLE "AccessGrantAuditLog" TO attainly_runtime;

        IF NOT EXISTS (
            SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'AccessGrant' AND policyname = 'access_grant_runtime_select'
        ) THEN
            CREATE POLICY access_grant_runtime_select ON "AccessGrant" FOR SELECT TO attainly_runtime USING (true);
        END IF;
        IF NOT EXISTS (
            SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'AccessGrant' AND policyname = 'access_grant_runtime_insert'
        ) THEN
            CREATE POLICY access_grant_runtime_insert ON "AccessGrant" FOR INSERT TO attainly_runtime WITH CHECK (true);
        END IF;
        IF NOT EXISTS (
            SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'AccessGrant' AND policyname = 'access_grant_runtime_update'
        ) THEN
            CREATE POLICY access_grant_runtime_update ON "AccessGrant" FOR UPDATE TO attainly_runtime USING (true) WITH CHECK (true);
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'AccessGrantCapability' AND policyname = 'access_grant_cap_runtime_select'
        ) THEN
            CREATE POLICY access_grant_cap_runtime_select ON "AccessGrantCapability" FOR SELECT TO attainly_runtime USING (true);
        END IF;
        IF NOT EXISTS (
            SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'AccessGrantCapability' AND policyname = 'access_grant_cap_runtime_insert'
        ) THEN
            CREATE POLICY access_grant_cap_runtime_insert ON "AccessGrantCapability" FOR INSERT TO attainly_runtime WITH CHECK (true);
        END IF;
        IF NOT EXISTS (
            SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'AccessGrantCapability' AND policyname = 'access_grant_cap_runtime_update'
        ) THEN
            CREATE POLICY access_grant_cap_runtime_update ON "AccessGrantCapability" FOR UPDATE TO attainly_runtime USING (true) WITH CHECK (true);
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'AccessGrantAuditLog' AND policyname = 'access_grant_audit_runtime_select'
        ) THEN
            CREATE POLICY access_grant_audit_runtime_select ON "AccessGrantAuditLog" FOR SELECT TO attainly_runtime USING (true);
        END IF;
        IF NOT EXISTS (
            SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'AccessGrantAuditLog' AND policyname = 'access_grant_audit_runtime_insert'
        ) THEN
            CREATE POLICY access_grant_audit_runtime_insert ON "AccessGrantAuditLog" FOR INSERT TO attainly_runtime WITH CHECK (true);
        END IF;
    END IF;
END
$$;
