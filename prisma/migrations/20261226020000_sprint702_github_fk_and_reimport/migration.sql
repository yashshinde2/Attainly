-- Sprint 7.0.2 — Column-specific ON DELETE SET NULL on composite FKs (B01)
-- Prevents ON DELETE SET NULL from attempting to null non-null institution_id
-- when a StudentProject or FacultyProject is deleted.
-- Note: PostgreSQL 15+ supports column-specific SET NULL lists; Prisma schema syntax
-- cannot express the column list directly, so this migration is the authoritative DDL.

ALTER TABLE "GitHubProjectSource"
  DROP CONSTRAINT IF EXISTS "GitHubProjectSource_studentProject_fkey",
  DROP CONSTRAINT IF EXISTS "GitHubProjectSource_facultyProject_fkey";

ALTER TABLE "GitHubProjectSource"
  ADD CONSTRAINT "GitHubProjectSource_studentProject_fkey"
    FOREIGN KEY ("institution_id", "studentProjectId")
    REFERENCES "StudentProject"("institution_id", "id")
    ON DELETE SET NULL ("studentProjectId")
    ON UPDATE CASCADE,
  ADD CONSTRAINT "GitHubProjectSource_facultyProject_fkey"
    FOREIGN KEY ("institution_id", "facultyProjectId")
    REFERENCES "FacultyProject"("institution_id", "id")
    ON DELETE SET NULL ("facultyProjectId")
    ON UPDATE CASCADE;
