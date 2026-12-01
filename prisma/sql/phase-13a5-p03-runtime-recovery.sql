-- Attainly Phase 13A.5-P0.3: Security-Preserving Recovery Script
-- Revokes attainly_runtime privileges and policies cleanly if rolling back runtime role separation.
-- NEVER weakens RLS, NEVER grants privileges to anon/authenticated/service_role/PUBLIC.
-- Rollback of Vercel DATABASE_URL requires explicit owner approval and must preserve sslmode=verify-full.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $$
DECLARE
  r record;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'attainly_runtime') THEN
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
