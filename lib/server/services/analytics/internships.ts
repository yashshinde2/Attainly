import 'server-only'
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/server/db'
import type { AnalyticsMetricResult } from '@/lib/analytics/types'
import { computeNumericStats, type ResolvedAnalyticsScope } from './scope'

export interface InternshipAnalyticsResult {
  totalInternships: AnalyticsMetricResult<number>
  uniqueStudents: AnalyticsMetricResult<number>
  distinctEmployers: AnalyticsMetricResult<number>
  durationDaysStats: AnalyticsMetricResult<{
    min: number
    max: number
    mean: number
    median: number
  }>
  paidVsUnpaid: {
    paidCount: number
    unpaidOrUnspecifiedCount: number
  }
  byDepartment: Array<{
    departmentId: string | null
    departmentCode: string
    totalInternships: number
    uniqueStudents: number
  }>
}

/**
 * Authoritative SQL-aggregated Internship analytics.
 * Preserves multiple internships per student and excludes missing/invalid date spans from duration stats.
 */
export async function getInternshipAnalytics(
  scope: ResolvedAnalyticsScope,
): Promise<InternshipAnalyticsResult> {
  const { institutionId, departmentIds, dateFrom, dateTo, verificationMode } = scope
  const deptCond = departmentIds
    ? Prisma.sql`AND sp."departmentId" = ANY(${departmentIds}::text[])`
    : Prisma.empty
  const verCond =
    verificationMode === 'VERIFIED_ONLY'
      ? Prisma.sql`AND t."verificationStatus" = 'VERIFIED'`
      : Prisma.empty
  const dateCond =
    dateFrom && dateTo
      ? Prisma.sql`AND t."startDate" >= ${dateFrom} AND t."startDate" <= ${dateTo}`
      : Prisma.empty

  const [[summary], deptRows, durationRows] = await Promise.all([
    prisma.$queryRaw<
      Array<{
        total_internships: number
        unique_students: number
        distinct_employers: number
        paid_count: number
        unpaid_or_unspecified: number
      }>
    >`
      SELECT
        COUNT(t.id)::int AS total_internships,
        COUNT(DISTINCT t."studentProfileId")::int AS unique_students,
        COUNT(DISTINCT LOWER(TRIM(t.organization))) FILTER (WHERE TRIM(t.organization) <> '')::int AS distinct_employers,
        COUNT(*) FILTER (
          WHERE t."stipendAmount" IS NOT NULL
            AND TRIM(t."stipendAmount") <> ''
            AND TRIM(t."stipendAmount") !~* '^(0+(\\.0+)?|unpaid|none|na|n/a|nil)$'
        )::int AS paid_count,
        COUNT(*) FILTER (
          WHERE t."stipendAmount" IS NULL
            OR TRIM(t."stipendAmount") = ''
            OR TRIM(t."stipendAmount") ~* '^(0+(\\.0+)?|unpaid|none|na|n/a|nil)$'
        )::int AS unpaid_or_unspecified
      FROM "StudentInternship" t
      JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId"
      WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${dateCond}
    `,
    prisma.$queryRaw<
      Array<{
        department_id: string | null
        department_code: string
        total_internships: number
        unique_students: number
      }>
    >`
      SELECT
        sp."departmentId" AS department_id,
        COALESCE(d.code, 'UNASSIGNED') AS department_code,
        COUNT(t.id)::int AS total_internships,
        COUNT(DISTINCT t."studentProfileId")::int AS unique_students
      FROM "StudentInternship" t
      JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId"
      LEFT JOIN "Department" d ON d.institution_id = sp.institution_id AND d.id = sp."departmentId"
      WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${dateCond}
      GROUP BY sp."departmentId", d.code
      ORDER BY department_code ASC
    `,
    prisma.$queryRaw<Array<{ days: number }>>`
      SELECT EXTRACT(EPOCH FROM (t."endDate" - t."startDate"))::float8 / 86400.0 AS days
      FROM "StudentInternship" t
      JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId"
      WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${dateCond}
        AND t."startDate" IS NOT NULL
        AND t."endDate" IS NOT NULL
        AND t."endDate" >= t."startDate"
    `,
  ])

  const validDays = durationRows
    .map((r) => Number(r.days))
    .filter((d) => Number.isFinite(d) && d >= 0 && d <= 730)
  const durationStats = computeNumericStats(validDays)

  return {
    totalInternships: {
      key: 'internships.total',
      label: 'Qualifying Internships',
      state: summary.total_internships > 0 ? 'AVAILABLE' : 'NO_DATA',
      value: summary.total_internships,
      countingUnit: 'internship',
      verificationPolicy: verificationMode,
      dateField: 'startDate',
      additiveAcrossDepartments: true,
    },
    uniqueStudents: {
      key: 'internships.unique_students',
      label: 'Unique Interning Students',
      state: summary.unique_students > 0 ? 'AVAILABLE' : 'NO_DATA',
      value: summary.unique_students,
      countingUnit: 'student',
      distinctIdentity: 'StudentProfile.id',
      verificationPolicy: verificationMode,
      dateField: 'startDate',
      additiveAcrossDepartments: true,
    },
    distinctEmployers: {
      key: 'internships.distinct_employers',
      label: 'Distinct Internship Employers',
      state: summary.distinct_employers > 0 ? 'AVAILABLE' : 'NO_DATA',
      value: summary.distinct_employers,
      countingUnit: 'organization',
      distinctIdentity: 'LOWER(TRIM(organization))',
      verificationPolicy: verificationMode,
      dateField: 'startDate',
      additiveAcrossDepartments: false,
    },
    durationDaysStats: {
      key: 'internships.duration_days',
      label: 'Internship Duration Statistics (Days)',
      state: durationStats ? 'AVAILABLE' : 'NO_DATA',
      value: durationStats
        ? {
            min: durationStats.min,
            max: durationStats.max,
            mean: durationStats.mean,
            median: durationStats.median,
          }
        : null,
      countingUnit: 'days',
      qualifyingCount: validDays.length,
      excludedCount: Math.max(0, summary.total_internships - validDays.length),
      verificationPolicy: verificationMode,
      dateField: 'startDate..endDate',
      additiveAcrossDepartments: false,
    },
    paidVsUnpaid: {
      paidCount: summary.paid_count,
      unpaidOrUnspecifiedCount: summary.unpaid_or_unspecified,
    },
    byDepartment: deptRows.map((r) => ({
      departmentId: r.department_id,
      departmentCode: r.department_code,
      totalInternships: r.total_internships,
      uniqueStudents: r.unique_students,
    })),
  }
}
