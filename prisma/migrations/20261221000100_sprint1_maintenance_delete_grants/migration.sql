-- Sprint 1 (Item 8): Grant least-privilege runtime role DELETE strictly on AuthSession and RateLimitBucket
-- so /api/maintenance/run can prune expired sessions (>7d) and stale rate-limit buckets.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'attainly_runtime') THEN
    GRANT DELETE ON TABLE "AuthSession" TO attainly_runtime;
    GRANT DELETE ON TABLE "RateLimitBucket" TO attainly_runtime;

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = current_schema()
        AND tablename = 'AuthSession'
        AND policyname = 'auth_session_runtime_delete'
    ) THEN
      CREATE POLICY auth_session_runtime_delete ON "AuthSession"
        FOR DELETE TO attainly_runtime USING (true);
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = current_schema()
        AND tablename = 'RateLimitBucket'
        AND policyname = 'rate_limit_bucket_runtime_delete'
    ) THEN
      CREATE POLICY rate_limit_bucket_runtime_delete ON "RateLimitBucket"
        FOR DELETE TO attainly_runtime USING (true);
    END IF;
  END IF;
END $$;
