-- Sprint 2 (Part B): Add composite and expression indexes proven by EXPLAIN (ANALYZE, BUFFERS)
-- on the seeded institutional dataset. All statements are idempotent and additive.

CREATE INDEX IF NOT EXISTS "Achievement_inst_status_created_idx"
  ON "Achievement" ("institution_id", "verificationStatus", "createdAt" DESC);

CREATE INDEX IF NOT EXISTS "EventParticipation_inst_created_idx"
  ON "EventParticipation" ("institution_id", "createdAt" DESC);

CREATE INDEX IF NOT EXISTS "StudentSemesterRecord_inst_sem_id_idx"
  ON "StudentSemesterRecord" ("institution_id", "semesterNumber", "id");

CREATE INDEX IF NOT EXISTS "User_inst_lower_email_idx"
  ON "User" ("institution_id", lower("email"));
