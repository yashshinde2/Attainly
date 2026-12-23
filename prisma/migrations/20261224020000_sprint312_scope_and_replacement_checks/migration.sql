-- Sprint 3.1.2: Corrective DB CHECK & Self-Replacement Referential Integrity
-- Forward-only migration; never modifies prior migration files.

ALTER TABLE "AccessGrant" DROP CONSTRAINT IF EXISTS "AccessGrant_scope_exclusivity_chk";
ALTER TABLE "AccessGrant"
    ADD CONSTRAINT "AccessGrant_scope_exclusivity_chk"
    CHECK (
        ("resourceType" = 'EVENT'
            AND "eventId" IS NOT NULL
            AND "departmentId" IS NULL
            AND "academicYearId" IS NULL
            AND "reportPreset" IS NULL)
        OR
        ("resourceType" = 'DEPARTMENT_REPORT'
            AND "eventId" IS NULL
            AND "departmentId" IS NOT NULL
            AND "academicYearId" IS NOT NULL
            AND "reportPreset" IS NOT NULL
            AND "reportPreset" IN ('PLACEMENTS', 'INTERNSHIPS', 'HACKATHONS', 'SPORTS_CULTURAL'))
    );

ALTER TABLE "AccessGrant"
    ADD CONSTRAINT "AccessGrant_no_self_replace_chk"
    CHECK ("replacedByGrantId" IS NULL OR "replacedByGrantId" <> "id");

ALTER TABLE "AccessGrant"
    ADD CONSTRAINT "AccessGrant_institution_id_replacedByGrantId_fkey"
    FOREIGN KEY ("institution_id", "replacedByGrantId")
    REFERENCES "AccessGrant"("institution_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
