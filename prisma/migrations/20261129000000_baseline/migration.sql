-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "EducationLevel" AS ENUM ('TENTH', 'TWELFTH', 'DEGREE', 'OTHER');

-- CreateEnum
CREATE TYPE "VerificationStatus" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED');

-- CreateEnum
CREATE TYPE "SkillProficiency" AS ENUM ('BEGINNER', 'INTERMEDIATE', 'ADVANCED', 'EXPERT');

-- CreateEnum
CREATE TYPE "InternshipOfferType" AS ENUM ('NONE', 'PPO_OFFERED', 'CONVERTED_TO_JOB');

-- CreateEnum
CREATE TYPE "AchievementCategory" AS ENUM ('TECHNICAL', 'NON_TECHNICAL', 'SPORTS', 'CULTURAL');

-- CreateEnum
CREATE TYPE "AchievementStatus" AS ENUM ('PARTICIPATION', 'WINNER');

-- CreateEnum
CREATE TYPE "ExperienceType" AS ENUM ('TEACHING', 'INDUSTRY');

-- CreateEnum
CREATE TYPE "EventParticipationRole" AS ENUM ('PARTICIPANT', 'WINNER', 'ORGANIZER');

-- CreateEnum
CREATE TYPE "FacultyEmploymentStatus" AS ENUM ('ACTIVE', 'ON_LEAVE', 'VISITING', 'INACTIVE', 'RETIRED', 'RELIEVED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "StudentAcademicStatus" AS ENUM ('ACTIVE', 'ON_LEAVE', 'GRADUATED', 'SUSPENDED', 'ALUMNI', 'DISCONTINUED', 'TRANSFERRED');

-- CreateEnum
CREATE TYPE "PlacementOfferStatus" AS ENUM ('OFFERED', 'ACCEPTED', 'DECLINED');

-- CreateEnum
CREATE TYPE "GraduateOutcomeType" AS ENUM ('PLACED', 'HIGHER_STUDIES', 'ENTREPRENEURSHIP', 'ALUMNI', 'SEEKING', 'OTHER');

-- CreateEnum
CREATE TYPE "ExportJobStatus" AS ENUM ('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ImportJobStatus" AS ENUM ('VALIDATED', 'QUEUED', 'PROCESSING', 'COMPLETED', 'PARTIALLY_FAILED', 'FAILED', 'CANCELLED', 'ROLLED_BACK');

-- CreateEnum
CREATE TYPE "ImportConflictMode" AS ENUM ('CREATE_ONLY', 'UPDATE_EXISTING', 'SKIP_EXISTING');

-- CreateEnum
CREATE TYPE "ImportRowStatus" AS ENUM ('VALID', 'INVALID', 'CREATED', 'UPDATED', 'SKIPPED', 'FAILED', 'ROLLED_BACK');

-- CreateTable
CREATE TABLE "Institution" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Institution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Department" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "coordinatorUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Department_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "Course" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Course_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "roleId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "mustChangePassword" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "Role" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Role_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "Permission" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Permission_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "RolePermission" (
    "institution_id" TEXT NOT NULL,
    "roleId" TEXT NOT NULL,
    "permissionId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RolePermission_pkey" PRIMARY KEY ("institution_id","roleId","permissionId")
);

-- CreateTable
CREATE TABLE "StudentProfile" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "dateOfBirth" TIMESTAMP(3),
    "phone" TEXT,
    "alternateEmail" TEXT,
    "emergencyContactName" TEXT,
    "emergencyContactPhone" TEXT,
    "address" TEXT,
    "bio" TEXT,
    "enrollmentNumber" TEXT,
    "departmentId" TEXT,
    "courseId" TEXT,
    "admissionYear" INTEGER,
    "currentSemester" INTEGER,
    "batchLabel" TEXT,
    "division" TEXT,
    "isLateralEntry" BOOLEAN NOT NULL DEFAULT false,
    "graduationYear" INTEGER,
    "alumniSince" TIMESTAMP(3),
    "discontinuedAt" TIMESTAMP(3),
    "lastPromotedAcademicYearId" TEXT,
    "academicStatus" "StudentAcademicStatus" NOT NULL DEFAULT 'ACTIVE',
    "linkedinUrl" TEXT,
    "githubUrl" TEXT,
    "portfolioUrl" TEXT,
    "photoUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentProfile_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "StudentEducation" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "studentProfileId" TEXT NOT NULL,
    "level" "EducationLevel" NOT NULL,
    "institutionName" TEXT NOT NULL,
    "boardOrUniversity" TEXT,
    "courseOrStream" TEXT,
    "score" TEXT,
    "startYear" INTEGER,
    "endYear" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudentEducation_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "Achievement" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "studentProfileId" TEXT NOT NULL,
    "departmentId" TEXT,
    "courseId" TEXT,
    "title" TEXT NOT NULL,
    "category" "AchievementCategory" NOT NULL,
    "categoryCode" TEXT,
    "subcategory" TEXT,
    "status" "AchievementStatus" NOT NULL,
    "participationLevel" TEXT,
    "teamType" TEXT,
    "teamName" TEXT,
    "result" TEXT,
    "organizer" TEXT,
    "role" TEXT,
    "documentUrls" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "verifiedByUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "description" TEXT,
    "awardedAt" TIMESTAMP(3),
    "sourceEventId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Achievement_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "StudentCertification" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "studentProfileId" TEXT NOT NULL,
    "departmentId" TEXT,
    "courseId" TEXT,
    "name" TEXT NOT NULL,
    "issuer" TEXT,
    "credentialId" TEXT,
    "credentialUrl" TEXT,
    "duration" TEXT,
    "fileUrl" TEXT,
    "issuedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "skillsEarned" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "verifiedByUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudentCertification_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "StudentResearchPaper" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "studentProfileId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "publication" TEXT,
    "doi" TEXT,
    "fileUrl" TEXT,
    "publishedAt" TIMESTAMP(3),
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "verifiedByUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudentResearchPaper_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "StudentPatent" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "studentProfileId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "patentNumber" TEXT,
    "status" TEXT,
    "fileUrl" TEXT,
    "filedAt" TIMESTAMP(3),
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "verifiedByUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudentPatent_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "StudentProject" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "studentProfileId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "teamMembers" TEXT,
    "facultyGuide" TEXT,
    "techStack" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "outcomes" TEXT,
    "evidenceUrl" TEXT,
    "repositoryUrl" TEXT,
    "startDate" TIMESTAMP(3),
    "endDate" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudentProject_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "StudentInternship" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "studentProfileId" TEXT NOT NULL,
    "departmentId" TEXT,
    "courseId" TEXT,
    "organization" TEXT NOT NULL,
    "companyLocation" TEXT,
    "role" TEXT,
    "facultyGuide" TEXT,
    "techStack" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "description" TEXT,
    "outcomes" TEXT,
    "evidenceUrl" TEXT,
    "startDate" TIMESTAMP(3),
    "endDate" TIMESTAMP(3),
    "stipendAmount" TEXT,
    "offerType" "InternshipOfferType" NOT NULL DEFAULT 'NONE',
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "verifiedByUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudentInternship_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "StudentSkill" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "studentProfileId" TEXT NOT NULL,
    "skillName" TEXT NOT NULL,
    "proficiency" "SkillProficiency" NOT NULL DEFAULT 'INTERMEDIATE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudentSkill_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "StudentSemesterRecord" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "studentProfileId" TEXT NOT NULL,
    "semesterNumber" INTEGER NOT NULL,
    "sgpa" DOUBLE PRECISION NOT NULL,
    "cgpaAtSemester" DOUBLE PRECISION NOT NULL,
    "gradingScaleType" TEXT NOT NULL DEFAULT 'CGPA_10',
    "gradingScaleMax" DOUBLE PRECISION NOT NULL DEFAULT 10,
    "backlogCount" INTEGER DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudentSemesterRecord_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "CriterionTag" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "itemType" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "criterionCode" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CriterionTag_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "FacultyProfile" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "employeeId" TEXT,
    "departmentId" TEXT,
    "designation" TEXT,
    "employmentStatus" "FacultyEmploymentStatus" NOT NULL DEFAULT 'ACTIVE',
    "employmentType" TEXT,
    "joiningDate" TIMESTAMP(3),
    "relievingDate" TIMESTAMP(3),
    "retiredAt" TIMESTAMP(3),
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "specialization" TEXT,
    "bio" TEXT,
    "phone" TEXT,
    "office" TEXT,
    "photoUrl" TEXT,
    "linkedinUrl" TEXT,
    "researchGateOrOrcidUrl" TEXT,
    "orcidId" TEXT,
    "googleScholarUrl" TEXT,
    "scopusAuthorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FacultyProfile_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "FacultyEducation" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "facultyProfileId" TEXT NOT NULL,
    "qualification" TEXT NOT NULL,
    "institutionName" TEXT NOT NULL,
    "fieldOfStudy" TEXT,
    "yearCompleted" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FacultyEducation_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "FacultyExperience" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "facultyProfileId" TEXT NOT NULL,
    "type" "ExperienceType" NOT NULL,
    "organization" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "startDate" TIMESTAMP(3),
    "endDate" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FacultyExperience_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "FacultyCertification" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "facultyProfileId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "issuer" TEXT,
    "fileUrl" TEXT,
    "issuedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "verifiedByUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FacultyCertification_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "FacultyResearchPaper" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "facultyProfileId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "publication" TEXT,
    "doi" TEXT,
    "fileUrl" TEXT,
    "publishedAt" TIMESTAMP(3),
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "verifiedByUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FacultyResearchPaper_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "FacultyPatent" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "facultyProfileId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "patentNumber" TEXT,
    "status" TEXT,
    "fileUrl" TEXT,
    "filedAt" TIMESTAMP(3),
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "verifiedByUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FacultyPatent_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "EventCategoryConfig" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "subcategories" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EventCategoryConfig_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "Event" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "type" TEXT NOT NULL,
    "categoryCode" TEXT,
    "subcategory" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PUBLISHED',
    "coordinatorUserId" TEXT,
    "venue" TEXT,
    "mode" TEXT NOT NULL DEFAULT 'OFFLINE',
    "level" TEXT NOT NULL DEFAULT 'INSTITUTION',
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "registrationDeadline" TIMESTAMP(3),
    "capacity" INTEGER,
    "allowTeamRegistration" BOOLEAN NOT NULL DEFAULT false,
    "maxTeamSize" INTEGER,
    "eligibilityRoles" TEXT[] DEFAULT ARRAY['STUDENT', 'FACULTY']::TEXT[],
    "eligibleDepartmentIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "eligibleBatches" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "supportingDocUrls" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "certificateTemplateEnabled" BOOLEAN NOT NULL DEFAULT false,
    "completionSummary" TEXT,
    "completionReportUrl" TEXT,
    "completionPhotoUrls" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "feedbackSummary" TEXT,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Event_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "EventParticipation" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "EventParticipationRole" NOT NULL,
    "registrationStatus" TEXT NOT NULL DEFAULT 'REGISTERED',
    "attendanceStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "teamName" TEXT,
    "teamRole" TEXT,
    "position" TEXT,
    "certificateUrl" TEXT,
    "certificateRef" TEXT,
    "syncedAchievementId" TEXT,
    "syncedContributionId" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "confirmedByUserId" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EventParticipation_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "SavedReport" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "filters" JSONB NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SavedReport_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "ReportSnapshot" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "savedReportId" TEXT,
    "name" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "filters" JSONB NOT NULL,
    "metricDefinition" TEXT NOT NULL,
    "verificationScope" TEXT NOT NULL,
    "rowCount" INTEGER NOT NULL,
    "payload" JSONB NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReportSnapshot_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "InspectionCollection" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "framework" TEXT NOT NULL DEFAULT 'CUSTOM',
    "title" TEXT NOT NULL,
    "description" TEXT,
    "academicYearIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "departmentIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "reportIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "documentIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "includeUnverified" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "lastExportedAt" TIMESTAMP(3),
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InspectionCollection_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "ExportJob" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "requestedByUserId" TEXT NOT NULL,
    "jobType" TEXT NOT NULL DEFAULT 'INSPECTION_PACKAGE',
    "collectionId" TEXT,
    "snapshotId" TEXT,
    "specificationJson" JSONB NOT NULL,
    "status" "ExportJobStatus" NOT NULL DEFAULT 'QUEUED',
    "totalItems" INTEGER NOT NULL DEFAULT 0,
    "processedItems" INTEGER NOT NULL DEFAULT 0,
    "includedFiles" INTEGER NOT NULL DEFAULT 0,
    "missingFiles" INTEGER NOT NULL DEFAULT 0,
    "failedFiles" INTEGER NOT NULL DEFAULT 0,
    "outputSizeBytes" INTEGER,
    "errorMessage" TEXT,
    "storageKey" TEXT,
    "outputFilename" TEXT,
    "outputSha256" TEXT,
    "expiresAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExportJob_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "ImportJob" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "requestedByUserId" TEXT NOT NULL,
    "importType" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileFormat" TEXT NOT NULL,
    "conflictMode" "ImportConflictMode" NOT NULL DEFAULT 'SKIP_EXISTING',
    "trustProvenance" TEXT NOT NULL DEFAULT 'SELF_REPORTED',
    "allowOverwriteVerified" BOOLEAN NOT NULL DEFAULT false,
    "status" "ImportJobStatus" NOT NULL DEFAULT 'QUEUED',
    "idempotencyKey" TEXT,
    "columnMappingJson" JSONB,
    "payloadJson" JSONB,
    "totalRows" INTEGER NOT NULL DEFAULT 0,
    "validRows" INTEGER NOT NULL DEFAULT 0,
    "invalidRows" INTEGER NOT NULL DEFAULT 0,
    "processedRows" INTEGER NOT NULL DEFAULT 0,
    "createdCount" INTEGER NOT NULL DEFAULT 0,
    "updatedCount" INTEGER NOT NULL DEFAULT 0,
    "skippedCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "summaryJson" JSONB,
    "errorReportJson" JSONB,
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "rolledBackAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ImportJob_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "ImportJobRow" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "importJobId" TEXT NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "status" "ImportRowStatus" NOT NULL DEFAULT 'VALID',
    "matchKey" TEXT,
    "targetModel" TEXT,
    "targetRecordId" TEXT,
    "rawPayloadJson" JSONB NOT NULL,
    "normalizedJson" JSONB,
    "beforeSnapshotJson" JSONB,
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ImportJobRow_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "DataCollectionRequest" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "targetType" TEXT NOT NULL DEFAULT 'DOCUMENT',
    "targetUserId" TEXT NOT NULL,
    "departmentId" TEXT,
    "dueDate" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "linkedEntityType" TEXT,
    "linkedEntityId" TEXT,
    "linkedDocumentId" TEXT,
    "requireEvidence" BOOLEAN NOT NULL DEFAULT false,
    "responseNote" TEXT,
    "reviewFeedback" TEXT,
    "reminderCount" INTEGER NOT NULL DEFAULT 0,
    "lastRemindedAt" TIMESTAMP(3),
    "createdByUserId" TEXT NOT NULL,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DataCollectionRequest_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "Document" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "pathname" TEXT NOT NULL,
    "originalFilename" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT,
    "entityType" TEXT,
    "entityId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "parentDocumentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Document_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "AchievementCategoryConfig" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "subcategories" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AchievementCategoryConfig_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "StudentPlacementOffer" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "studentProfileId" TEXT NOT NULL,
    "departmentId" TEXT,
    "courseId" TEXT,
    "companyName" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "packageCtc" TEXT,
    "offerType" TEXT,
    "offeredAt" TIMESTAMP(3),
    "status" "PlacementOfferStatus" NOT NULL DEFAULT 'OFFERED',
    "offerLetterUrl" TEXT,
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "verifiedByUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudentPlacementOffer_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "StudentGraduateOutcome" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "studentProfileId" TEXT NOT NULL,
    "outcomeType" "GraduateOutcomeType" NOT NULL,
    "organizationOrUniversity" TEXT,
    "programOrRole" TEXT,
    "location" TEXT,
    "alumniEmail" TEXT,
    "alumniLinkedin" TEXT,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "evidenceUrl" TEXT,
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "verifiedByUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentGraduateOutcome_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "FacultyDevelopmentProgram" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "facultyProfileId" TEXT NOT NULL,
    "departmentId" TEXT,
    "programType" TEXT NOT NULL DEFAULT 'FDP',
    "title" TEXT NOT NULL,
    "organizer" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'ONLINE',
    "durationDays" INTEGER,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "documentUrl" TEXT,
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "verifiedByUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FacultyDevelopmentProgram_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "FacultyTeachingLoad" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "facultyProfileId" TEXT NOT NULL,
    "academicYear" TEXT NOT NULL,
    "semester" INTEGER NOT NULL,
    "subjectName" TEXT NOT NULL,
    "subjectCode" TEXT,
    "hoursPerWeek" INTEGER NOT NULL,
    "studentCount" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FacultyTeachingLoad_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "CanonicalPublication" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "publicationType" TEXT NOT NULL DEFAULT 'JOURNAL',
    "journalOrConference" TEXT,
    "publisher" TEXT,
    "doi" TEXT,
    "issnOrIsbn" TEXT,
    "indexing" TEXT,
    "authorsText" TEXT,
    "publishedAt" TIMESTAMP(3),
    "fileUrl" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "verifiedByUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CanonicalPublication_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "PublicationContributor" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "canonicalPublicationId" TEXT NOT NULL,
    "facultyProfileId" TEXT NOT NULL,
    "departmentId" TEXT,
    "authorOrder" INTEGER NOT NULL DEFAULT 1,
    "authorRole" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PublicationContributor_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "FacultyResearchGrant" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "facultyProfileId" TEXT NOT NULL,
    "departmentId" TEXT,
    "title" TEXT NOT NULL,
    "fundingAgency" TEXT NOT NULL,
    "grantNumber" TEXT,
    "amount" TEXT,
    "role" TEXT NOT NULL DEFAULT 'PI',
    "status" TEXT NOT NULL DEFAULT 'ONGOING',
    "startDate" TIMESTAMP(3),
    "endDate" TIMESTAMP(3),
    "documentUrl" TEXT,
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "verifiedByUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FacultyResearchGrant_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "FacultyConsultancy" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "facultyProfileId" TEXT NOT NULL,
    "departmentId" TEXT,
    "title" TEXT NOT NULL,
    "clientOrganization" TEXT NOT NULL,
    "role" TEXT,
    "amount" TEXT,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3),
    "outcomes" TEXT,
    "documentUrl" TEXT,
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "verifiedByUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FacultyConsultancy_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "FacultyContribution" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "facultyProfileId" TEXT NOT NULL,
    "departmentId" TEXT,
    "contributionType" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "organizationOrBody" TEXT,
    "role" TEXT,
    "startDate" TIMESTAMP(3),
    "endDate" TIMESTAMP(3),
    "description" TEXT,
    "documentUrl" TEXT,
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "verifiedByUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "sourceEventId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FacultyContribution_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "AcademicYear" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "isCurrent" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AcademicYear_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "Batch" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "admissionYear" INTEGER NOT NULL,
    "departmentId" TEXT,
    "courseId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Batch_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "VerificationAssignment" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "itemType" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "assignedToUserId" TEXT NOT NULL,
    "assignedByUserId" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VerificationAssignment_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "VerificationAuditLog" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "itemType" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "assignedToUserId" TEXT,
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VerificationAuditLog_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "LifecycleTransitionBatch" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "targetScope" TEXT NOT NULL,
    "transitionType" TEXT NOT NULL,
    "academicYearId" TEXT,
    "actorUserId" TEXT NOT NULL,
    "reason" TEXT,
    "totalSelected" INTEGER NOT NULL DEFAULT 0,
    "succeededCount" INTEGER NOT NULL DEFAULT 0,
    "skippedCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LifecycleTransitionBatch_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "StudentLifecycleEvent" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "studentProfileId" TEXT NOT NULL,
    "batchId" TEXT,
    "eventType" TEXT NOT NULL,
    "academicYearId" TEXT,
    "fromDepartmentId" TEXT,
    "toDepartmentId" TEXT,
    "fromCourseId" TEXT,
    "toCourseId" TEXT,
    "fromSemester" INTEGER,
    "toSemester" INTEGER,
    "fromDivision" TEXT,
    "toDivision" TEXT,
    "fromBatchLabel" TEXT,
    "toBatchLabel" TEXT,
    "fromStatus" TEXT,
    "toStatus" TEXT,
    "effectiveDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorUserId" TEXT NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudentLifecycleEvent_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "FacultyLifecycleEvent" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "facultyProfileId" TEXT NOT NULL,
    "batchId" TEXT,
    "eventType" TEXT NOT NULL,
    "fromDepartmentId" TEXT,
    "toDepartmentId" TEXT,
    "fromDesignation" TEXT,
    "toDesignation" TEXT,
    "fromStatus" TEXT,
    "toStatus" TEXT,
    "effectiveDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorUserId" TEXT NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FacultyLifecycleEvent_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "ReviewerAssignmentRule" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "departmentId" TEXT,
    "itemType" TEXT NOT NULL DEFAULT 'ALL',
    "reviewerUserId" TEXT NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReviewerAssignmentRule_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "DataCollectionTemplate" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "targetType" TEXT NOT NULL DEFAULT 'DOCUMENT',
    "requireEvidence" BOOLEAN NOT NULL DEFAULT false,
    "defaultDueDays" INTEGER NOT NULL DEFAULT 7,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DataCollectionTemplate_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "AdminReminderRule" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "targetScope" TEXT NOT NULL DEFAULT 'DATA_REQUESTS',
    "daysBeforeDue" INTEGER NOT NULL DEFAULT 2,
    "sendOverdueDigest" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastRunAt" TIMESTAMP(3),
    "lastNotifiedCount" INTEGER NOT NULL DEFAULT 0,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdminReminderRule_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "InstitutionConfig" (
    "institution_id" TEXT NOT NULL,
    "academicYearStartMonth" INTEGER NOT NULL DEFAULT 7,
    "gradingScaleType" TEXT NOT NULL DEFAULT 'CGPA_10',
    "gradingScaleMax" DOUBLE PRECISION NOT NULL DEFAULT 10,
    "studentIdLabel" TEXT NOT NULL DEFAULT 'Enrollment Number',
    "facultyIdLabel" TEXT NOT NULL DEFAULT 'Employee ID',
    "facultyDesignations" TEXT[] DEFAULT ARRAY['Professor', 'Associate Professor', 'Assistant Professor', 'Lecturer', 'Visiting Faculty']::TEXT[],
    "employmentCategories" TEXT[] DEFAULT ARRAY['Regular', 'Contract', 'Ad-hoc', 'Visiting']::TEXT[],
    "allowedDocumentTypes" TEXT[] DEFAULT ARRAY['application/pdf', 'image/jpeg', 'image/png']::TEXT[],
    "requireEvidenceForClaims" BOOLEAN NOT NULL DEFAULT false,
    "mandatoryStudentFields" TEXT[] DEFAULT ARRAY['phone', 'dateOfBirth', 'address']::TEXT[],
    "mandatoryFacultyFields" TEXT[] DEFAULT ARRAY['phone', 'designation', 'specialization']::TEXT[],
    "reportHeaderTitle" TEXT,
    "reportHeaderSubtitle" TEXT,
    "brandPrimaryColor" TEXT,
    "inspectionTemplatesJson" JSONB,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InstitutionConfig_pkey" PRIMARY KEY ("institution_id")
);

-- CreateTable
CREATE TABLE "CustomFieldDefinition" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "fieldKey" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "description" TEXT,
    "dataType" TEXT NOT NULL DEFAULT 'TEXT',
    "profileType" TEXT NOT NULL DEFAULT 'STUDENT',
    "isRequired" BOOLEAN NOT NULL DEFAULT false,
    "allowedValues" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "validationRegex" TEXT,
    "visibilityScope" TEXT NOT NULL DEFAULT 'SELF_AND_ADMIN',
    "reportEligible" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomFieldDefinition_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateTable
CREATE TABLE "CustomFieldValue" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "definitionId" TEXT NOT NULL,
    "definitionVersion" INTEGER NOT NULL DEFAULT 1,
    "fieldKey" TEXT NOT NULL,
    "profileType" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "valueText" TEXT,
    "updatedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomFieldValue_pkey" PRIMARY KEY ("institution_id","id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Institution_slug_key" ON "Institution"("slug");

-- CreateIndex
CREATE INDEX "Department_institution_id_name_idx" ON "Department"("institution_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Department_institution_id_code_key" ON "Department"("institution_id", "code");

-- CreateIndex
CREATE INDEX "Course_institution_id_departmentId_idx" ON "Course"("institution_id", "departmentId");

-- CreateIndex
CREATE UNIQUE INDEX "Course_institution_id_code_key" ON "Course"("institution_id", "code");

-- CreateIndex
CREATE INDEX "User_institution_id_roleId_isActive_idx" ON "User"("institution_id", "roleId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "User_institution_id_email_key" ON "User"("institution_id", "email");

-- CreateIndex
CREATE UNIQUE INDEX "Role_institution_id_key_key" ON "Role"("institution_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "Permission_institution_id_key_key" ON "Permission"("institution_id", "key");

-- CreateIndex
CREATE INDEX "RolePermission_institution_id_permissionId_idx" ON "RolePermission"("institution_id", "permissionId");

-- CreateIndex
CREATE INDEX "StudentProfile_institution_id_createdAt_idx" ON "StudentProfile"("institution_id", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "StudentProfile_institution_id_userId_key" ON "StudentProfile"("institution_id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "StudentProfile_institution_id_enrollmentNumber_key" ON "StudentProfile"("institution_id", "enrollmentNumber");

-- CreateIndex
CREATE INDEX "StudentEducation_institution_id_studentProfileId_level_idx" ON "StudentEducation"("institution_id", "studentProfileId", "level");

-- CreateIndex
CREATE INDEX "Achievement_institution_id_studentProfileId_category_status_idx" ON "Achievement"("institution_id", "studentProfileId", "category", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Achievement_institution_id_studentProfileId_sourceEventId_key" ON "Achievement"("institution_id", "studentProfileId", "sourceEventId");

-- CreateIndex
CREATE INDEX "StudentCertification_institution_id_studentProfileId_idx" ON "StudentCertification"("institution_id", "studentProfileId");

-- CreateIndex
CREATE INDEX "StudentResearchPaper_institution_id_studentProfileId_idx" ON "StudentResearchPaper"("institution_id", "studentProfileId");

-- CreateIndex
CREATE INDEX "StudentPatent_institution_id_studentProfileId_idx" ON "StudentPatent"("institution_id", "studentProfileId");

-- CreateIndex
CREATE INDEX "StudentProject_institution_id_studentProfileId_idx" ON "StudentProject"("institution_id", "studentProfileId");

-- CreateIndex
CREATE INDEX "StudentInternship_institution_id_studentProfileId_idx" ON "StudentInternship"("institution_id", "studentProfileId");

-- CreateIndex
CREATE INDEX "StudentSkill_institution_id_studentProfileId_idx" ON "StudentSkill"("institution_id", "studentProfileId");

-- CreateIndex
CREATE INDEX "StudentSemesterRecord_institution_id_studentProfileId_idx" ON "StudentSemesterRecord"("institution_id", "studentProfileId");

-- CreateIndex
CREATE UNIQUE INDEX "StudentSemesterRecord_institution_id_studentProfileId_semes_key" ON "StudentSemesterRecord"("institution_id", "studentProfileId", "semesterNumber");

-- CreateIndex
CREATE INDEX "CriterionTag_institution_id_itemType_itemId_idx" ON "CriterionTag"("institution_id", "itemType", "itemId");

-- CreateIndex
CREATE INDEX "CriterionTag_institution_id_criterionCode_idx" ON "CriterionTag"("institution_id", "criterionCode");

-- CreateIndex
CREATE UNIQUE INDEX "FacultyProfile_institution_id_userId_key" ON "FacultyProfile"("institution_id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "FacultyProfile_institution_id_employeeId_key" ON "FacultyProfile"("institution_id", "employeeId");

-- CreateIndex
CREATE INDEX "FacultyEducation_institution_id_facultyProfileId_idx" ON "FacultyEducation"("institution_id", "facultyProfileId");

-- CreateIndex
CREATE INDEX "FacultyExperience_institution_id_facultyProfileId_type_idx" ON "FacultyExperience"("institution_id", "facultyProfileId", "type");

-- CreateIndex
CREATE INDEX "FacultyCertification_institution_id_facultyProfileId_idx" ON "FacultyCertification"("institution_id", "facultyProfileId");

-- CreateIndex
CREATE INDEX "FacultyResearchPaper_institution_id_facultyProfileId_idx" ON "FacultyResearchPaper"("institution_id", "facultyProfileId");

-- CreateIndex
CREATE INDEX "FacultyPatent_institution_id_facultyProfileId_idx" ON "FacultyPatent"("institution_id", "facultyProfileId");

-- CreateIndex
CREATE UNIQUE INDEX "EventCategoryConfig_institution_id_code_key" ON "EventCategoryConfig"("institution_id", "code");

-- CreateIndex
CREATE INDEX "Event_institution_id_departmentId_startsAt_idx" ON "Event"("institution_id", "departmentId", "startsAt");

-- CreateIndex
CREATE INDEX "Event_institution_id_status_startsAt_idx" ON "Event"("institution_id", "status", "startsAt");

-- CreateIndex
CREATE INDEX "EventParticipation_institution_id_eventId_role_idx" ON "EventParticipation"("institution_id", "eventId", "role");

-- CreateIndex
CREATE INDEX "EventParticipation_institution_id_eventId_registrationStatu_idx" ON "EventParticipation"("institution_id", "eventId", "registrationStatus");

-- CreateIndex
CREATE UNIQUE INDEX "EventParticipation_institution_id_eventId_userId_key" ON "EventParticipation"("institution_id", "eventId", "userId");

-- CreateIndex
CREATE INDEX "SavedReport_institution_id_createdAt_idx" ON "SavedReport"("institution_id", "createdAt");

-- CreateIndex
CREATE INDEX "ReportSnapshot_institution_id_entityType_createdAt_idx" ON "ReportSnapshot"("institution_id", "entityType", "createdAt");

-- CreateIndex
CREATE INDEX "InspectionCollection_institution_id_framework_createdAt_idx" ON "InspectionCollection"("institution_id", "framework", "createdAt");

-- CreateIndex
CREATE INDEX "ExportJob_institution_id_status_createdAt_idx" ON "ExportJob"("institution_id", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ExportJob_status_createdAt_idx" ON "ExportJob"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ImportJob_institution_id_status_createdAt_idx" ON "ImportJob"("institution_id", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ImportJob_status_createdAt_idx" ON "ImportJob"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ImportJob_institution_id_idempotencyKey_key" ON "ImportJob"("institution_id", "idempotencyKey");

-- CreateIndex
CREATE INDEX "ImportJobRow_institution_id_importJobId_status_idx" ON "ImportJobRow"("institution_id", "importJobId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ImportJobRow_institution_id_importJobId_rowNumber_key" ON "ImportJobRow"("institution_id", "importJobId", "rowNumber");

-- CreateIndex
CREATE INDEX "DataCollectionRequest_institution_id_targetUserId_status_idx" ON "DataCollectionRequest"("institution_id", "targetUserId", "status");

-- CreateIndex
CREATE INDEX "DataCollectionRequest_institution_id_status_dueDate_idx" ON "DataCollectionRequest"("institution_id", "status", "dueDate");

-- CreateIndex
CREATE INDEX "Document_institution_id_ownerUserId_idx" ON "Document"("institution_id", "ownerUserId");

-- CreateIndex
CREATE INDEX "Document_institution_id_entityType_entityId_idx" ON "Document"("institution_id", "entityType", "entityId");

-- CreateIndex
CREATE UNIQUE INDEX "Document_institution_id_pathname_key" ON "Document"("institution_id", "pathname");

-- CreateIndex
CREATE INDEX "AchievementCategoryConfig_institution_id_sortOrder_idx" ON "AchievementCategoryConfig"("institution_id", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "AchievementCategoryConfig_institution_id_code_key" ON "AchievementCategoryConfig"("institution_id", "code");

-- CreateIndex
CREATE INDEX "StudentPlacementOffer_institution_id_studentProfileId_statu_idx" ON "StudentPlacementOffer"("institution_id", "studentProfileId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "StudentGraduateOutcome_institution_id_studentProfileId_key" ON "StudentGraduateOutcome"("institution_id", "studentProfileId");

-- CreateIndex
CREATE INDEX "FacultyDevelopmentProgram_institution_id_facultyProfileId_idx" ON "FacultyDevelopmentProgram"("institution_id", "facultyProfileId");

-- CreateIndex
CREATE INDEX "FacultyTeachingLoad_institution_id_facultyProfileId_academi_idx" ON "FacultyTeachingLoad"("institution_id", "facultyProfileId", "academicYear");

-- CreateIndex
CREATE INDEX "CanonicalPublication_institution_id_publicationType_idx" ON "CanonicalPublication"("institution_id", "publicationType");

-- CreateIndex
CREATE UNIQUE INDEX "CanonicalPublication_institution_id_doi_key" ON "CanonicalPublication"("institution_id", "doi");

-- CreateIndex
CREATE INDEX "PublicationContributor_institution_id_facultyProfileId_idx" ON "PublicationContributor"("institution_id", "facultyProfileId");

-- CreateIndex
CREATE UNIQUE INDEX "PublicationContributor_institution_id_canonicalPublicationI_key" ON "PublicationContributor"("institution_id", "canonicalPublicationId", "facultyProfileId");

-- CreateIndex
CREATE INDEX "FacultyResearchGrant_institution_id_facultyProfileId_idx" ON "FacultyResearchGrant"("institution_id", "facultyProfileId");

-- CreateIndex
CREATE INDEX "FacultyConsultancy_institution_id_facultyProfileId_idx" ON "FacultyConsultancy"("institution_id", "facultyProfileId");

-- CreateIndex
CREATE INDEX "FacultyContribution_institution_id_facultyProfileId_contrib_idx" ON "FacultyContribution"("institution_id", "facultyProfileId", "contributionType");

-- CreateIndex
CREATE UNIQUE INDEX "FacultyContribution_institution_id_facultyProfileId_sourceE_key" ON "FacultyContribution"("institution_id", "facultyProfileId", "sourceEventId");

-- CreateIndex
CREATE INDEX "AcademicYear_institution_id_isCurrent_idx" ON "AcademicYear"("institution_id", "isCurrent");

-- CreateIndex
CREATE UNIQUE INDEX "AcademicYear_institution_id_label_key" ON "AcademicYear"("institution_id", "label");

-- CreateIndex
CREATE INDEX "Batch_institution_id_admissionYear_idx" ON "Batch"("institution_id", "admissionYear");

-- CreateIndex
CREATE UNIQUE INDEX "Batch_institution_id_name_key" ON "Batch"("institution_id", "name");

-- CreateIndex
CREATE INDEX "VerificationAssignment_institution_id_assignedToUserId_idx" ON "VerificationAssignment"("institution_id", "assignedToUserId");

-- CreateIndex
CREATE UNIQUE INDEX "VerificationAssignment_institution_id_itemType_itemId_key" ON "VerificationAssignment"("institution_id", "itemType", "itemId");

-- CreateIndex
CREATE INDEX "VerificationAuditLog_institution_id_itemType_itemId_idx" ON "VerificationAuditLog"("institution_id", "itemType", "itemId");

-- CreateIndex
CREATE INDEX "VerificationAuditLog_institution_id_createdAt_idx" ON "VerificationAuditLog"("institution_id", "createdAt");

-- CreateIndex
CREATE INDEX "LifecycleTransitionBatch_institution_id_createdAt_idx" ON "LifecycleTransitionBatch"("institution_id", "createdAt");

-- CreateIndex
CREATE INDEX "StudentLifecycleEvent_institution_id_studentProfileId_creat_idx" ON "StudentLifecycleEvent"("institution_id", "studentProfileId", "createdAt");

-- CreateIndex
CREATE INDEX "StudentLifecycleEvent_institution_id_eventType_academicYear_idx" ON "StudentLifecycleEvent"("institution_id", "eventType", "academicYearId");

-- CreateIndex
CREATE INDEX "FacultyLifecycleEvent_institution_id_facultyProfileId_creat_idx" ON "FacultyLifecycleEvent"("institution_id", "facultyProfileId", "createdAt");

-- CreateIndex
CREATE INDEX "ReviewerAssignmentRule_institution_id_isActive_departmentId_idx" ON "ReviewerAssignmentRule"("institution_id", "isActive", "departmentId");

-- CreateIndex
CREATE INDEX "DataCollectionTemplate_institution_id_createdAt_idx" ON "DataCollectionTemplate"("institution_id", "createdAt");

-- CreateIndex
CREATE INDEX "AdminReminderRule_institution_id_isActive_idx" ON "AdminReminderRule"("institution_id", "isActive");

-- CreateIndex
CREATE INDEX "CustomFieldDefinition_institution_id_profileType_isActive_idx" ON "CustomFieldDefinition"("institution_id", "profileType", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "CustomFieldDefinition_institution_id_profileType_fieldKey_key" ON "CustomFieldDefinition"("institution_id", "profileType", "fieldKey");

-- CreateIndex
CREATE INDEX "CustomFieldValue_institution_id_profileType_profileId_idx" ON "CustomFieldValue"("institution_id", "profileType", "profileId");

-- CreateIndex
CREATE UNIQUE INDEX "CustomFieldValue_institution_id_profileType_profileId_field_key" ON "CustomFieldValue"("institution_id", "profileType", "profileId", "fieldKey");

-- AddForeignKey
ALTER TABLE "Department" ADD CONSTRAINT "Department_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Course" ADD CONSTRAINT "Course_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Course" ADD CONSTRAINT "Course_institution_id_departmentId_fkey" FOREIGN KEY ("institution_id", "departmentId") REFERENCES "Department"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_institution_id_roleId_fkey" FOREIGN KEY ("institution_id", "roleId") REFERENCES "Role"("institution_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Role" ADD CONSTRAINT "Role_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Permission" ADD CONSTRAINT "Permission_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RolePermission" ADD CONSTRAINT "RolePermission_institution_id_roleId_fkey" FOREIGN KEY ("institution_id", "roleId") REFERENCES "Role"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RolePermission" ADD CONSTRAINT "RolePermission_institution_id_permissionId_fkey" FOREIGN KEY ("institution_id", "permissionId") REFERENCES "Permission"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentProfile" ADD CONSTRAINT "StudentProfile_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentProfile" ADD CONSTRAINT "StudentProfile_institution_id_userId_fkey" FOREIGN KEY ("institution_id", "userId") REFERENCES "User"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentProfile" ADD CONSTRAINT "StudentProfile_institution_id_departmentId_fkey" FOREIGN KEY ("institution_id", "departmentId") REFERENCES "Department"("institution_id", "id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentProfile" ADD CONSTRAINT "StudentProfile_institution_id_courseId_fkey" FOREIGN KEY ("institution_id", "courseId") REFERENCES "Course"("institution_id", "id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentEducation" ADD CONSTRAINT "StudentEducation_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentEducation" ADD CONSTRAINT "StudentEducation_institution_id_studentProfileId_fkey" FOREIGN KEY ("institution_id", "studentProfileId") REFERENCES "StudentProfile"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Achievement" ADD CONSTRAINT "Achievement_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Achievement" ADD CONSTRAINT "Achievement_institution_id_studentProfileId_fkey" FOREIGN KEY ("institution_id", "studentProfileId") REFERENCES "StudentProfile"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentCertification" ADD CONSTRAINT "StudentCertification_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentCertification" ADD CONSTRAINT "StudentCertification_institution_id_studentProfileId_fkey" FOREIGN KEY ("institution_id", "studentProfileId") REFERENCES "StudentProfile"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentResearchPaper" ADD CONSTRAINT "StudentResearchPaper_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentResearchPaper" ADD CONSTRAINT "StudentResearchPaper_institution_id_studentProfileId_fkey" FOREIGN KEY ("institution_id", "studentProfileId") REFERENCES "StudentProfile"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentPatent" ADD CONSTRAINT "StudentPatent_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentPatent" ADD CONSTRAINT "StudentPatent_institution_id_studentProfileId_fkey" FOREIGN KEY ("institution_id", "studentProfileId") REFERENCES "StudentProfile"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentProject" ADD CONSTRAINT "StudentProject_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentProject" ADD CONSTRAINT "StudentProject_institution_id_studentProfileId_fkey" FOREIGN KEY ("institution_id", "studentProfileId") REFERENCES "StudentProfile"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentInternship" ADD CONSTRAINT "StudentInternship_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentInternship" ADD CONSTRAINT "StudentInternship_institution_id_studentProfileId_fkey" FOREIGN KEY ("institution_id", "studentProfileId") REFERENCES "StudentProfile"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentSkill" ADD CONSTRAINT "StudentSkill_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentSkill" ADD CONSTRAINT "StudentSkill_institution_id_studentProfileId_fkey" FOREIGN KEY ("institution_id", "studentProfileId") REFERENCES "StudentProfile"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentSemesterRecord" ADD CONSTRAINT "StudentSemesterRecord_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentSemesterRecord" ADD CONSTRAINT "StudentSemesterRecord_institution_id_studentProfileId_fkey" FOREIGN KEY ("institution_id", "studentProfileId") REFERENCES "StudentProfile"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CriterionTag" ADD CONSTRAINT "CriterionTag_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultyProfile" ADD CONSTRAINT "FacultyProfile_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultyProfile" ADD CONSTRAINT "FacultyProfile_institution_id_userId_fkey" FOREIGN KEY ("institution_id", "userId") REFERENCES "User"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultyProfile" ADD CONSTRAINT "FacultyProfile_institution_id_departmentId_fkey" FOREIGN KEY ("institution_id", "departmentId") REFERENCES "Department"("institution_id", "id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultyEducation" ADD CONSTRAINT "FacultyEducation_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultyEducation" ADD CONSTRAINT "FacultyEducation_institution_id_facultyProfileId_fkey" FOREIGN KEY ("institution_id", "facultyProfileId") REFERENCES "FacultyProfile"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultyExperience" ADD CONSTRAINT "FacultyExperience_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultyExperience" ADD CONSTRAINT "FacultyExperience_institution_id_facultyProfileId_fkey" FOREIGN KEY ("institution_id", "facultyProfileId") REFERENCES "FacultyProfile"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultyCertification" ADD CONSTRAINT "FacultyCertification_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultyCertification" ADD CONSTRAINT "FacultyCertification_institution_id_facultyProfileId_fkey" FOREIGN KEY ("institution_id", "facultyProfileId") REFERENCES "FacultyProfile"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultyResearchPaper" ADD CONSTRAINT "FacultyResearchPaper_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultyResearchPaper" ADD CONSTRAINT "FacultyResearchPaper_institution_id_facultyProfileId_fkey" FOREIGN KEY ("institution_id", "facultyProfileId") REFERENCES "FacultyProfile"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultyPatent" ADD CONSTRAINT "FacultyPatent_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultyPatent" ADD CONSTRAINT "FacultyPatent_institution_id_facultyProfileId_fkey" FOREIGN KEY ("institution_id", "facultyProfileId") REFERENCES "FacultyProfile"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventCategoryConfig" ADD CONSTRAINT "EventCategoryConfig_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Event" ADD CONSTRAINT "Event_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Event" ADD CONSTRAINT "Event_institution_id_departmentId_fkey" FOREIGN KEY ("institution_id", "departmentId") REFERENCES "Department"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventParticipation" ADD CONSTRAINT "EventParticipation_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventParticipation" ADD CONSTRAINT "EventParticipation_institution_id_eventId_fkey" FOREIGN KEY ("institution_id", "eventId") REFERENCES "Event"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventParticipation" ADD CONSTRAINT "EventParticipation_institution_id_userId_fkey" FOREIGN KEY ("institution_id", "userId") REFERENCES "User"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedReport" ADD CONSTRAINT "SavedReport_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedReport" ADD CONSTRAINT "SavedReport_institution_id_createdByUserId_fkey" FOREIGN KEY ("institution_id", "createdByUserId") REFERENCES "User"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportSnapshot" ADD CONSTRAINT "ReportSnapshot_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InspectionCollection" ADD CONSTRAINT "InspectionCollection_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExportJob" ADD CONSTRAINT "ExportJob_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExportJob" ADD CONSTRAINT "ExportJob_institution_id_collectionId_fkey" FOREIGN KEY ("institution_id", "collectionId") REFERENCES "InspectionCollection"("institution_id", "id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportJob" ADD CONSTRAINT "ImportJob_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportJobRow" ADD CONSTRAINT "ImportJobRow_institution_id_importJobId_fkey" FOREIGN KEY ("institution_id", "importJobId") REFERENCES "ImportJob"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DataCollectionRequest" ADD CONSTRAINT "DataCollectionRequest_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_institution_id_ownerUserId_fkey" FOREIGN KEY ("institution_id", "ownerUserId") REFERENCES "User"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AchievementCategoryConfig" ADD CONSTRAINT "AchievementCategoryConfig_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentPlacementOffer" ADD CONSTRAINT "StudentPlacementOffer_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentPlacementOffer" ADD CONSTRAINT "StudentPlacementOffer_institution_id_studentProfileId_fkey" FOREIGN KEY ("institution_id", "studentProfileId") REFERENCES "StudentProfile"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentGraduateOutcome" ADD CONSTRAINT "StudentGraduateOutcome_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentGraduateOutcome" ADD CONSTRAINT "StudentGraduateOutcome_institution_id_studentProfileId_fkey" FOREIGN KEY ("institution_id", "studentProfileId") REFERENCES "StudentProfile"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultyDevelopmentProgram" ADD CONSTRAINT "FacultyDevelopmentProgram_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultyDevelopmentProgram" ADD CONSTRAINT "FacultyDevelopmentProgram_institution_id_facultyProfileId_fkey" FOREIGN KEY ("institution_id", "facultyProfileId") REFERENCES "FacultyProfile"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultyTeachingLoad" ADD CONSTRAINT "FacultyTeachingLoad_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultyTeachingLoad" ADD CONSTRAINT "FacultyTeachingLoad_institution_id_facultyProfileId_fkey" FOREIGN KEY ("institution_id", "facultyProfileId") REFERENCES "FacultyProfile"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CanonicalPublication" ADD CONSTRAINT "CanonicalPublication_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublicationContributor" ADD CONSTRAINT "PublicationContributor_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublicationContributor" ADD CONSTRAINT "PublicationContributor_institution_id_canonicalPublication_fkey" FOREIGN KEY ("institution_id", "canonicalPublicationId") REFERENCES "CanonicalPublication"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublicationContributor" ADD CONSTRAINT "PublicationContributor_institution_id_facultyProfileId_fkey" FOREIGN KEY ("institution_id", "facultyProfileId") REFERENCES "FacultyProfile"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultyResearchGrant" ADD CONSTRAINT "FacultyResearchGrant_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultyResearchGrant" ADD CONSTRAINT "FacultyResearchGrant_institution_id_facultyProfileId_fkey" FOREIGN KEY ("institution_id", "facultyProfileId") REFERENCES "FacultyProfile"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultyConsultancy" ADD CONSTRAINT "FacultyConsultancy_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultyConsultancy" ADD CONSTRAINT "FacultyConsultancy_institution_id_facultyProfileId_fkey" FOREIGN KEY ("institution_id", "facultyProfileId") REFERENCES "FacultyProfile"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultyContribution" ADD CONSTRAINT "FacultyContribution_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultyContribution" ADD CONSTRAINT "FacultyContribution_institution_id_facultyProfileId_fkey" FOREIGN KEY ("institution_id", "facultyProfileId") REFERENCES "FacultyProfile"("institution_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AcademicYear" ADD CONSTRAINT "AcademicYear_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Batch" ADD CONSTRAINT "Batch_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VerificationAssignment" ADD CONSTRAINT "VerificationAssignment_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VerificationAuditLog" ADD CONSTRAINT "VerificationAuditLog_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LifecycleTransitionBatch" ADD CONSTRAINT "LifecycleTransitionBatch_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentLifecycleEvent" ADD CONSTRAINT "StudentLifecycleEvent_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultyLifecycleEvent" ADD CONSTRAINT "FacultyLifecycleEvent_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewerAssignmentRule" ADD CONSTRAINT "ReviewerAssignmentRule_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DataCollectionTemplate" ADD CONSTRAINT "DataCollectionTemplate_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdminReminderRule" ADD CONSTRAINT "AdminReminderRule_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InstitutionConfig" ADD CONSTRAINT "InstitutionConfig_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomFieldDefinition" ADD CONSTRAINT "CustomFieldDefinition_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomFieldValue" ADD CONSTRAINT "CustomFieldValue_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;
