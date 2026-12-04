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

INSERT INTO "Role" (id, institution_id, key, name)
VALUES
  ('role_inst_alpha_department_coordinator', 'inst_alpha', 'DEPARTMENT_COORDINATOR', 'Department Coordinator / HOD'),
  ('role_inst_alpha_faculty', 'inst_alpha', 'FACULTY', 'Faculty Member'),
  ('role_inst_alpha_institution_admin', 'inst_alpha', 'INSTITUTION_ADMIN', 'Institution Administrator'),
  ('role_inst_alpha_student', 'inst_alpha', 'STUDENT', 'Student'),
  ('role_inst_beta_department_coordinator', 'inst_beta', 'DEPARTMENT_COORDINATOR', 'Department Coordinator / HOD'),
  ('role_inst_beta_faculty', 'inst_beta', 'FACULTY', 'Faculty Member'),
  ('role_inst_beta_institution_admin', 'inst_beta', 'INSTITUTION_ADMIN', 'Institution Administrator'),
  ('role_inst_beta_student', 'inst_beta', 'STUDENT', 'Student')
ON CONFLICT DO NOTHING;

INSERT INTO "User" (id, institution_id, "roleId", email, "firstName", "lastName", "isActive", "mustChangePassword", "passwordHash", "updatedAt")
VALUES
  ('u_alpha_admin', 'inst_alpha', 'role_inst_alpha_institution_admin', 'admin.alpha@test.local', 'Alpha', 'Admin', true, false, '$2b$10$d/Wr/CMdX5JzLvmqhYaaFe0CbayzmZ1Aq91OoSagwpwRsoOzJKIc6', NOW()),
  ('u_alpha_coord', 'inst_alpha', 'role_inst_alpha_department_coordinator', 'coord.alpha@test.local', 'Alpha', 'Coord', true, false, '$2b$10$d/Wr/CMdX5JzLvmqhYaaFe0CbayzmZ1Aq91OoSagwpwRsoOzJKIc6', NOW()),
  ('u_alpha_disabled', 'inst_alpha', 'role_inst_alpha_student', 'disabled.alpha@test.local', 'Alpha', 'Disabled', false, false, '$2b$10$d/Wr/CMdX5JzLvmqhYaaFe0CbayzmZ1Aq91OoSagwpwRsoOzJKIc6', NOW()),
  ('u_alpha_faculty', 'inst_alpha', 'role_inst_alpha_faculty', 'faculty.alpha@test.local', 'Alpha', 'Faculty', true, false, '$2b$10$d/Wr/CMdX5JzLvmqhYaaFe0CbayzmZ1Aq91OoSagwpwRsoOzJKIc6', NOW()),
  ('u_alpha_forcedpw', 'inst_alpha', 'role_inst_alpha_student', 'forcedpw.alpha@test.local', 'Alpha', 'ForcedPw', true, true, '$2b$10$d/Wr/CMdX5JzLvmqhYaaFe0CbayzmZ1Aq91OoSagwpwRsoOzJKIc6', NOW()),
  ('u_alpha_stu_cse', 'inst_alpha', 'role_inst_alpha_student', 'student.alpha@test.local', 'Alpha', 'StudentCSE', true, false, '$2b$10$d/Wr/CMdX5JzLvmqhYaaFe0CbayzmZ1Aq91OoSagwpwRsoOzJKIc6', NOW()),
  ('u_alpha_stu_ece', 'inst_alpha', 'role_inst_alpha_student', 'student.alpha.ece@test.local', 'Alpha', 'StudentECE', true, false, '$2b$10$d/Wr/CMdX5JzLvmqhYaaFe0CbayzmZ1Aq91OoSagwpwRsoOzJKIc6', NOW()),
  ('u_beta_admin', 'inst_beta', 'role_inst_beta_institution_admin', 'admin.beta@test.local', 'Beta', 'Admin', true, false, '$2b$10$d/Wr/CMdX5JzLvmqhYaaFe0CbayzmZ1Aq91OoSagwpwRsoOzJKIc6', NOW()),
  ('u_beta_stu_it', 'inst_beta', 'role_inst_beta_student', 'student.beta@test.local', 'Beta', 'StudentIT', true, false, '$2b$10$d/Wr/CMdX5JzLvmqhYaaFe0CbayzmZ1Aq91OoSagwpwRsoOzJKIc6', NOW())
ON CONFLICT DO NOTHING;

INSERT INTO "Department" (id, institution_id, name, code, "coordinatorUserId", "updatedAt")
VALUES
  ('dept_a_cse', 'inst_alpha', 'Computer Science', 'CSE', 'u_alpha_coord', NOW()),
  ('dept_a_ece', 'inst_alpha', 'Electronics', 'ECE', NULL, NOW()),
  ('dept_b_it', 'inst_beta', 'Information Tech', 'IT', NULL, NOW())
ON CONFLICT DO NOTHING;

INSERT INTO "StudentProfile" (id, institution_id, "userId", "enrollmentNumber", "departmentId", "updatedAt")
VALUES
  ('sp_alpha_cse', 'inst_alpha', 'u_alpha_stu_cse', '2025ACSE001', 'dept_a_cse', NOW()),
  ('sp_alpha_ece', 'inst_alpha', 'u_alpha_stu_ece', '2025AECE001', 'dept_a_ece', NOW()),
  ('sp_beta_it', 'inst_beta', 'u_beta_stu_it', '2025BIT001', 'dept_b_it', NOW())
ON CONFLICT DO NOTHING;

INSERT INTO "FacultyProfile" (id, institution_id, "userId", "employeeId", "departmentId", "updatedAt")
VALUES
  ('fp_alpha_cse', 'inst_alpha', 'u_alpha_faculty', 'FAC-A-001', 'dept_a_cse', NOW())
ON CONFLICT DO NOTHING;

INSERT INTO "Document" (id, institution_id, "ownerUserId", pathname, "originalFilename", "mimeType", "sizeBytes", "scanStatus")
VALUES
  ('doc_alpha_clean', 'inst_alpha', 'u_alpha_stu_cse', 'institutions/inst_alpha/users/u_alpha_stu_cse/clean.pdf', 'doc_alpha_clean.pdf', 'application/pdf', 128, 'CLEAN'),
  ('doc_alpha_ece', 'inst_alpha', 'u_alpha_stu_ece', 'institutions/inst_alpha/users/u_alpha_stu_ece/ece.pdf', 'doc_alpha_ece.pdf', 'application/pdf', 128, 'CLEAN'),
  ('doc_alpha_quarantined', 'inst_alpha', 'u_alpha_stu_cse', 'institutions/inst_alpha/users/u_alpha_stu_cse/quarantined.pdf', 'doc_alpha_quarantined.pdf', 'application/pdf', 128, 'QUARANTINED'),
  ('doc_beta_1', 'inst_beta', 'u_beta_stu_it', 'institutions/inst_beta/users/u_beta_stu_it/beta.pdf', 'doc_beta_1.pdf', 'application/pdf', 128, 'CLEAN')
ON CONFLICT DO NOTHING;
