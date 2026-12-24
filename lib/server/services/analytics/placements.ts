import 'server-only'
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/server/db'
import type { AnalyticsMetricResult } from '@/lib/analytics/types'
import {
  computeNumericStats,
  parseSafeLpaAmount,
  type ResolvedAnalyticsScope,
} from './scope'

export interface PlacementAnalyticsResult {
  totalOffers: AnalyticsMetricResult<number>
  acceptedOffers: AnalyticsMetricResult<number>
  uniqueStudentsOffered: AnalyticsMetricResult<number>
  uniqueStudentsPlaced: AnalyticsMetricResult<number>
  multiOfferStudents: AnalyticsMetricResult<number>
  recruiterCount: AnalyticsMetricResult<number>
  placementPercentage: AnalyticsMetricResult<number>
  packageStatsLpa: AnalyticsMetricResult<{
    min: number
    max: number
    mean: number
    median: number
  }>
  graduateOutcomes: {
    higherStudies: number
    entrepreneurship: number
    alumni: number
    seeking: number
    other: number
    placedOutcomeRecords: number
  }
  byDepartment: Array<{
    departmentId: string | null
    departmentCode: string
    totalOffers: number
    acceptedOffers: number
    uniqueStudentsPlaced: number
  }>
}

/**
 * Authoritative SQL-aggregated Placement & Graduate Outcome analytics.
 * Preserves multiple offers per student, deduplicates placed students on ACCEPTED offers,
 * never conflates higher education/entrepreneurship with placement, and returns
 * placementPercentage as UNAVAILABLE because no authoritative eligibility flag exists.
 */
export async function getPlacementAnalytics(
  scope: ResolvedAnalyticsScope,
): Promise<PlacementAnalyticsResult> {
  const { institutionId, departmentIds, dateFrom, dateTo, verificationMode } = scope
  const deptCond = departmentIds
    ? Prisma.sql`AND sp."departmentId" = ANY(${departmentIds}::text[])`
    : Prisma.empty
  const verCond =
    verificationMode === 'VERIFIED_ONLY'
      ? Prisma.sql`AND t."verificationStatus" = 'VERIFIED'`
      : Prisma.empty
  const offerDateCond =
    dateFrom && dateTo
      ? Prisma.sql`AND t."offeredAt" >= ${dateFrom} AND t."offeredAt" <= ${dateTo}`
      : Prisma.empty
  const outcomeDateCond =
    dateFrom && dateTo
      ? Prisma.sql`AND t."recordedAt" >= ${dateFrom} AND t."recordedAt" <= ${dateTo}`
      : Prisma.empty

  const [[summary], deptRows, missingDateRow, ctcRows, [outcomeRow]] = await Promise.all([
    prisma.$queryRaw<
      Array<{
        total_offers: number
        accepted_offers: number
        unique_offered: number
        unique_placed: number
        multi_offer_students: number
        recruiter_count: number
      }>
    >`
      WITH scoped_offers AS (
        SELECT t.id, t."studentProfileId", t.status, LOWER(TRIM(t."companyName")) AS company_norm
        FROM "StudentPlacementOffer" t
        JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId"
        WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${offerDateCond}
      ),
      per_student AS (
        SELECT "studentProfileId", COUNT(*)::int AS offer_cnt
        FROM scoped_offers
        GROUP BY "studentProfileId"
      )
      SELECT
        (SELECT COUNT(*)::int FROM scoped_offers) AS total_offers,
        (SELECT COUNT(*)::int FROM scoped_offers WHERE status = 'ACCEPTED') AS accepted_offers,
        (SELECT COUNT(DISTINCT "studentProfileId")::int FROM scoped_offers) AS unique_offered,
        (SELECT COUNT(DISTINCT "studentProfileId")::int FROM scoped_offers WHERE status = 'ACCEPTED') AS unique_placed,
        (SELECT COUNT(*)::int FROM per_student WHERE offer_cnt > 1) AS multi_offer_students,
        (SELECT COUNT(DISTINCT company_norm)::int FROM scoped_offers WHERE company_norm <> '') AS recruiter_count
    `,
    prisma.$queryRaw<
      Array<{
        department_id: string | null
        department_code: string
        total_offers: number
        accepted_offers: number
        unique_placed: number
      }>
    >`
      SELECT
        sp."departmentId" AS department_id,
        COALESCE(d.code, 'UNASSIGNED') AS department_code,
        COUNT(t.id)::int AS total_offers,
        COUNT(t.id) FILTER (WHERE t.status = 'ACCEPTED')::int AS accepted_offers,
        COUNT(DISTINCT t."studentProfileId") FILTER (WHERE t.status = 'ACCEPTED')::int AS unique_placed
      FROM "StudentPlacementOffer" t
      JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId"
      LEFT JOIN "Department" d ON d.institution_id = sp.institution_id AND d.id = sp."departmentId"
      WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${offerDateCond}
      GROUP BY sp."departmentId", d.code
      ORDER BY department_code ASC
    `,
    prisma.$queryRaw<Array<{ missing_date: number }>>`
      SELECT COUNT(*)::int AS missing_date
      FROM "StudentPlacementOffer" t
      JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId"
      WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} AND t."offeredAt" IS NULL
    `,
    prisma.$queryRaw<Array<{ package_ctc: string | null }>>`
      SELECT t."packageCtc" AS package_ctc
      FROM "StudentPlacementOffer" t
      JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId"
      WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${offerDateCond}
    `,
    prisma.$queryRaw<
      Array<{
        higher_studies: number
        entrepreneurship: number
        alumni: number
        seeking: number
        other_outcome: number
        placed_outcome_records: number
      }>
    >`
      SELECT
        COUNT(*) FILTER (WHERE t."outcomeType" = 'HIGHER_STUDIES')::int AS higher_studies,
        COUNT(*) FILTER (WHERE t."outcomeType" = 'ENTREPRENEURSHIP')::int AS entrepreneurship,
        COUNT(*) FILTER (WHERE t."outcomeType" = 'ALUMNI')::int AS alumni,
        COUNT(*) FILTER (WHERE t."outcomeType" = 'SEEKING')::int AS seeking,
        COUNT(*) FILTER (WHERE t."outcomeType" = 'OTHER')::int AS other_outcome,
        COUNT(*) FILTER (WHERE t."outcomeType" = 'PLACED')::int AS placed_outcome_records
      FROM "StudentGraduateOutcome" t
      JOIN "StudentProfile" sp ON sp.institution_id = t.institution_id AND sp.id = t."studentProfileId"
      WHERE t.institution_id = ${institutionId} ${deptCond} ${verCond} ${outcomeDateCond}
    `,
  ])

  const validLpas: number[] = []
  let excludedCtc = 0
  for (const row of ctcRows) {
    const parsed = parseSafeLpaAmount(row.package_ctc)
    if (parsed !== null) validLpas.push(parsed)
    else excludedCtc += 1
  }
  const lpaStats = computeNumericStats(validLpas)
  const missingOfferedDateCount = missingDateRow[0]?.missing_date ?? 0

  return {
    totalOffers: {
      key: 'placements.total_offers',
      label: 'Qualifying Placement Offers',
      state: summary.total_offers > 0 ? 'AVAILABLE' : 'NO_DATA',
      value: summary.total_offers,
      countingUnit: 'offer',
      excludedCount: dateFrom && dateTo ? missingOfferedDateCount : 0,
      verificationPolicy: verificationMode,
      dateField: 'offeredAt',
      additiveAcrossDepartments: true,
    },
    acceptedOffers: {
      key: 'placements.accepted_offers',
      label: 'Accepted Placement Offers',
      state: summary.accepted_offers > 0 ? 'AVAILABLE' : 'NO_DATA',
      value: summary.accepted_offers,
      countingUnit: 'offer',
      verificationPolicy: verificationMode,
      dateField: 'offeredAt',
      additiveAcrossDepartments: true,
    },
    uniqueStudentsOffered: {
      key: 'placements.unique_students_offered',
      label: 'Unique Students Receiving Offers',
      state: summary.unique_offered > 0 ? 'AVAILABLE' : 'NO_DATA',
      value: summary.unique_offered,
      countingUnit: 'student',
      distinctIdentity: 'StudentProfile.id',
      verificationPolicy: verificationMode,
      dateField: 'offeredAt',
      additiveAcrossDepartments: true,
    },
    uniqueStudentsPlaced: {
      key: 'placements.unique_students_placed',
      label: 'Unique Placed Students',
      state: summary.unique_placed > 0 ? 'AVAILABLE' : 'NO_DATA',
      value: summary.unique_placed,
      countingUnit: 'student',
      distinctIdentity: 'StudentProfile.id',
      verificationPolicy: verificationMode,
      dateField: 'offeredAt',
      additiveAcrossDepartments: true,
    },
    multiOfferStudents: {
      key: 'placements.multi_offer_students',
      label: 'Students With Multiple Offers',
      state: summary.multi_offer_students > 0 ? 'AVAILABLE' : 'NO_DATA',
      value: summary.multi_offer_students,
      countingUnit: 'student',
      distinctIdentity: 'StudentProfile.id',
      verificationPolicy: verificationMode,
      dateField: 'offeredAt',
      additiveAcrossDepartments: true,
    },
    recruiterCount: {
      key: 'placements.recruiter_count',
      label: 'Distinct Recruiters',
      state: summary.recruiter_count > 0 ? 'AVAILABLE' : 'NO_DATA',
      value: summary.recruiter_count,
      countingUnit: 'company',
      distinctIdentity: 'LOWER(TRIM(companyName))',
      verificationPolicy: verificationMode,
      dateField: 'offeredAt',
      additiveAcrossDepartments: false,
    },
    placementPercentage: {
      key: 'placements.placement_percentage',
      label: 'Placement Percentage',
      state: 'UNAVAILABLE',
      value: null,
      countingUnit: 'percent',
      distinctIdentity: 'StudentProfile.id',
      verificationPolicy: verificationMode,
      dateField: 'offeredAt',
      explanation:
        'No authoritative placement-eligibility cohort flag exists on StudentProfile. Refusing to assume every enrolled student is eligible.',
      additiveAcrossDepartments: false,
    },
    packageStatsLpa: {
      key: 'placements.package_ctc_lpa',
      label: 'Offer Package Statistics (LPA)',
      state: lpaStats ? 'AVAILABLE' : 'NO_DATA',
      value: lpaStats
        ? { min: lpaStats.min, max: lpaStats.max, mean: lpaStats.mean, median: lpaStats.median }
        : null,
      countingUnit: 'LPA (INR)',
      qualifyingCount: validLpas.length,
      excludedCount: excludedCtc,
      verificationPolicy: verificationMode,
      dateField: 'offeredAt',
      explanation:
        'Offer-level statistics strictly over parseable INR LPA values; foreign currencies, monthly stipends, and unparseable strings are excluded.',
      additiveAcrossDepartments: false,
    },
    graduateOutcomes: {
      higherStudies: outcomeRow?.higher_studies ?? 0,
      entrepreneurship: outcomeRow?.entrepreneurship ?? 0,
      alumni: outcomeRow?.alumni ?? 0,
      seeking: outcomeRow?.seeking ?? 0,
      other: outcomeRow?.other_outcome ?? 0,
      placedOutcomeRecords: outcomeRow?.placed_outcome_records ?? 0,
    },
    byDepartment: deptRows.map((r) => ({
      departmentId: r.department_id,
      departmentCode: r.department_code,
      totalOffers: r.total_offers,
      acceptedOffers: r.accepted_offers,
      uniqueStudentsPlaced: r.unique_placed,
    })),
  }
}
