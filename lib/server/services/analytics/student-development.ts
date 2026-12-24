import 'server-only'
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/server/db'
import { buildIntervalPredicate, type ResolvedAnalyticsScope } from './scope'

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
  uniqueEngagedStudents: number
  studentsWithNoEngagement: number
  dateSemanticsNote: string
}

/**
 * A04 & A05: Authoritative SQL-aggregated Student Development analytics.
 * Uses official business dates (issuedAt, awardedAt, publishedAt, filedAt, recordedAt, Event.startsAt)
 * instead of createdAt, and computes engagement strictly over qualifying attendance/verified records.
 */
export async function getStudentDevelopmentAnalytics(
  scope: ResolvedAnalyticsScope,
): Promise<StudentDevelopmentAnalyticsResult> {
  const { institutionId, departmentIds, verificationMode } = scope
  const deptCond = departmentIds
    ? Prisma.sql`AND sp."departmentId" = ANY(${departmentIds}::text[])`
    : Prisma.empty
  const verCond =
    verificationMode === 'VERIFIED_ONLY'
      ? Prisma.sql`AND t."verificationStatus" = 'VERIFIED'`
      : Prisma.empty
  const achDateCond = buildIntervalPredicate(Prisma.sql`t."awardedAt"`, scope)
  const certDateCond = buildIntervalPredicate(Prisma.sql`t."issuedAt"`, scope)
  const paperDateCond = buildIntervalPredicate(Prisma.sql`t."publishedAt"`, scope)
  const patentDateCond = buildIntervalPredicate(Prisma.sql`t."filedAt"`, scope)
  const outcomeDateCond = buildIntervalPredicate(Prisma.sql`t."recordedAt"`, scope)
  const evtDateCond = buildIntervalPredicate(Prisma.sql`e."startsAt"`, scope)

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
      engaged_count: number
    }>
  >`
    SELECT
      (SELECT COUNT(*)::int FROM "StudentProfile" sp WHERE sp.institution_id = ${institutionId} ${deptCond}) AS total_students,
      (SELECT COUNT(*)::int FROM "StudentCertification" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${certDateCond}) AS cert_count,
      (SELECT COUNT(DISTINCT t."studentProfileId")::int FROM "StudentCertification" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${certDateCond}) AS unique_certified,
      (SELECT COUNT(*)::int FROM "Achievement" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${achDateCond}) AS ach_count,
      (SELECT COUNT(*)::int FROM "Achievement" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} AND t.category IN ('SPORTS', 'CULTURAL') ${deptCond} ${verCond} ${achDateCond}) AS sc_ach_count,
      (SELECT COUNT(DISTINCT t."studentProfileId")::int FROM "Achievement" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} AND t.category IN ('SPORTS', 'CULTURAL') ${deptCond} ${verCond} ${achDateCond}) AS sc_unique_students,
      (SELECT COUNT(*)::int FROM "StudentResearchPaper" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${paperDateCond}) AS paper_count,
      (SELECT COUNT(*)::int FROM "StudentPatent" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${patentDateCond}) AS patent_count,
      (SELECT COUNT(*)::int FROM "StudentGraduateOutcome" t JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId" WHERE t.institution_id = ${institutionId} AND t."outcomeType" = 'HIGHER_STUDIES' ${deptCond} ${verCond} ${outcomeDateCond}) AS higher_studies_count,
      (SELECT COUNT(*)::int FROM "StudentProfile" sp WHERE sp.institution_id = ${institutionId} ${deptCond} AND (
        EXISTS (SELECT 1 FROM "Achievement" t WHERE t.institution_id = sp.institution_id AND t."studentProfileId" = sp.id ${verCond} ${achDateCond}) OR
        EXISTS (SELECT 1 FROM "StudentCertification" t WHERE t.institution_id = sp.institution_id AND t."studentProfileId" = sp.id ${verCond} ${certDateCond}) OR
        EXISTS (SELECT 1 FROM "StudentResearchPaper" t WHERE t.institution_id = sp.institution_id AND t."studentProfileId" = sp.id ${verCond} ${paperDateCond}) OR
        EXISTS (SELECT 1 FROM "EventParticipation" ep JOIN "Event" e ON e.institution_id = ep.institution_id AND e.id = ep."eventId" WHERE ep.institution_id = sp.institution_id AND ep."userId" = sp."userId" AND ep."registrationStatus" <> 'CANCELLED' AND ep."attendanceStatus" IN ('PRESENT', 'ATTENDED') ${evtDateCond})
      )) AS engaged_count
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
    uniqueEngagedStudents: row.engaged_count,
    studentsWithNoEngagement: Math.max(0, row.total_students - row.engaged_count),
    dateSemanticsNote:
      'Uses official business dates (awardedAt, issuedAt, publishedAt, filedAt, recordedAt, Event.startsAt); records missing official dates are excluded when a date window is active.',
  }
}
