-- Attainly Phase 13A.5-P0.1: Corrected Allowlisted Database Privilege & Baseline RLS Migration
-- Target: Supabase PostgreSQL (public schema)
-- Safety: Transactional, bounded timeouts, explicit 60-table allowlist, NO FORCE ROW LEVEL SECURITY,
--         NO auth.uid() policies, NO restoration of external access.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- 1. Schema drift guard & allowlisted table hardening
DO $$
DECLARE
  allowlist text[] := ARRAY[
    'AcademicYear',
    'Achievement',
    'AchievementCategoryConfig',
    'AdminReminderRule',
    'Batch',
    'CanonicalPublication',
    'Course',
    'CriterionTag',
    'CustomFieldDefinition',
    'CustomFieldValue',
    'DataCollectionRequest',
    'DataCollectionTemplate',
    'Department',
    'Document',
    'Event',
    'EventCategoryConfig',
    'EventParticipation',
    'ExportJob',
    'FacultyCertification',
    'FacultyConsultancy',
    'FacultyContribution',
    'FacultyDevelopmentProgram',
    'FacultyEducation',
    'FacultyExperience',
    'FacultyLifecycleEvent',
    'FacultyPatent',
    'FacultyProfile',
    'FacultyResearchGrant',
    'FacultyResearchPaper',
    'FacultyTeachingLoad',
    'ImportJob',
    'ImportJobRow',
    'InspectionCollection',
    'Institution',
    'InstitutionConfig',
    'LifecycleTransitionBatch',
    'Permission',
    'PublicationContributor',
    'RateLimitBucket',
    'ReportSnapshot',
    'ReviewerAssignmentRule',
    'Role',
    'RolePermission',
    'SavedReport',
    'StudentCertification',
    'StudentEducation',
    'StudentGraduateOutcome',
    'StudentInternship',
    'StudentLifecycleEvent',
    'StudentPatent',
    'StudentPlacementOffer',
    'StudentProfile',
    'StudentProject',
    'StudentResearchPaper',
    'StudentSemesterRecord',
    'StudentSkill',
    'User',
    'VerificationAssignment',
    'VerificationAuditLog',
    '_prisma_migrations'
  ];
  t text;
  missing_count int;
  unexpected_count int;
  non_postgres_owner_count int;
  extension_owned_count int;
BEGIN
  SELECT count(*) INTO missing_count
  FROM unnest(allowlist) AS a(name)
  WHERE NOT EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname = a.name
  );

  IF missing_count > 0 THEN
    RAISE EXCEPTION 'Aborting P0.1 migration: % allowlisted table(s) missing in public schema.', missing_count;
  END IF;

  SELECT count(*) INTO unexpected_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND c.relname <> ALL(allowlist);

  IF unexpected_count > 0 THEN
    RAISE EXCEPTION 'Aborting P0.1 migration: % unexpected non-allowlisted table(s) found in public schema.', unexpected_count;
  END IF;

  SELECT count(*) INTO non_postgres_owner_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND pg_get_userbyid(c.relowner) <> 'postgres';

  IF non_postgres_owner_count > 0 THEN
    RAISE EXCEPTION 'Aborting P0.1 migration: % table(s) in public schema not owned by postgres.', non_postgres_owner_count;
  END IF;

  SELECT count(*) INTO extension_owned_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_depend d ON d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e'
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p');

  IF extension_owned_count > 0 THEN
    RAISE EXCEPTION 'Aborting P0.1 migration: % extension-owned table(s) found in public schema.', extension_owned_count;
  END IF;

  FOREACH t IN ARRAY allowlist LOOP
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM anon, authenticated, service_role, PUBLIC;', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', t);
  END LOOP;
END $$;

-- 2. Revoke public schema USAGE/CREATE from anon, authenticated, and PUBLIC
--    (Revoking from PUBLIC is required because anon/authenticated inherit PUBLIC grants.)
REVOKE USAGE, CREATE ON SCHEMA public FROM anon, authenticated, PUBLIC;
GRANT USAGE ON SCHEMA public TO postgres;

-- 3. Lock down default privileges for future Prisma-created objects (owner: postgres)
--    Note: supabase_admin default ACLs are provider-managed (residual risk); Prisma migrations run as postgres.
--    Note: PostgreSQL grants EXECUTE on functions to PUBLIC globally by default, so global revocation is required.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM anon, authenticated, service_role, PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM anon, authenticated, service_role, PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON FUNCTIONS FROM anon, authenticated, service_role, PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres
  REVOKE ALL ON FUNCTIONS FROM anon, authenticated, service_role, PUBLIC;

-- 4. Transactional postcondition assertions (aborts & rolls back entire migration on any violation)
DO $$
DECLARE
  allowlist text[] := ARRAY[
    'AcademicYear','Achievement','AchievementCategoryConfig','AdminReminderRule','Batch',
    'CanonicalPublication','Course','CriterionTag','CustomFieldDefinition','CustomFieldValue',
    'DataCollectionRequest','DataCollectionTemplate','Department','Document','Event',
    'EventCategoryConfig','EventParticipation','ExportJob','FacultyCertification','FacultyConsultancy',
    'FacultyContribution','FacultyDevelopmentProgram','FacultyEducation','FacultyExperience',
    'FacultyLifecycleEvent','FacultyPatent','FacultyProfile','FacultyResearchGrant',
    'FacultyResearchPaper','FacultyTeachingLoad','ImportJob','ImportJobRow','InspectionCollection',
    'Institution','InstitutionConfig','LifecycleTransitionBatch','Permission','PublicationContributor',
    'RateLimitBucket','ReportSnapshot','ReviewerAssignmentRule','Role','RolePermission',
    'SavedReport','StudentCertification','StudentEducation','StudentGraduateOutcome',
    'StudentInternship','StudentLifecycleEvent','StudentPatent','StudentPlacementOffer',
    'StudentProfile','StudentProject','StudentResearchPaper','StudentSemesterRecord',
    'StudentSkill','User','VerificationAssignment','VerificationAuditLog','_prisma_migrations'
  ];
  rls_disabled_count int;
  ext_table_priv_count int;
  ext_col_priv_count int;
  pg_missing_table_priv_count int;
BEGIN
  -- 4a. Every allowlisted table must have RLS enabled
  SELECT count(*) INTO rls_disabled_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND c.relname = ANY(allowlist)
    AND NOT c.relrowsecurity;

  IF rls_disabled_count > 0 THEN
    RAISE EXCEPTION 'Postcondition failed: % allowlisted table(s) still have RLS disabled.', rls_disabled_count;
  END IF;

  -- 4b. anon, authenticated, service_role, and PUBLIC must hold zero effective table privileges
  SELECT count(*) INTO ext_table_priv_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND c.relname = ANY(allowlist)
    AND (
      has_table_privilege('anon', format('%I.%I', n.nspname, c.relname), 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      OR has_table_privilege('authenticated', format('%I.%I', n.nspname, c.relname), 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      OR has_table_privilege('service_role', format('%I.%I', n.nspname, c.relname), 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      OR has_table_privilege('public', format('%I.%I', n.nspname, c.relname), 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    );

  IF ext_table_priv_count > 0 THEN
    RAISE EXCEPTION 'Postcondition failed: % allowlisted table(s) retain external or PUBLIC table privileges.', ext_table_priv_count;
  END IF;

  -- 4c. anon, authenticated, service_role, and PUBLIC must hold zero effective or explicit column privileges
  SELECT count(*) INTO ext_col_priv_count
  FROM information_schema.columns a
  WHERE a.table_schema = 'public'
    AND a.table_name = ANY(allowlist)
    AND (
      has_column_privilege('anon', format('%I.%I', a.table_schema, a.table_name), a.column_name, 'SELECT,INSERT,UPDATE,REFERENCES')
      OR has_column_privilege('authenticated', format('%I.%I', a.table_schema, a.table_name), a.column_name, 'SELECT,INSERT,UPDATE,REFERENCES')
      OR has_column_privilege('service_role', format('%I.%I', a.table_schema, a.table_name), a.column_name, 'SELECT,INSERT,UPDATE,REFERENCES')
      OR has_column_privilege('public', format('%I.%I', a.table_schema, a.table_name), a.column_name, 'SELECT,INSERT,UPDATE,REFERENCES')
    );

  IF ext_col_priv_count > 0 THEN
    RAISE EXCEPTION 'Postcondition failed: % column(s) retain external or PUBLIC column privileges.', ext_col_priv_count;
  END IF;

  -- 4d. anon and authenticated (and PUBLIC) must not retain effective public schema USAGE
  IF has_schema_privilege('anon', 'public', 'USAGE')
     OR has_schema_privilege('authenticated', 'public', 'USAGE')
     OR has_schema_privilege('public', 'public', 'USAGE') THEN
    RAISE EXCEPTION 'Postcondition failed: anon, authenticated, or PUBLIC retains public schema USAGE.';
  END IF;

  -- 4e. postgres must retain public schema USAGE and full DML privileges on all 60 allowlisted tables
  IF NOT has_schema_privilege('postgres', 'public', 'USAGE') THEN
    RAISE EXCEPTION 'Postcondition failed: postgres lost public schema USAGE.';
  END IF;

  SELECT count(*) INTO pg_missing_table_priv_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND c.relname = ANY(allowlist)
    AND NOT (
      has_table_privilege('postgres', format('%I.%I', n.nspname, c.relname), 'SELECT')
      AND has_table_privilege('postgres', format('%I.%I', n.nspname, c.relname), 'INSERT')
      AND has_table_privilege('postgres', format('%I.%I', n.nspname, c.relname), 'UPDATE')
      AND has_table_privilege('postgres', format('%I.%I', n.nspname, c.relname), 'DELETE')
    );

  IF pg_missing_table_priv_count > 0 THEN
    RAISE EXCEPTION 'Postcondition failed: postgres lost required DML privileges on % allowlisted table(s).', pg_missing_table_priv_count;
  END IF;
END $$;

COMMIT;
