-- Attainly CI / Local PG17 Production-Equivalent Least-Privilege Bootstrap
-- Adapts local PG17 role prerequisites and enforces the exact reviewed P0.1/P0.3
-- per-table permission matrix, RLS policies, and postcondition assertions.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- 0. Local/CI PG17 prerequisites (Supabase-managed roles + attainly_runtime)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'attainly_runtime') THEN
    CREATE ROLE attainly_runtime LOGIN PASSWORD 'ci_pg17_runtime_pw'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  ELSE
    ALTER ROLE attainly_runtime
      LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
END
$$;

-- 1. Validate attainly_runtime role attributes, zero memberships, and zero owned objects
DO $$
DECLARE
  r record;
  membership_count int;
  owned_obj_count int;
BEGIN
  SELECT rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolinherit, rolreplication, rolbypassrls
  INTO r
  FROM pg_roles
  WHERE rolname = 'attainly_runtime';

  IF NOT r.rolcanlogin OR r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolinherit OR r.rolreplication OR r.rolbypassrls THEN
    RAISE EXCEPTION 'Aborting CI P0.3: attainly_runtime attributes violate least-privilege requirements.';
  END IF;

  SELECT count(*) INTO membership_count
  FROM pg_auth_members am
  JOIN pg_roles mem ON mem.oid = am.member
  WHERE mem.rolname = 'attainly_runtime';

  IF membership_count > 0 THEN
    RAISE EXCEPTION 'Aborting CI P0.3: attainly_runtime must have 0 role memberships (found %).', membership_count;
  END IF;

  SELECT count(*) INTO owned_obj_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND pg_get_userbyid(c.relowner) = 'attainly_runtime';

  IF owned_obj_count > 0 THEN
    RAISE EXCEPTION 'Aborting CI P0.3: attainly_runtime must not own any objects in public.';
  END IF;
END $$;

-- 2. Schema-level & default privilege lockdown (P0.1 + P0.3)
REVOKE USAGE, CREATE ON SCHEMA public FROM anon, authenticated, PUBLIC;
GRANT USAGE ON SCHEMA public TO postgres;

REVOKE ALL ON SCHEMA public FROM attainly_runtime;
GRANT USAGE ON SCHEMA public TO attainly_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO attainly_runtime;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM anon, authenticated, service_role, PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM anon, authenticated, service_role, PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON FUNCTIONS FROM anon, authenticated, service_role, PUBLIC;

-- 3. Schema drift guard + explicit per-table P0.1/P0.3 least-privilege grants & RLS policies
DO $$
DECLARE
  read_only_tables text[] := ARRAY['Role', 'Permission', 'RolePermission'];
  append_only_tables text[] := ARRAY[
    'VerificationAuditLog', 'StudentLifecycleEvent', 'FacultyLifecycleEvent', 'ReportSnapshot', 'Batch',
    'AccessGrantAuditLog', 'AchievementEvidenceAuditLog'
  ];
  select_update_tables text[] := ARRAY['Institution'];
  no_delete_tables text[] := ARRAY[
    'Department', 'User', 'ExportJob', 'ImportJob', 'ImportJobRow',
    'DataCollectionRequest', 'EventCategoryConfig', 'AchievementCategoryConfig',
    'AcademicYear', 'VerificationAssignment', 'LifecycleTransitionBatch',
    'AdminReminderRule', 'InstitutionConfig', 'CustomFieldDefinition', 'CustomFieldValue',
    'AccessGrant', 'AccessGrantCapability',
    'GitHubConnection', 'GitHubProjectSource', 'AchievementEvidence',
    'PublicVerification', 'EventPublicMedia'
  ];
  full_dml_tables text[] := ARRAY[
    'Course', 'StudentProfile', 'StudentEducation', 'Achievement', 'StudentCertification',
    'StudentResearchPaper', 'StudentPatent', 'StudentProject', 'StudentInternship',
    'StudentSkill', 'StudentSemesterRecord', 'CriterionTag', 'FacultyProfile',
    'FacultyEducation', 'FacultyExperience', 'FacultyCertification', 'FacultyResearchPaper',
    'FacultyPatent', 'Event', 'EventParticipation', 'SavedReport', 'InspectionCollection',
    'StudentPlacementOffer', 'StudentGraduateOutcome', 'FacultyDevelopmentProgram',
    'FacultyTeachingLoad', 'CanonicalPublication', 'PublicationContributor',
    'FacultyResearchGrant', 'FacultyConsultancy', 'FacultyContribution',
    'ReviewerAssignmentRule', 'DataCollectionTemplate', 'RateLimitBucket', 'AuthSession',
    'FacultyProject', 'GitHubOAuthTransaction', 'GitHubContributionCache', 'AchievementDraft', 'Document'
  ];
  all_app_tables text[];
  all_expected_tables text[];
  t text;
  missing_count int;
  unexpected_count int;
  non_pg_owner_count int;
  ext_owned_count int;
  sec_definer_count int;
BEGIN
  all_app_tables := read_only_tables || append_only_tables || select_update_tables || no_delete_tables || full_dml_tables;
  all_expected_tables := all_app_tables || ARRAY['_prisma_migrations'];

  IF array_length(all_app_tables, 1) <> 73 THEN
    RAISE EXCEPTION 'Aborting CI P0.3: Expected 73 unique application tables, got %.', array_length(all_app_tables, 1);
  END IF;

  SELECT count(*) INTO missing_count
  FROM unnest(all_expected_tables) AS a(name)
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname = a.name
  );
  IF missing_count > 0 THEN
    RAISE EXCEPTION 'Aborting CI P0.3: % expected table(s) missing in public schema.', missing_count;
  END IF;

  SELECT count(*) INTO unexpected_count
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname <> ALL(all_expected_tables);
  IF unexpected_count > 0 THEN
    RAISE EXCEPTION 'Aborting CI P0.3: % unexpected table(s) found in public schema.', unexpected_count;
  END IF;

  SELECT count(*) INTO non_pg_owner_count
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND pg_get_userbyid(c.relowner) <> 'postgres';
  IF non_pg_owner_count > 0 THEN
    RAISE EXCEPTION 'Aborting CI P0.3: % table(s) in public schema not owned by postgres.', non_pg_owner_count;
  END IF;

  SELECT count(*) INTO ext_owned_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_depend d ON d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e'
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p');
  IF ext_owned_count > 0 THEN
    RAISE EXCEPTION 'Aborting CI P0.3: % extension-owned table(s) found in public schema.', ext_owned_count;
  END IF;

  SELECT count(*) INTO sec_definer_count
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prosecdef;
  IF sec_definer_count > 0 THEN
    RAISE EXCEPTION 'Aborting CI P0.3: % SECURITY DEFINER function(s) found in public schema.', sec_definer_count;
  END IF;

  -- Lock down _prisma_migrations completely
  REVOKE ALL PRIVILEGES ON TABLE public."_prisma_migrations" FROM anon, authenticated, service_role, PUBLIC, attainly_runtime;
  ALTER TABLE public."_prisma_migrations" ENABLE ROW LEVEL SECURITY;

  -- Reset external/PUBLIC & attainly_runtime privileges + policies across all 59 app tables
  FOREACH t IN ARRAY all_app_tables LOOP
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM anon, authenticated, service_role, PUBLIC, attainly_runtime;', t);
    EXECUTE format('DROP POLICY IF EXISTS attainly_runtime_select ON public.%I;', t);
    EXECUTE format('DROP POLICY IF EXISTS attainly_runtime_insert ON public.%I;', t);
    EXECUTE format('DROP POLICY IF EXISTS attainly_runtime_update ON public.%I;', t);
    EXECUTE format('DROP POLICY IF EXISTS attainly_runtime_delete ON public.%I;', t);
    EXECUTE format('DROP POLICY IF EXISTS user_tenant_isolation ON public.%I;', t);
    EXECUTE format('DROP POLICY IF EXISTS achievement_tenant_isolation ON public.%I;', t);
    EXECUTE format('DROP POLICY IF EXISTS auth_session_runtime_all ON public.%I;', t);
    EXECUTE format('DROP POLICY IF EXISTS auth_session_runtime_select ON public.%I;', t);
    EXECUTE format('DROP POLICY IF EXISTS auth_session_runtime_insert ON public.%I;', t);
    EXECUTE format('DROP POLICY IF EXISTS auth_session_runtime_update ON public.%I;', t);
    EXECUTE format('DROP POLICY IF EXISTS auth_session_runtime_delete ON public.%I;', t);
    EXECUTE format('DROP POLICY IF EXISTS rate_limit_bucket_runtime_delete ON public.%I;', t);
    EXECUTE format('DROP POLICY IF EXISTS public_verification_runtime_select ON public.%I;', t);
    EXECUTE format('DROP POLICY IF EXISTS public_verification_runtime_insert ON public.%I;', t);
    EXECUTE format('DROP POLICY IF EXISTS public_verification_runtime_update ON public.%I;', t);
    EXECUTE format('DROP POLICY IF EXISTS event_public_media_runtime_select ON public.%I;', t);
    EXECUTE format('DROP POLICY IF EXISTS event_public_media_runtime_insert ON public.%I;', t);
    EXECUTE format('DROP POLICY IF EXISTS event_public_media_runtime_update ON public.%I;', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', t);
  END LOOP;

  -- Tier 1: Read-Only (SELECT)
  FOREACH t IN ARRAY read_only_tables LOOP
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO attainly_runtime;', t);
    EXECUTE format('CREATE POLICY attainly_runtime_select ON public.%I FOR SELECT TO attainly_runtime USING (true);', t);
  END LOOP;

  -- Tier 2: Append-Only Audit/History (SELECT, INSERT)
  FOREACH t IN ARRAY append_only_tables LOOP
    EXECUTE format('GRANT SELECT, INSERT ON TABLE public.%I TO attainly_runtime;', t);
    EXECUTE format('CREATE POLICY attainly_runtime_select ON public.%I FOR SELECT TO attainly_runtime USING (true);', t);
    EXECUTE format('CREATE POLICY attainly_runtime_insert ON public.%I FOR INSERT TO attainly_runtime WITH CHECK (true);', t);
  END LOOP;

  -- Tier 3: Select + Update Only (Institution)
  FOREACH t IN ARRAY select_update_tables LOOP
    EXECUTE format('GRANT SELECT, UPDATE ON TABLE public.%I TO attainly_runtime;', t);
    EXECUTE format('CREATE POLICY attainly_runtime_select ON public.%I FOR SELECT TO attainly_runtime USING (true);', t);
    EXECUTE format('CREATE POLICY attainly_runtime_update ON public.%I FOR UPDATE TO attainly_runtime USING (true) WITH CHECK (true);', t);
  END LOOP;

  -- Tier 4: No-Delete Operational Tables (SELECT, INSERT, UPDATE)
  FOREACH t IN ARRAY no_delete_tables LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO attainly_runtime;', t);
    EXECUTE format('CREATE POLICY attainly_runtime_select ON public.%I FOR SELECT TO attainly_runtime USING (true);', t);
    EXECUTE format('CREATE POLICY attainly_runtime_insert ON public.%I FOR INSERT TO attainly_runtime WITH CHECK (true);', t);
    EXECUTE format('CREATE POLICY attainly_runtime_update ON public.%I FOR UPDATE TO attainly_runtime USING (true) WITH CHECK (true);', t);
  END LOOP;

  -- Tier 5: Full DML Operational Tables (SELECT, INSERT, UPDATE, DELETE)
  FOREACH t IN ARRAY full_dml_tables LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO attainly_runtime;', t);
    EXECUTE format('CREATE POLICY attainly_runtime_select ON public.%I FOR SELECT TO attainly_runtime USING (true);', t);
    EXECUTE format('CREATE POLICY attainly_runtime_insert ON public.%I FOR INSERT TO attainly_runtime WITH CHECK (true);', t);
    EXECUTE format('CREATE POLICY attainly_runtime_update ON public.%I FOR UPDATE TO attainly_runtime USING (true) WITH CHECK (true);', t);
    EXECUTE format('CREATE POLICY attainly_runtime_delete ON public.%I FOR DELETE TO attainly_runtime USING (true);', t);
  END LOOP;

  -- Step 0: Tighten DELETE policies strictly on AuthSession (>7d expired/revoked) and RateLimitBucket (past resetAt)
  DROP POLICY IF EXISTS attainly_runtime_delete ON public."AuthSession";
  CREATE POLICY auth_session_runtime_delete ON public."AuthSession"
    FOR DELETE TO attainly_runtime
    USING (
      "expiresAt" < NOW() - INTERVAL '7 days'
      OR ("revokedAt" IS NOT NULL AND "revokedAt" < NOW() - INTERVAL '7 days')
    );

  DROP POLICY IF EXISTS attainly_runtime_delete ON public."RateLimitBucket";
  CREATE POLICY rate_limit_bucket_runtime_delete ON public."RateLimitBucket"
    FOR DELETE TO attainly_runtime
    USING ("resetAt" < NOW());
END $$;

-- 4. Transactional P0.1/P0.3 postcondition assertions
DO $$
DECLARE
  read_only_tables text[] := ARRAY['Role', 'Permission', 'RolePermission'];
  append_only_tables text[] := ARRAY[
    'VerificationAuditLog', 'StudentLifecycleEvent', 'FacultyLifecycleEvent', 'ReportSnapshot', 'Batch'
  ];
  select_update_tables text[] := ARRAY['Institution'];
  rls_off_count int;
  bad_policy_count int;
  dangerous_priv_count int;
  ext_priv_count int;
  t text;
BEGIN
  IF has_table_privilege('attainly_runtime', 'public._prisma_migrations', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') THEN
    RAISE EXCEPTION 'Postcondition failed: attainly_runtime gained privilege on _prisma_migrations.';
  END IF;

  IF has_schema_privilege('attainly_runtime', 'public', 'CREATE')
     OR has_database_privilege('attainly_runtime', current_database(), 'CREATE') THEN
    RAISE EXCEPTION 'Postcondition failed: attainly_runtime has CREATE privilege.';
  END IF;

  SELECT count(*) INTO dangerous_priv_count
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
    AND has_table_privilege('attainly_runtime', format('%I.%I', n.nspname, c.relname), 'TRUNCATE,REFERENCES,TRIGGER,MAINTAIN');
  IF dangerous_priv_count > 0 THEN
    RAISE EXCEPTION 'Postcondition failed: attainly_runtime holds dangerous privilege on % table(s).', dangerous_priv_count;
  END IF;

  FOREACH t IN ARRAY read_only_tables LOOP
    IF has_table_privilege('attainly_runtime', format('public.%I', t), 'INSERT,UPDATE,DELETE') THEN
      RAISE EXCEPTION 'Postcondition failed: read-only table % allows write DML.', t;
    END IF;
  END LOOP;

  FOREACH t IN ARRAY append_only_tables LOOP
    IF has_table_privilege('attainly_runtime', format('public.%I', t), 'UPDATE,DELETE') THEN
      RAISE EXCEPTION 'Postcondition failed: append-only table % allows UPDATE/DELETE.', t;
    END IF;
  END LOOP;

  FOREACH t IN ARRAY select_update_tables LOOP
    IF has_table_privilege('attainly_runtime', format('public.%I', t), 'INSERT,DELETE') THEN
      RAISE EXCEPTION 'Postcondition failed: select+update table % allows INSERT/DELETE.', t;
    END IF;
  END LOOP;

  SELECT count(*) INTO rls_off_count
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity;
  IF rls_off_count > 0 THEN
    RAISE EXCEPTION 'Postcondition failed: % table(s) have RLS disabled.', rls_off_count;
  END IF;

  SELECT count(*) INTO ext_priv_count
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
    AND (
      has_table_privilege('anon', format('%I.%I', n.nspname, c.relname), 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
      OR has_table_privilege('authenticated', format('%I.%I', n.nspname, c.relname), 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
      OR has_table_privilege('service_role', format('%I.%I', n.nspname, c.relname), 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
      OR has_table_privilege('public', format('%I.%I', n.nspname, c.relname), 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
    );
  IF ext_priv_count > 0 THEN
    RAISE EXCEPTION 'Postcondition failed: external/PUBLIC role retained table privileges.';
  END IF;

  SELECT count(*) INTO bad_policy_count
  FROM pg_policies
  WHERE schemaname = 'public'
    AND (
      roles && ARRAY['public', 'anon', 'authenticated', 'service_role']::name[]
      OR roles <> ARRAY['attainly_runtime']::name[]
    );
  IF bad_policy_count > 0 THEN
    RAISE EXCEPTION 'Postcondition failed: % policy/policies not scoped exclusively to attainly_runtime.', bad_policy_count;
  END IF;
END $$;

-- 5. Required CI integration fixtures (executed under maintenance postgres credentials)
INSERT INTO "Institution" (id, name, slug, "updatedAt")
VALUES
  ('inst_alpha', 'Alpha Institute of Technology', 'alpha-tech', NOW()),
  ('inst_beta', 'Beta Engineering College', 'beta-college', NOW())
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

INSERT INTO "Achievement" (id, institution_id, "studentProfileId", title, category, "categoryCode", status, "verificationStatus", version)
VALUES
  ('ach_alpha_cse_1', 'inst_alpha', 'sp_alpha_cse', 'Alpha CSE Hackathon Winner', 'TECHNICAL', NULL, 'WINNER', 'PENDING', 1),
  ('ach_alpha_ece_1', 'inst_alpha', 'sp_alpha_ece', 'Alpha ECE Robotics Symposium', 'TECHNICAL', 'TECHNICAL', 'WINNER', 'PENDING', 1),
  ('ach_beta_it_1', 'inst_beta', 'sp_beta_it', 'Beta IT Secret Summit', 'TECHNICAL', 'TECHNICAL', 'WINNER', 'VERIFIED', 1)
ON CONFLICT DO NOTHING;

COMMIT;
