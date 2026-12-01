-- Attainly Phase 13A.5-P0.3: Least-Privilege Database Runtime Role & RLS Policies
-- Target: Supabase PostgreSQL 17.12 (public schema)
-- Pre-requisite (run separately with securely generated password, NEVER committed to Git):
--   CREATE ROLE attainly_runtime WITH
--     LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS
--     PASSWORD '<SECURE_GENERATED_PASSWORD>';
--
-- Security Model:
--   - External roles (anon, authenticated, service_role, PUBLIC) remain strictly denied (P0.1).
--   - attainly_runtime has ZERO access to _prisma_migrations and ZERO DDL/CREATE privileges.
--   - RLS policies are scoped exclusively TO attainly_runtime for the exact permitted DML operations.
--   - NOTE: Application-layer RBAC remains responsible for tenant, department, and ownership isolation
--     until dedicated tenant-aware database RLS is implemented in a future phase.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- 1. Validate attainly_runtime role exists and has strict least-privilege attributes
DO $$
DECLARE
  r record;
  bad_membership_count int;
BEGIN
  SELECT rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolinherit, rolreplication, rolbypassrls
  INTO r
  FROM pg_roles
  WHERE rolname = 'attainly_runtime';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Aborting P0.3: Role attainly_runtime does not exist. Create it first with LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS.';
  END IF;

  IF NOT r.rolcanlogin OR r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolinherit OR r.rolreplication OR r.rolbypassrls THEN
    RAISE EXCEPTION 'Aborting P0.3: attainly_runtime attributes violate least-privilege requirements.';
  END IF;

  SELECT count(*) INTO bad_membership_count
  FROM pg_auth_members am
  JOIN pg_roles grp ON grp.oid = am.roleid
  JOIN pg_roles mem ON mem.oid = am.member
  WHERE mem.rolname = 'attainly_runtime'
    AND grp.rolname IN (
      'postgres', 'supabase_admin', 'service_role', 'authenticator',
      'pg_read_all_data', 'pg_write_all_data', 'pg_execute_server_program', 'supabase_privileged_role'
    );

  IF bad_membership_count > 0 THEN
    RAISE EXCEPTION 'Aborting P0.3: attainly_runtime must not be a member of privileged roles.';
  END IF;
END $$;

-- 2. Schema-level restriction: USAGE only (no CREATE) on public
REVOKE ALL ON SCHEMA public FROM attainly_runtime;
GRANT USAGE ON SCHEMA public TO attainly_runtime;

-- 3. Explicit per-table least-privilege grants & attainly_runtime-only RLS policies
DO $$
DECLARE
  read_only_tables text[] := ARRAY['Role', 'Permission', 'RolePermission'];
  append_only_tables text[] := ARRAY[
    'VerificationAuditLog', 'StudentLifecycleEvent', 'FacultyLifecycleEvent', 'ReportSnapshot', 'Batch'
  ];
  select_update_tables text[] := ARRAY['Institution'];
  no_delete_tables text[] := ARRAY[
    'Department', 'User', 'Document', 'ExportJob', 'ImportJob', 'ImportJobRow',
    'DataCollectionRequest', 'EventCategoryConfig', 'AchievementCategoryConfig',
    'AcademicYear', 'VerificationAssignment', 'LifecycleTransitionBatch',
    'AdminReminderRule', 'InstitutionConfig', 'CustomFieldDefinition', 'CustomFieldValue'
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
    'ReviewerAssignmentRule', 'DataCollectionTemplate', 'RateLimitBucket'
  ];
  all_app_tables text[];
  t text;
  missing_count int;
  non_pg_owner_count int;
BEGIN
  all_app_tables := read_only_tables || append_only_tables || select_update_tables || no_delete_tables || full_dml_tables;

  -- Verify exact 59 application tables exist and are owned by postgres (not attainly_runtime)
  SELECT count(*) INTO missing_count
  FROM unnest(all_app_tables) AS a(name)
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname = a.name
  );
  IF missing_count > 0 THEN
    RAISE EXCEPTION 'Aborting P0.3: % expected application table(s) missing.', missing_count;
  END IF;

  SELECT count(*) INTO non_pg_owner_count
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND pg_get_userbyid(c.relowner) = 'attainly_runtime';
  IF non_pg_owner_count > 0 THEN
    RAISE EXCEPTION 'Aborting P0.3: attainly_runtime must not own any public table.';
  END IF;

  -- Explicitly ensure _prisma_migrations has zero privileges for attainly_runtime
  REVOKE ALL PRIVILEGES ON TABLE public."_prisma_migrations" FROM attainly_runtime;

  -- Reset existing attainly_runtime privileges & policies on all 59 app tables
  FOREACH t IN ARRAY all_app_tables LOOP
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM attainly_runtime;', t);
    EXECUTE format('DROP POLICY IF EXISTS attainly_runtime_select ON public.%I;', t);
    EXECUTE format('DROP POLICY IF EXISTS attainly_runtime_insert ON public.%I;', t);
    EXECUTE format('DROP POLICY IF EXISTS attainly_runtime_update ON public.%I;', t);
    EXECUTE format('DROP POLICY IF EXISTS attainly_runtime_delete ON public.%I;', t);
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
END $$;

-- 4. Transactional postcondition assertions
DO $$
DECLARE
  ext_priv_count int;
  rls_off_count int;
  bad_policy_count int;
BEGIN
  -- 4a. _prisma_migrations must remain completely inaccessible to attainly_runtime
  IF has_table_privilege('attainly_runtime', 'public._prisma_migrations', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
    RAISE EXCEPTION 'Postcondition failed: attainly_runtime gained privilege on _prisma_migrations.';
  END IF;

  -- 4b. attainly_runtime must not have CREATE on public schema
  IF has_schema_privilege('attainly_runtime', 'public', 'CREATE') THEN
    RAISE EXCEPTION 'Postcondition failed: attainly_runtime has CREATE on public schema.';
  END IF;

  -- 4c. Immutable audit/history tables must not allow UPDATE or DELETE for attainly_runtime
  IF has_table_privilege('attainly_runtime', 'public."VerificationAuditLog"', 'UPDATE,DELETE,TRUNCATE')
     OR has_table_privilege('attainly_runtime', 'public."StudentLifecycleEvent"', 'UPDATE,DELETE,TRUNCATE')
     OR has_table_privilege('attainly_runtime', 'public."FacultyLifecycleEvent"', 'UPDATE,DELETE,TRUNCATE')
     OR has_table_privilege('attainly_runtime', 'public."ReportSnapshot"', 'UPDATE,DELETE,TRUNCATE') THEN
    RAISE EXCEPTION 'Postcondition failed: immutable audit/snapshot table allows UPDATE/DELETE/TRUNCATE.';
  END IF;

  -- 4d. External/PUBLIC roles remain strictly denied & all 60 tables retain RLS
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
      has_table_privilege('anon', format('%I.%I', n.nspname, c.relname), 'SELECT,INSERT,UPDATE,DELETE')
      OR has_table_privilege('authenticated', format('%I.%I', n.nspname, c.relname), 'SELECT,INSERT,UPDATE,DELETE')
      OR has_table_privilege('service_role', format('%I.%I', n.nspname, c.relname), 'SELECT,INSERT,UPDATE,DELETE')
      OR has_table_privilege('public', format('%I.%I', n.nspname, c.relname), 'SELECT,INSERT,UPDATE,DELETE')
    );
  IF ext_priv_count > 0 THEN
    RAISE EXCEPTION 'Postcondition failed: external/PUBLIC role retained table privileges.';
  END IF;

  -- 4e. No RLS policy may target PUBLIC, anon, authenticated, or service_role
  SELECT count(*) INTO bad_policy_count
  FROM pg_policies
  WHERE schemaname = 'public'
    AND roles && ARRAY['public', 'anon', 'authenticated', 'service_role']::name[];
  IF bad_policy_count > 0 THEN
    RAISE EXCEPTION 'Postcondition failed: % policy/policies target external or PUBLIC roles.', bad_policy_count;
  END IF;
END $$;

COMMIT;
