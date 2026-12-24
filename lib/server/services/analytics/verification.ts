import 'server-only'
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/server/db'
import type { ResolvedAnalyticsScope } from './scope'

export interface VerificationAnalyticsResult {
  verifiedCount: number
  pendingCount: number
  rejectedCount: number
  overduePending7dCount: number
  missingEvidenceCount: number
  /** Clearly discloses that verification queue counts reflect current operational workload. */
  scopeNote: string
}

/**
 * A02: Authoritative SQL-aggregated Verification & Data Quality analytics.
 * Covers ALL 15 verification entity types matching Admin Command Overview & Verification Center.
 */
export async function getVerificationAnalytics(
  scope: ResolvedAnalyticsScope,
): Promise<VerificationAnalyticsResult> {
  const { institutionId, departmentIds } = scope
  const deptCondStudent = departmentIds
    ? Prisma.sql`AND sp."departmentId" = ANY(${departmentIds}::text[])`
    : Prisma.empty
  const deptCondFaculty = departmentIds
    ? Prisma.sql`AND fp."departmentId" = ANY(${departmentIds}::text[])`
    : Prisma.empty
  const deptCondPub = departmentIds
    ? Prisma.sql`AND EXISTS (
        SELECT 1 FROM "PublicationContributor" pc
        JOIN "FacultyProfile" fp2 ON fp2.institution_id = pc.institution_id AND fp2.id = pc."facultyProfileId"
        WHERE pc.institution_id = t.institution_id AND pc."canonicalPublicationId" = t.id
          AND fp2."departmentId" = ANY(${departmentIds}::text[])
      )`
    : Prisma.empty
  const cutoff7Days = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)

  const sumForStatus = (status: 'VERIFIED' | 'PENDING' | 'REJECTED', overdueOnly = false) => {
    const ageCond = overdueOnly ? Prisma.sql`AND t."createdAt" < ${cutoff7Days}` : Prisma.empty
    return Prisma.sql`(
      (SELECT COUNT(*)::int FROM "Achievement" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} AND t."verificationStatus" = ${status}::"VerificationStatus" ${ageCond} ${deptCondStudent}) +
      (SELECT COUNT(*)::int FROM "StudentCertification" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} AND t."verificationStatus" = ${status}::"VerificationStatus" ${ageCond} ${deptCondStudent}) +
      (SELECT COUNT(*)::int FROM "StudentResearchPaper" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} AND t."verificationStatus" = ${status}::"VerificationStatus" ${ageCond} ${deptCondStudent}) +
      (SELECT COUNT(*)::int FROM "StudentPatent" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} AND t."verificationStatus" = ${status}::"VerificationStatus" ${ageCond} ${deptCondStudent}) +
      (SELECT COUNT(*)::int FROM "StudentInternship" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} AND t."verificationStatus" = ${status}::"VerificationStatus" ${ageCond} ${deptCondStudent}) +
      (SELECT COUNT(*)::int FROM "StudentPlacementOffer" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} AND t."verificationStatus" = ${status}::"VerificationStatus" ${ageCond} ${deptCondStudent}) +
      (SELECT COUNT(*)::int FROM "StudentGraduateOutcome" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} AND t."verificationStatus" = ${status}::"VerificationStatus" ${ageCond} ${deptCondStudent}) +
      (SELECT COUNT(*)::int FROM "FacultyCertification" t JOIN "FacultyProfile" fp ON fp.institution_id = t.institution_id AND fp.id = t."facultyProfileId" WHERE t.institution_id = ${institutionId} AND t."verificationStatus" = ${status}::"VerificationStatus" ${ageCond} ${deptCondFaculty}) +
      (SELECT COUNT(*)::int FROM "FacultyResearchPaper" t JOIN "FacultyProfile" fp ON fp.institution_id = t.institution_id AND fp.id = t."facultyProfileId" WHERE t.institution_id = ${institutionId} AND t."verificationStatus" = ${status}::"VerificationStatus" ${ageCond} ${deptCondFaculty}) +
      (SELECT COUNT(*)::int FROM "FacultyPatent" t JOIN "FacultyProfile" fp ON fp.institution_id = t.institution_id AND fp.id = t."facultyProfileId" WHERE t.institution_id = ${institutionId} AND t."verificationStatus" = ${status}::"VerificationStatus" ${ageCond} ${deptCondFaculty}) +
      (SELECT COUNT(*)::int FROM "FacultyDevelopmentProgram" t JOIN "FacultyProfile" fp ON fp.institution_id = t.institution_id AND fp.id = t."facultyProfileId" WHERE t.institution_id = ${institutionId} AND t."verificationStatus" = ${status}::"VerificationStatus" ${ageCond} ${deptCondFaculty}) +
      (SELECT COUNT(*)::int FROM "CanonicalPublication" t WHERE t.institution_id = ${institutionId} AND t."verificationStatus" = ${status}::"VerificationStatus" ${ageCond} ${deptCondPub}) +
      (SELECT COUNT(*)::int FROM "FacultyResearchGrant" t JOIN "FacultyProfile" fp ON fp.institution_id = t.institution_id AND fp.id = t."facultyProfileId" WHERE t.institution_id = ${institutionId} AND t."verificationStatus" = ${status}::"VerificationStatus" ${ageCond} ${deptCondFaculty}) +
      (SELECT COUNT(*)::int FROM "FacultyConsultancy" t JOIN "FacultyProfile" fp ON fp.institution_id = t.institution_id AND fp.id = t."facultyProfileId" WHERE t.institution_id = ${institutionId} AND t."verificationStatus" = ${status}::"VerificationStatus" ${ageCond} ${deptCondFaculty}) +
      (SELECT COUNT(*)::int FROM "FacultyContribution" t JOIN "FacultyProfile" fp ON fp.institution_id = t.institution_id AND fp.id = t."facultyProfileId" WHERE t.institution_id = ${institutionId} AND t."verificationStatus" = ${status}::"VerificationStatus" ${ageCond} ${deptCondFaculty})
    )`
  }

  const [row] = await prisma.$queryRaw<
    Array<{
      verified_count: number
      pending_count: number
      rejected_count: number
      overdue_count: number
      missing_evidence_count: number
    }>
  >`
    SELECT
      ${sumForStatus('VERIFIED')} AS verified_count,
      ${sumForStatus('PENDING')} AS pending_count,
      ${sumForStatus('REJECTED')} AS rejected_count,
      ${sumForStatus('PENDING', true)} AS overdue_count,
      (
        (SELECT COUNT(*)::int FROM "StudentCertification" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} AND t."fileUrl" IS NULL ${deptCondStudent}) +
        (SELECT COUNT(*)::int FROM "StudentResearchPaper" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} AND t."fileUrl" IS NULL ${deptCondStudent}) +
        (SELECT COUNT(*)::int FROM "FacultyDevelopmentProgram" t JOIN "FacultyProfile" fp ON fp.institution_id = t.institution_id AND fp.id = t."facultyProfileId" WHERE t.institution_id = ${institutionId} AND t."documentUrl" IS NULL ${deptCondFaculty}) +
        (SELECT COUNT(*)::int FROM "CanonicalPublication" t WHERE t.institution_id = ${institutionId} AND t."fileUrl" IS NULL ${deptCondPub})
      ) AS missing_evidence_count
  `

  return {
    verifiedCount: row.verified_count,
    pendingCount: row.pending_count,
    rejectedCount: row.rejected_count,
    overduePending7dCount: row.overdue_count,
    missingEvidenceCount: row.missing_evidence_count,
    scopeNote:
      'Current operational workload across all 15 supported verification entity types (independent of historical academic-year filter).',
  }
}
