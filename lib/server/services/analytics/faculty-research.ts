import 'server-only'
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/server/db'
import { buildIntervalPredicate, type ResolvedAnalyticsScope } from './scope'

export interface FacultyResearchAnalyticsResult {
  headcount: number
  fdpCount: number
  canonicalPublications: number
  canonicalPublicationsByDepartment: Array<{
    departmentId: string | null
    departmentCode: string
    uniquePublicationCount: number
  }>
  publicationsAdditiveAcrossDepartments: false
  researchGrantsCount: number
  patentsCount: number
  consultanciesCount: number
  contributionsCount: number
  dateSemanticsNote: string
}

/**
 * A05: Authoritative SQL-aggregated Faculty & Research analytics.
 * Uses official business dates (startDate, publishedAt, filedAt) instead of createdAt.
 * Preserves canonical publication deduplication (non-additive across departments).
 */
export async function getFacultyResearchAnalytics(
  scope: ResolvedAnalyticsScope,
): Promise<FacultyResearchAnalyticsResult> {
  const { institutionId, departmentIds, verificationMode } = scope
  const deptCond = departmentIds
    ? Prisma.sql`AND fp."departmentId" = ANY(${departmentIds}::text[])`
    : Prisma.empty
  const verCond =
    verificationMode === 'VERIFIED_ONLY'
      ? Prisma.sql`AND t."verificationStatus" = 'VERIFIED'`
      : Prisma.empty
  const pubDateCond = buildIntervalPredicate(Prisma.sql`t."publishedAt"`, scope)
  const fdpDateCond = buildIntervalPredicate(Prisma.sql`t."startDate"`, scope)
  const grantDateCond = buildIntervalPredicate(Prisma.sql`t."startDate"`, scope)
  const patentDateCond = buildIntervalPredicate(Prisma.sql`t."filedAt"`, scope)
  const consultancyDateCond = buildIntervalPredicate(Prisma.sql`t."startDate"`, scope)
  const contributionDateCond = buildIntervalPredicate(Prisma.sql`t."startDate"`, scope)

  const pubDeptFilter = departmentIds
    ? Prisma.sql`AND EXISTS (
        SELECT 1 FROM "PublicationContributor" pc
        JOIN "FacultyProfile" fp2 ON fp2.institution_id = pc.institution_id AND fp2.id = pc."facultyProfileId"
        WHERE pc.institution_id = t.institution_id
          AND pc."canonicalPublicationId" = t.id
          AND fp2."departmentId" = ANY(${departmentIds}::text[])
      )`
    : Prisma.empty

  const [[row], pubDeptRows] = await Promise.all([
    prisma.$queryRaw<
      Array<{
        headcount: number
        fdp_count: number
        canonical_pubs: number
        grants_count: number
        patents_count: number
        consultancies_count: number
        contributions_count: number
      }>
    >`
      SELECT
        (SELECT COUNT(*)::int FROM "FacultyProfile" fp WHERE fp.institution_id = ${institutionId} ${deptCond}) AS headcount,
        (SELECT COUNT(*)::int FROM "FacultyDevelopmentProgram" t JOIN "FacultyProfile" fp ON fp.institution_id = t.institution_id AND fp.id = t."facultyProfileId" WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${fdpDateCond}) AS fdp_count,
        (SELECT COUNT(DISTINCT t.id)::int FROM "CanonicalPublication" t WHERE t.institution_id = ${institutionId} ${verCond} ${pubDateCond} ${pubDeptFilter}) AS canonical_pubs,
        (SELECT COUNT(*)::int FROM "FacultyResearchGrant" t JOIN "FacultyProfile" fp ON fp.institution_id = t.institution_id AND fp.id = t."facultyProfileId" WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${grantDateCond}) AS grants_count,
        (SELECT COUNT(*)::int FROM "FacultyPatent" t JOIN "FacultyProfile" fp ON fp.institution_id = t.institution_id AND fp.id = t."facultyProfileId" WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${patentDateCond}) AS patents_count,
        (SELECT COUNT(*)::int FROM "FacultyConsultancy" t JOIN "FacultyProfile" fp ON fp.institution_id = t.institution_id AND fp.id = t."facultyProfileId" WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${consultancyDateCond}) AS consultancies_count,
        (SELECT COUNT(*)::int FROM "FacultyContribution" t JOIN "FacultyProfile" fp ON fp.institution_id = t.institution_id AND fp.id = t."facultyProfileId" WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${contributionDateCond}) AS contributions_count
    `,
    prisma.$queryRaw<
      Array<{ department_id: string | null; department_code: string; unique_pub_count: number }>
    >`
      SELECT
        fp."departmentId" AS department_id,
        COALESCE(d.code, 'UNASSIGNED') AS department_code,
        COUNT(DISTINCT t.id)::int AS unique_pub_count
      FROM "CanonicalPublication" t
      JOIN "PublicationContributor" pc ON pc.institution_id = t.institution_id AND pc."canonicalPublicationId" = t.id
      JOIN "FacultyProfile" fp ON fp.institution_id = pc.institution_id AND fp.id = pc."facultyProfileId"
      LEFT JOIN "Department" d ON d.institution_id = fp.institution_id AND d.id = fp."departmentId"
      WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${pubDateCond}
      GROUP BY fp."departmentId", d.code
      ORDER BY department_code ASC
    `,
  ])

  return {
    headcount: row.headcount,
    fdpCount: row.fdp_count,
    canonicalPublications: row.canonical_pubs,
    canonicalPublicationsByDepartment: pubDeptRows.map((r) => ({
      departmentId: r.department_id,
      departmentCode: r.department_code,
      uniquePublicationCount: r.unique_pub_count,
    })),
    publicationsAdditiveAcrossDepartments: false,
    researchGrantsCount: row.grants_count,
    patentsCount: row.patents_count,
    consultanciesCount: row.consultancies_count,
    contributionsCount: row.contributions_count,
    dateSemanticsNote:
      'Uses official business dates (publishedAt, startDate, filedAt); department publication counts are non-additive across co-authored cross-department papers.',
  }
}
