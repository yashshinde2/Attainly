-- Attainly CI / Local PG17 Restricted Runtime & Fixture Bootstrap
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'attainly_runtime') THEN
    CREATE ROLE attainly_runtime LOGIN PASSWORD 'ci_pg17_runtime_pw'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO attainly_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO attainly_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO attainly_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO attainly_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO attainly_runtime;

-- Least-privilege & append-only hardening
REVOKE ALL ON TABLE "_prisma_migrations" FROM attainly_runtime;
REVOKE UPDATE, DELETE ON TABLE "VerificationAuditLog" FROM attainly_runtime;

-- Tenant-aware RLS (active when app.current_institution_id GUC is set)
ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS user_tenant_isolation ON "User";
CREATE POLICY user_tenant_isolation ON "User"
  USING (
    current_setting('app.current_institution_id', true) IS NULL
    OR current_setting('app.current_institution_id', true) = ''
    OR institution_id = current_setting('app.current_institution_id', true)
  );

ALTER TABLE "Achievement" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS achievement_tenant_isolation ON "Achievement";
CREATE POLICY achievement_tenant_isolation ON "Achievement"
  USING (
    current_setting('app.current_institution_id', true) IS NULL
    OR current_setting('app.current_institution_id', true) = ''
    OR institution_id = current_setting('app.current_institution_id', true)
  );

-- Required CI integration fixtures (inst_alpha / inst_beta)
INSERT INTO "Institution" (id, name, slug, "updatedAt")
VALUES
  ('inst_alpha', 'Alpha Test', 'alpha-test', NOW()),
  ('inst_beta', 'Beta Test', 'beta-test', NOW())
ON CONFLICT DO NOTHING;

INSERT INTO "Role" (id, institution_id, key, name, "updatedAt")
VALUES
  ('r_alpha_admin', 'inst_alpha', 'INSTITUTION_ADMIN', 'Admin', NOW()),
  ('r_beta_admin', 'inst_beta', 'INSTITUTION_ADMIN', 'Admin', NOW())
ON CONFLICT DO NOTHING;

INSERT INTO "User" (id, institution_id, "roleId", email, "firstName", "lastName", "updatedAt")
VALUES
  ('u_alpha_admin', 'inst_alpha', 'r_alpha_admin', 'admin@alpha.test', 'Alpha', 'Admin', NOW()),
  ('u_beta_admin', 'inst_beta', 'r_beta_admin', 'admin@beta.test', 'Beta', 'Admin', NOW())
ON CONFLICT DO NOTHING;
