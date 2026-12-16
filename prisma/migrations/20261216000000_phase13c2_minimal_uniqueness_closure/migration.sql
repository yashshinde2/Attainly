-- Phase 13C.2: Minimal Database Integrity Closure
-- Additive column + concurrency-safe normalized unique indexes.
-- Note: For large live tables, preflight collisions first and create indexes CONCURRENTLY if zero-downtime lock avoidance is required.

ALTER TABLE "FacultyTeachingLoad" ADD COLUMN IF NOT EXISTS "divisionCode" TEXT NOT NULL DEFAULT '';

CREATE UNIQUE INDEX IF NOT EXISTS "FacultyTeachingLoad_inst_fac_ay_sem_div_code_key"
  ON "FacultyTeachingLoad" (institution_id, "facultyProfileId", "academicYear", semester, UPPER(BTRIM("divisionCode")), UPPER(BTRIM("subjectCode")))
  WHERE "subjectCode" IS NOT NULL AND BTRIM("subjectCode") <> '';

CREATE UNIQUE INDEX IF NOT EXISTS "FacultyTeachingLoad_inst_fac_ay_sem_div_name_key"
  ON "FacultyTeachingLoad" (institution_id, "facultyProfileId", "academicYear", semester, UPPER(BTRIM("divisionCode")), LOWER(BTRIM("subjectName")));

CREATE UNIQUE INDEX IF NOT EXISTS "StudentProfile_inst_enrollment_norm_key"
  ON "StudentProfile" (institution_id, UPPER(BTRIM("enrollmentNumber")))
  WHERE "enrollmentNumber" IS NOT NULL AND BTRIM("enrollmentNumber") <> '';

CREATE UNIQUE INDEX IF NOT EXISTS "FacultyProfile_inst_employee_norm_key"
  ON "FacultyProfile" (institution_id, UPPER(BTRIM("employeeId")))
  WHERE "employeeId" IS NOT NULL AND BTRIM("employeeId") <> '';

CREATE UNIQUE INDEX IF NOT EXISTS "User_inst_email_norm_key"
  ON "User" (institution_id, LOWER(BTRIM(email)));
