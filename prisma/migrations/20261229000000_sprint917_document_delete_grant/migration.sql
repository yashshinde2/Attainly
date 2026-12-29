-- Sprint 9.1.7: Grant least-privilege DELETE on public."Document" to attainly_runtime
-- with explicit FOR DELETE RLS policy matching all other Tier 5 operational tables
-- (StudentCertification, Achievement, FacultyCertification, etc.).
-- Tenant isolation (institutionId), ownership, department scope, and active-reference
-- checks are enforced in lib/server/services/document-deletion.ts and by the
-- AchievementEvidence(institution_id, documentId) ON DELETE RESTRICT foreign key.
-- Guarded with pg_roles check so fresh-database migrations succeed before role bootstrap.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'attainly_runtime') THEN
    GRANT DELETE ON TABLE public."Document" TO attainly_runtime;
    DROP POLICY IF EXISTS attainly_runtime_delete ON public."Document";
    CREATE POLICY attainly_runtime_delete ON public."Document"
      FOR DELETE TO attainly_runtime
      USING (true);
  END IF;
END $$;
