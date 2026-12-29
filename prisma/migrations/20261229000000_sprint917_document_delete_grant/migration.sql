-- Sprint 9.1.7: Grant DELETE on public."Document" to attainly_runtime so authorized
-- owners/coordinators/admins can remove unattached documents through the API.
-- Active references are protected by both application checks and AchievementEvidence
-- ON DELETE RESTRICT foreign keys.
GRANT DELETE ON TABLE public."Document" TO attainly_runtime;
DROP POLICY IF EXISTS attainly_runtime_delete ON public."Document";
CREATE POLICY attainly_runtime_delete ON public."Document"
  FOR DELETE TO attainly_runtime
  USING (true);
