-- Sprint 3.1.1: Additive Department-Report Delegation Scope & Exclusivity Invariants
-- Never modifies the previously applied Sprint 3.0 migration.
-- Preserves all existing EVENT grants unchanged.

ALTER TABLE "AccessGrant"
    ALTER COLUMN "eventId" DROP NOT NULL,
    ADD COLUMN "departmentId" TEXT,
    ADD COLUMN "academicYearId" TEXT,
    ADD COLUMN "reportPreset" TEXT,
    ADD COLUMN "replacedByGrantId" TEXT;

ALTER TABLE "AccessGrantAuditLog"
    ALTER COLUMN "eventId" DROP NOT NULL,
    ADD COLUMN "departmentId" TEXT,
    ADD COLUMN "academicYearId" TEXT,
    ADD COLUMN "reportPreset" TEXT;

-- Replace resource_type check to allow EVENT and DEPARTMENT_REPORT
ALTER TABLE "AccessGrant" DROP CONSTRAINT "AccessGrant_resource_type_chk";
ALTER TABLE "AccessGrant"
    ADD CONSTRAINT "AccessGrant_resource_type_chk"
    CHECK ("resourceType" IN ('EVENT', 'DEPARTMENT_REPORT'));

-- Enforce mutually exclusive, complete scope bindings per resourceType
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
            AND "reportPreset" IN ('PLACEMENTS', 'INTERNSHIPS', 'HACKATHONS', 'SPORTS_CULTURAL'))
    );

-- Tenant-safe composite foreign keys for department and academic year
ALTER TABLE "AccessGrant"
    ADD CONSTRAINT "AccessGrant_institution_id_departmentId_fkey"
    FOREIGN KEY ("institution_id", "departmentId") REFERENCES "Department"("institution_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "AccessGrant"
    ADD CONSTRAINT "AccessGrant_institution_id_academicYearId_fkey"
    FOREIGN KEY ("institution_id", "academicYearId") REFERENCES "AcademicYear"("institution_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "AccessGrant_institution_id_dept_ay_preset_idx"
    ON "AccessGrant"("institution_id", "departmentId", "academicYearId", "reportPreset");
