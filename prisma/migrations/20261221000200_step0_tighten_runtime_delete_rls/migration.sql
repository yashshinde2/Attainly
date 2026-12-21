-- Step 0: Tighten DELETE RLS policies on AuthSession and RateLimitBucket for attainly_runtime.
-- Because PostgreSQL OR-combines permissive policies, remove the broad auth_session_runtime_all
-- and legacy attainly_runtime_delete policies so DELETE is strictly scoped to expired rows.

ALTER TABLE "AuthSession" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RateLimitBucket" ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'attainly_runtime') THEN
    -- AuthSession: replace FOR ALL with explicit SELECT / INSERT / UPDATE + scoped DELETE (>7 days)
    DROP POLICY IF EXISTS auth_session_runtime_all ON "AuthSession";
    DROP POLICY IF EXISTS auth_session_runtime_delete ON "AuthSession";

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = current_schema() AND tablename = 'AuthSession' AND policyname = 'auth_session_runtime_select'
    ) THEN
      CREATE POLICY auth_session_runtime_select ON "AuthSession"
        FOR SELECT TO attainly_runtime USING (true);
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = current_schema() AND tablename = 'AuthSession' AND policyname = 'auth_session_runtime_insert'
    ) THEN
      CREATE POLICY auth_session_runtime_insert ON "AuthSession"
        FOR INSERT TO attainly_runtime WITH CHECK (true);
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = current_schema() AND tablename = 'AuthSession' AND policyname = 'auth_session_runtime_update'
    ) THEN
      CREATE POLICY auth_session_runtime_update ON "AuthSession"
        FOR UPDATE TO attainly_runtime USING (true) WITH CHECK (true);
    END IF;

    CREATE POLICY auth_session_runtime_delete ON "AuthSession"
      FOR DELETE TO attainly_runtime
      USING (
        "expiresAt" < NOW() - INTERVAL '7 days'
        OR ("revokedAt" IS NOT NULL AND "revokedAt" < NOW() - INTERVAL '7 days')
      );

    -- RateLimitBucket: ensure SELECT / INSERT / UPDATE exist and drop any broad DELETE policies
    DROP POLICY IF EXISTS attainly_runtime_delete ON "RateLimitBucket";
    DROP POLICY IF EXISTS rate_limit_bucket_runtime_delete ON "RateLimitBucket";

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = current_schema() AND tablename = 'RateLimitBucket' AND policyname = 'attainly_runtime_select'
    ) THEN
      CREATE POLICY attainly_runtime_select ON "RateLimitBucket"
        FOR SELECT TO attainly_runtime USING (true);
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = current_schema() AND tablename = 'RateLimitBucket' AND policyname = 'attainly_runtime_insert'
    ) THEN
      CREATE POLICY attainly_runtime_insert ON "RateLimitBucket"
        FOR INSERT TO attainly_runtime WITH CHECK (true);
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = current_schema() AND tablename = 'RateLimitBucket' AND policyname = 'attainly_runtime_update'
    ) THEN
      CREATE POLICY attainly_runtime_update ON "RateLimitBucket"
        FOR UPDATE TO attainly_runtime USING (true) WITH CHECK (true);
    END IF;

    CREATE POLICY rate_limit_bucket_runtime_delete ON "RateLimitBucket"
      FOR DELETE TO attainly_runtime
      USING ("resetAt" < NOW());
  END IF;
END $$;
