import 'server-only'
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/server/db'
import type { ResolvedAnalyticsScope } from './scope'

export interface StudentDevelopmentAnalyticsResult {
  totalStudents: number
  certificationsCount: number
  uniqueCertifiedStudents: number
  achievementsCount: number
  sportsCulturalAchievementsCount: number
  sportsCulturalUniqueStudents: number
  researchPapersCount: number
  patentsCount: number
  higherStudiesCount: number
  studentsWithNoEngagement: number
}

/**
 * Authoritative SQL-aggregated Student Development analytics.
 */
export async function getStudentDevelopmentAnalytics(
  scope: ResolvedAnalyticsScope,
): Promise<StudentDevelopmentAnalyticsResult> {
  const { institutionId, departmentIds, dateFrom, dateTo, verificationMode } = scope
  const deptCond = departmentIds
    ? Prisma.sql`AND sp."departmentId" = ANY(${departmentIds}::text[])`
    : Prisma.empty
  const verCond =
    verificationMode === 'VERIFIED_ONLY'
      ? Prisma.sql`AND t."verificationStatus" = 'VERIFIED'`
      : Prisma.empty
  const achDateCond =
    dateFrom && dateTo
      ? Prisma.sql`AND t."awardedAt" >= ${dateFrom} AND t."awardedAt" <= ${dateTo}`
      : Prisma.empty
  const createdDateCond =
    dateFrom && dateTo
      ? Prisma.sql`AND t."createdAt" >= ${dateFrom} AND t."createdAt" <= ${dateTo}`
      : Prisma.empty

  const [row] = await prisma.$queryRaw<
    Array<{
      total_students: number
      cert_count: number
      unique_certified: number
      ach_count: number
      sc_ach_count: number
      sc_unique_students: number
      paper_count: number
      patent_count: number
      higher_studies_count: number
      no_engagement_count: number
    }>
  >`
    SELECT
      (SELECT COUNT(*)::int FROM "StudentProfile" sp WHERE sp.institution_id = ${institutionId} ${deptCond}) AS total_students,
      (SELECT COUNT(*)::int FROM "StudentCertification" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${createdDateCond}) AS cert_count,
      (SELECT COUNT(DISTINCT t."studentProfileId")::int FROM "StudentCertification" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${createdDateCond}) AS unique_certified,
      (SELECT COUNT(*)::int FROM "Achievement" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${achDateCond}) AS ach_count,
      (SELECT COUNT(*)::int FROM "Achievement" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} AND t.category IN ('SPORTS', 'CULTURAL') ${deptCond} ${verCond} ${achDateCond}) AS sc_ach_count,
      (SELECT COUNT(DISTINCT t."studentProfileId")::int FROM "Achievement" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} AND t.category IN ('SPORTS', 'CULTURAL') ${deptCond} ${verCond} ${achDateCond}) AS sc_unique_students,
      (SELECT COUNT(*)::int FROM "StudentResearchPaper" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${createdDateCond}) AS paper_count,
      (SELECT COUNT(*)::int FROM "StudentPatent" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${createdDateCond}) AS patent_count,
      (SELECT COUNT(*)::int FROM "StudentGraduateOutcome" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} AND t."outcomeType" = 'HIGHER_STUDIES' ${deptCond} ${verCond} ${createdDateCond}) AS higher_studies_count,
      (SELECT COUNT(*)::int FROM "StudentProfile" sp WHERE sp.institution_id = ${institutionId} ${deptCond} AND NOT (
        EXISTS (SELECT 1 FROM "Achievement" a WHERE a.institution_id = sp.institution_id AND a."studentProfileId" = sp.id) OR
        EXISTS (SELECT 1 FROM "StudentCertification" c WHERE c.institution_id = sp.institution_id AND c."studentProfileId" = sp.id) OR
        EXISTS (SELECT 1 FROM "StudentProject" p WHERE p.institution_id = sp.institution_id AND p."studentProfileId" = sp.id) OR
        EXISTS (SELECT 1 FROM "EventParticipation" ep WHERE ep.institution_id = sp.institution_id AND ep."userId" = sp."userId" AND ep."registrationStatus" <> 'CANCELLED')
      )) AS no_engagement_count
  `

  return {
    totalStudents: row.total_students,
    certificationsCount: row.cert_count,
    uniqueCertifiedStudents: row.unique_certified,
    achievementsCount: row.ach_count,
    sportsCulturalAchievementsCount: row.sc_ach_count,
    sportsCulturalUniqueStudents: row.sc_unique_students,
    researchPapersCount: row.paper_count,
    patentsCount: row.patent_count,
    higherStudiesCount: row.higher_studies_count,
    studentsWithNoEngagement: row.no_engagement_count,
  }
}
