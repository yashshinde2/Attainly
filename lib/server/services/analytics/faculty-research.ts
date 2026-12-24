import 'server-only'
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/server/db'
import type { ResolvedAnalyticsScope } from './scope'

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
}

/**
 * Authoritative SQL-aggregated Faculty & Research analytics.
 * Preserves canonical publication deduplication:
 * - Institution total = COUNT(DISTINCT cp.id)
 * - Department total = COUNT(DISTINCT cp.id) per contributing author's department
 * Cross-department co-authored papers count once per department and once at institution level.
 */
export async function getFacultyResearchAnalytics(
  scope: ResolvedAnalyticsScope,
): Promise<FacultyResearchAnalyticsResult> {
  const { institutionId, departmentIds, dateFrom, dateTo, verificationMode } = scope
  const deptCond = departmentIds
    ? Prisma.sql`AND fp."departmentId" = ANY(${departmentIds}::text[])`
    : Prisma.empty
  const verCond =
    verificationMode === 'VERIFIED_ONLY'
      ? Prisma.sql`AND t."verificationStatus" = 'VERIFIED'`
      : Prisma.empty
  const pubDateCond =
    dateFrom && dateTo
      ? Prisma.sql`AND t."publishedAt" >= ${dateFrom} AND t."publishedAt" <= ${dateTo}`
      : Prisma.empty
  const createdDateCond =
    dateFrom && dateTo
      ? Prisma.sql`AND t."createdAt" >= ${dateFrom} AND t."createdAt" <= ${dateTo}`
      : Prisma.empty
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
        (SELECT COUNT(*)::int FROM "FacultyDevelopmentProgram" t JOIN "FacultyProfile" fp ON fp.institution_id = t.institution_id AND fp.id = t."facultyProfileId" WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${createdDateCond}) AS fdp_count,
        (SELECT COUNT(DISTINCT t.id)::int FROM "CanonicalPublication" t WHERE t.institution_id = ${institutionId} ${verCond} ${pubDateCond} ${pubDeptFilter}) AS canonical_pubs,
        (SELECT COUNT(*)::int FROM "FacultyResearchGrant" t JOIN "FacultyProfile" fp ON fp.institution_id = t.institution_id AND fp.id = t."facultyProfileId" WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${createdDateCond}) AS grants_count,
        (SELECT COUNT(*)::int FROM "FacultyPatent" t JOIN "FacultyProfile" fp ON fp.institution_id = t.institution_id AND fp.id = t."facultyProfileId" WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${createdDateCond}) AS patents_count,
        (SELECT COUNT(*)::int FROM "FacultyConsultancy" t JOIN "FacultyProfile" fp ON fp.institution_id = t.institution_id AND fp.id = t."facultyProfileId" WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${createdDateCond}) AS consultancies_count,
        (SELECT COUNT(*)::int FROM "FacultyContribution" t JOIN "FacultyProfile" fp ON fp.institution_id = t.institution_id AND fp.id = t."facultyProfileId" WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${createdDateCond}) AS contributions_count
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
  }
}
