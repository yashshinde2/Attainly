-- Attainly Phase 13A.5-P0.3: Least-Privilege Database Runtime Role & RLS Policies
-- Target: Supabase PostgreSQL 17.12 (public schema)
-- Pre-requisite (run separately via verified-TLS psql or secure session, NEVER committed to Git):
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

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Aborting P0.3: Role attainly_runtime does not exist.';
  END IF;

  IF NOT r.rolcanlogin OR r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolinherit OR r.rolreplication OR r.rolbypassrls THEN
    RAISE EXCEPTION 'Aborting P0.3: attainly_runtime attributes violate least-privilege requirements.';
  END IF;

  SELECT count(*) INTO membership_count
  FROM pg_auth_members am
  JOIN pg_roles mem ON mem.oid = am.member
  WHERE mem.rolname = 'attainly_runtime';

  IF membership_count > 0 THEN
    RAISE EXCEPTION 'Aborting P0.3: attainly_runtime must have 0 role memberships (found %).', membership_count;
  END IF;

  SELECT count(*) INTO owned_obj_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND pg_get_userbyid(c.relowner) = 'attainly_runtime';

  IF owned_obj_count > 0 THEN
    RAISE EXCEPTION 'Aborting P0.3: attainly_runtime must not own any objects in public.';
  END IF;
END $$;

-- 2. Schema-level restriction: USAGE only (no CREATE) on public
REVOKE ALL ON SCHEMA public FROM attainly_runtime;
GRANT USAGE ON SCHEMA public TO attainly_runtime;

-- 3. Schema drift guard + explicit per-table least-privilege grants & attainly_runtime-only RLS policies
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

  IF array_length(all_app_tables, 1) <> 59 THEN
    RAISE EXCEPTION 'Aborting P0.3: Expected 59 unique application tables, got %.', array_length(all_app_tables, 1);
  END IF;

  -- Schema drift guard (P0.1 parity)
  SELECT count(*) INTO missing_count
  FROM unnest(all_expected_tables) AS a(name)
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname = a.name
  );
  IF missing_count > 0 THEN
    RAISE EXCEPTION 'Aborting P0.3: % expected table(s) missing in public schema.', missing_count;
  END IF;

  SELECT count(*) INTO unexpected_count
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname <> ALL(all_expected_tables);
  IF unexpected_count > 0 THEN
    RAISE EXCEPTION 'Aborting P0.3: % unexpected table(s) found in public schema.', unexpected_count;
  END IF;

  SELECT count(*) INTO non_pg_owner_count
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND pg_get_userbyid(c.relowner) <> 'postgres';
  IF non_pg_owner_count > 0 THEN
    RAISE EXCEPTION 'Aborting P0.3: % table(s) in public schema not owned by postgres.', non_pg_owner_count;
  END IF;

  SELECT count(*) INTO ext_owned_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_depend d ON d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e'
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p');
  IF ext_owned_count > 0 THEN
    RAISE EXCEPTION 'Aborting P0.3: % extension-owned table(s) found in public schema.', ext_owned_count;
  END IF;

  SELECT count(*) INTO sec_definer_count
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prosecdef;
  IF sec_definer_count > 0 THEN
    RAISE EXCEPTION 'Aborting P0.3: % SECURITY DEFINER function(s) found in public schema.', sec_definer_count;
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

-- 4. Comprehensive transactional postcondition assertions
DO $$
DECLARE
  read_only_tables text[] := ARRAY['Role', 'Permission', 'RolePermission'];
  append_only_tables text[] := ARRAY[
    'VerificationAuditLog', 'StudentLifecycleEvent', 'FacultyLifecycleEvent', 'ReportSnapshot', 'Batch'
  ];
  select_update_tables text[] := ARRAY['Institution'];
  ext_priv_count int;
  ext_col_priv_count int;
  rls_off_count int;
  bad_policy_count int;
  dangerous_priv_count int;
  grantable_count int;
  t text;
BEGIN
  -- 4a. _prisma_migrations must remain completely inaccessible to attainly_runtime
  IF has_table_privilege('attainly_runtime', 'public._prisma_migrations', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') THEN
    RAISE EXCEPTION 'Postcondition failed: attainly_runtime gained privilege on _prisma_migrations.';
  END IF;

  -- 4b. attainly_runtime must not have CREATE on public schema or CREATE on database
  IF has_schema_privilege('attainly_runtime', 'public', 'CREATE')
     OR has_database_privilege('attainly_runtime', current_database(), 'CREATE') THEN
    RAISE EXCEPTION 'Postcondition failed: attainly_runtime has CREATE privilege.';
  END IF;

  -- 4c. No TRUNCATE, REFERENCES, TRIGGER, MAINTAIN, or GRANT OPTION for attainly_runtime on any public table
  SELECT count(*) INTO dangerous_priv_count
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
    AND has_table_privilege('attainly_runtime', format('%I.%I', n.nspname, c.relname), 'TRUNCATE,REFERENCES,TRIGGER,MAINTAIN');
  IF dangerous_priv_count > 0 THEN
    RAISE EXCEPTION 'Postcondition failed: attainly_runtime holds TRUNCATE/REFERENCES/TRIGGER/MAINTAIN on % table(s).', dangerous_priv_count;
  END IF;

  SELECT count(*) INTO grantable_count
  FROM information_schema.table_privileges
  WHERE table_schema = 'public'
    AND grantee IN ('attainly_runtime', 'anon', 'authenticated', 'service_role', 'PUBLIC')
    AND is_grantable = 'YES';
  IF grantable_count > 0 THEN
    RAISE EXCEPTION 'Postcondition failed: % grantable privilege(s) found.', grantable_count;
  END IF;

  -- 4d. Tier-specific negative privilege checks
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

  -- 4e. External/PUBLIC roles remain strictly denied (tables & columns) & all 60 tables retain RLS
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

  SELECT count(*) INTO ext_col_priv_count
  FROM information_schema.column_privileges
  WHERE table_schema = 'public'
    AND grantee IN ('anon', 'authenticated', 'service_role', 'PUBLIC');
  IF ext_col_priv_count > 0 THEN
    RAISE EXCEPTION 'Postcondition failed: external/PUBLIC column privileges found.';
  END IF;

  -- 4f. Every RLS policy in public must be scoped exclusively to attainly_runtime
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

COMMIT;
