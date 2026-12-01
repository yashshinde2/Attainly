-- Attainly Phase 13A.5-P0.3: Security-Preserving Recovery & Decommission Script
--
-- IMPORTANT CUTOVER ORDERING:
--   1. Do NOT run this script while the active Vercel deployment connects as attainly_runtime.
--   2. If a single workflow fails due to a missing table privilege, prefer a targeted GRANT + policy
--      correction rather than abandoning least-privilege separation.
--   3. Only if an emergency rollback to postgres is explicitly approved by the owner:
--      a) Update Vercel DATABASE_URL to postgres.<PROJECT_REF> with sslmode=verify-full.
--      b) Redeploy Vercel and confirm /api/health returns 200 OK.
--      c) Execute this script to disable login, drain obsolete attainly_runtime sessions,
--         and revoke attainly_runtime privileges/policies cleanly.
--   4. NEVER weaken P0.1 RLS, NEVER grant to anon/authenticated/service_role/PUBLIC,
--      and NEVER disable P0.2 sslmode=verify-full or global SSL enforcement.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $$
DECLARE
  r record;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'attainly_runtime') THEN
    -- Prevent new connections first
    ALTER ROLE attainly_runtime NOLOGIN;

    FOR r IN
      SELECT c.relname AS tablename
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS attainly_runtime_select ON public.%I;', r.tablename);
      EXECUTE format('DROP POLICY IF EXISTS attainly_runtime_insert ON public.%I;', r.tablename);
      EXECUTE format('DROP POLICY IF EXISTS attainly_runtime_update ON public.%I;', r.tablename);
      EXECUTE format('DROP POLICY IF EXISTS attainly_runtime_delete ON public.%I;', r.tablename);
      EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM attainly_runtime;', r.tablename);
    END LOOP;

    REVOKE ALL ON SCHEMA public FROM attainly_runtime;
  END IF;
END $$;

COMMIT;

-- Post-commit session drain (run outside transaction if obsolete connections remain):
-- SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'attainly_runtime' AND pid <> pg_backend_pid();
