-- Attainly Phase 13A.5-P0.1: Security-Preserving Recovery & Rollback Script
-- NEVER re-enables Data API, NEVER grants privileges to anon/authenticated/PUBLIC.
-- Restores only legitimate application runtime access if an unexpected regression occurs.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- 1. Ensure runtime role (postgres) retains schema USAGE & full DML on all allowlisted tables
GRANT USAGE ON SCHEMA public TO postgres;

DO $$
DECLARE
  allowlist text[] := ARRAY[
    'AcademicYear','Achievement','AchievementCategoryConfig','AdminReminderRule','Batch',
    'CanonicalPublication','Course','CriterionTag','CustomFieldDefinition','CustomFieldValue',
    'DataCollectionRequest','DataCollectionTemplate','Department','Document','Event',
    'EventCategoryConfig','EventParticipation','ExportJob','FacultyCertification','FacultyConsultancy',
    'FacultyContribution','FacultyDevelopmentProgram','FacultyEducation','FacultyExperience',
    'FacultyLifecycleEvent','FacultyPatent','FacultyProfile','FacultyResearchGrant',
    'FacultyResearchPaper','FacultyTeachingLoad','ImportJob','ImportJobRow','InspectionCollection',
    'Institution','InstitutionConfig','LifecycleTransitionBatch','Permission','PublicationContributor',
    'RateLimitBucket','ReportSnapshot','ReviewerAssignmentRule','Role','RolePermission',
    'SavedReport','StudentCertification','StudentEducation','StudentGraduateOutcome',
    'StudentInternship','StudentLifecycleEvent','StudentPatent','StudentPlacementOffer',
    'StudentProfile','StudentProject','StudentResearchPaper','StudentSemesterRecord',
    'StudentSkill','User','VerificationAssignment','VerificationAuditLog','_prisma_migrations'
  ];
  t text;
BEGIN
  FOREACH t IN ARRAY allowlist LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO postgres;', t);
    -- External roles remain strictly denied:
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM anon, authenticated, service_role, PUBLIC;', t);
  END LOOP;
END $$;

-- 2. If a specific allowlisted table ever needs RLS temporarily paused without exposing external roles:
--    Uncomment ONLY the targeted table below after owner approval:
--    ALTER TABLE public."<TargetTable>" DISABLE ROW LEVEL SECURITY;

COMMIT;
