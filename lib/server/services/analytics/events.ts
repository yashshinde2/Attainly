import 'server-only'
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/server/db'
import type { AnalyticsMetricResult } from '@/lib/analytics/types'
import { buildIntervalPredicate, type ResolvedAnalyticsScope } from './scope'

export interface EventAnalyticsResult {
  totalEvents: AnalyticsMetricResult<number>
  byStatus: { published: number; completed: number; cancelled: number; draft: number }
  registrations: AnalyticsMetricResult<number>
  cancelledRegistrations: number
  confirmedParticipations: number
  attended: AnalyticsMetricResult<number>
  winners: number
  uniqueStudentParticipants: number
  attendanceConversionRate: AnalyticsMetricResult<number>
  byCategory: Array<{ category: string; eventCount: number }>
  byOrganizingDepartment: Array<{
    departmentId: string | null
    departmentCode: string
    eventCount: number
  }>
  byParticipantDepartment: Array<{
    departmentId: string | null
    departmentCode: string
    attendedCount: number
    uniqueStudents: number
  }>
}

export interface HackathonAnalyticsResult {
  externalAchievements: number
  externalUniqueStudents: number
  internalParticipations: number
  internalUniqueStudents: number
  combinedTotal: number
  uniqueStudents: number
  syncedDuplicatesExcluded: number
}

/**
 * Authoritative Event & Engagement analytics.
 * Strictly separates organizing department (Event.departmentId) from participant department.
 * Strictly separates registrations, cancellations, confirmations, and recorded attendance.
 */
export async function getEventAnalytics(
  scope: ResolvedAnalyticsScope,
): Promise<EventAnalyticsResult> {
  const { institutionId, departmentIds, dateFrom, dateTo } = scope
  const eventDeptCond = departmentIds
    ? Prisma.sql`AND e."departmentId" = ANY(${departmentIds}::text[])`
    : Prisma.empty
  const dateCond = buildIntervalPredicate(Prisma.sql`e."startsAt"`, scope)
  const participantDeptCond = departmentIds
    ? Prisma.sql`AND sp."departmentId" = ANY(${departmentIds}::text[])`
    : Prisma.empty

  const [[eventCounts], [partCounts], categoryRows, deptRows, participantDeptRows] = await Promise.all([
    prisma.$queryRaw<
      Array<{
        total_events: number
        published: number
        completed: number
        cancelled: number
        draft: number
      }>
    >`
      SELECT
        COUNT(e.id)::int AS total_events,
        COUNT(*) FILTER (WHERE e.status = 'PUBLISHED')::int AS published,
        COUNT(*) FILTER (WHERE e.status = 'COMPLETED')::int AS completed,
        COUNT(*) FILTER (WHERE e.status = 'CANCELLED')::int AS cancelled,
        COUNT(*) FILTER (WHERE e.status = 'DRAFT')::int AS draft
      FROM "Event" e
      WHERE e.institution_id = ${institutionId} ${eventDeptCond} ${dateCond}
    `,
    prisma.$queryRaw<
      Array<{
        active_registrations: number
        cancelled_registrations: number
        confirmed_participations: number
        attended: number
        winners: number
        unique_student_participants: number
      }>
    >`
      SELECT
        COUNT(*) FILTER (WHERE ep."registrationStatus" <> 'CANCELLED')::int AS active_registrations,
        COUNT(*) FILTER (WHERE ep."registrationStatus" = 'CANCELLED')::int AS cancelled_registrations,
        COUNT(*) FILTER (WHERE ep."registrationStatus" <> 'CANCELLED' AND ep."confirmedAt" IS NOT NULL)::int AS confirmed_participations,
        COUNT(*) FILTER (WHERE ep."registrationStatus" <> 'CANCELLED' AND ep."attendanceStatus" IN ('PRESENT', 'ATTENDED'))::int AS attended,
        COUNT(*) FILTER (WHERE ep."registrationStatus" <> 'CANCELLED' AND (ep.role = 'WINNER' OR ep.position ~* '(1st|2nd|3rd|first|second|third|winner|runner|gold|silver|bronze|rank|top|prize|award|best|champion|merit|finalist)'))::int AS winners,
        COUNT(DISTINCT sp.id) FILTER (WHERE ep."registrationStatus" <> 'CANCELLED' AND ep."attendanceStatus" IN ('PRESENT', 'ATTENDED'))::int AS unique_student_participants
      FROM "EventParticipation" ep
      JOIN "Event" e ON e.institution_id = ep.institution_id AND e.id = ep."eventId"
      LEFT JOIN "StudentProfile" sp ON sp.institution_id = ep.institution_id AND sp."userId" = ep."userId"
      WHERE ep.institution_id = ${institutionId} ${eventDeptCond} ${dateCond}
    `,
    prisma.$queryRaw<Array<{ category: string; event_count: number }>>`
      SELECT COALESCE(e."categoryCode", e.type, 'OTHER') AS category, COUNT(e.id)::int AS event_count
      FROM "Event" e
      WHERE e.institution_id = ${institutionId} ${eventDeptCond} ${dateCond}
      GROUP BY 1
      ORDER BY event_count DESC, category ASC
    `,
    prisma.$queryRaw<
      Array<{ department_id: string | null; department_code: string; event_count: number }>
    >`
      SELECT e."departmentId" AS department_id, COALESCE(d.code, 'INSTITUTION_WIDE') AS department_code, COUNT(e.id)::int AS event_count
      FROM "Event" e
      LEFT JOIN "Department" d ON d.institution_id = e.institution_id AND d.id = e."departmentId"
      WHERE e.institution_id = ${institutionId} ${eventDeptCond} ${dateCond}
      GROUP BY e."departmentId", d.code
      ORDER BY department_code ASC
    `,
    prisma.$queryRaw<
      Array<{
        department_id: string | null
        department_code: string
        attended_count: number
        unique_students: number
      }>
    >`
      SELECT
        sp."departmentId" AS department_id,
        COALESCE(d.code, 'UNASSIGNED') AS department_code,
        COUNT(*) FILTER (WHERE ep."registrationStatus" <> 'CANCELLED' AND ep."attendanceStatus" IN ('PRESENT', 'ATTENDED'))::int AS attended_count,
        COUNT(DISTINCT sp.id) FILTER (WHERE ep."registrationStatus" <> 'CANCELLED' AND ep."attendanceStatus" IN ('PRESENT', 'ATTENDED'))::int AS unique_students
      FROM "EventParticipation" ep
      JOIN "Event" e ON e.institution_id = ep.institution_id AND e.id = ep."eventId"
      JOIN "StudentProfile" sp ON sp.institution_id = ep.institution_id AND sp."userId" = ep."userId"
      LEFT JOIN "Department" d ON d.institution_id = sp.institution_id AND d.id = sp."departmentId"
      WHERE ep.institution_id = ${institutionId} ${participantDeptCond} ${dateCond}
      GROUP BY sp."departmentId", d.code
      ORDER BY department_code ASC
    `,
  ])

  const activeRegs = partCounts?.active_registrations ?? 0
  const attended = partCounts?.attended ?? 0
  const conversionRate = activeRegs > 0 ? Number(((attended / activeRegs) * 100).toFixed(2)) : null

  return {
    totalEvents: {
      key: 'events.total',
      label: 'Institutional Events',
      state: eventCounts.total_events > 0 ? 'AVAILABLE' : 'NO_DATA',
      value: eventCounts.total_events,
      countingUnit: 'event',
      verificationPolicy: 'ALL_STATUSES',
      dateField: 'startsAt',
      additiveAcrossDepartments: true,
    },
    byStatus: {
      published: eventCounts.published,
      completed: eventCounts.completed,
      cancelled: eventCounts.cancelled,
      draft: eventCounts.draft,
    },
    registrations: {
      key: 'events.registrations',
      label: 'Active Registrations',
      state: activeRegs > 0 ? 'AVAILABLE' : 'NO_DATA',
      value: activeRegs,
      countingUnit: 'registration',
      verificationPolicy: 'ALL_STATUSES',
      dateField: 'Event.startsAt',
      additiveAcrossDepartments: true,
    },
    cancelledRegistrations: partCounts?.cancelled_registrations ?? 0,
    confirmedParticipations: partCounts?.confirmed_participations ?? 0,
    attended: {
      key: 'events.attended',
      label: 'Recorded Event Attendance',
      state: attended > 0 ? 'AVAILABLE' : 'NO_DATA',
      value: attended,
      countingUnit: 'participation',
      verificationPolicy: 'ALL_STATUSES',
      dateField: 'Event.startsAt',
      additiveAcrossDepartments: true,
    },
    winners: partCounts?.winners ?? 0,
    uniqueStudentParticipants: partCounts?.unique_student_participants ?? 0,
    attendanceConversionRate: {
      key: 'events.attendance_conversion_rate',
      label: 'Attendance Conversion Rate',
      state: conversionRate !== null ? 'AVAILABLE' : 'NO_DATA',
      value: conversionRate,
      countingUnit: 'percent',
      qualifyingCount: activeRegs,
      verificationPolicy: 'ALL_STATUSES',
      dateField: 'Event.startsAt',
      explanation: 'Attended (PRESENT/ATTENDED, non-cancelled) divided by active (non-cancelled) registrations.',
      additiveAcrossDepartments: false,
    },
    byCategory: categoryRows.map((r) => ({ category: r.category, eventCount: r.event_count })),
    byOrganizingDepartment: deptRows.map((r) => ({
      departmentId: r.department_id,
      departmentCode: r.department_code,
      eventCount: r.event_count,
    })),
    byParticipantDepartment: participantDeptRows.map((r) => ({
      departmentId: r.department_id,
      departmentCode: r.department_code,
      attendedCount: r.attended_count,
      uniqueStudents: r.unique_students,
    })),
  }
}

/**
 * Authoritative Hackathon analytics combining:
 * - External verified hackathon achievements (EXCLUDING internally synchronized duplicates)
 * - Internal qualifying (non-cancelled, confirmed, PRESENT/ATTENDED) event participations
 * Filters strictly by participant department (StudentProfile.departmentId).
 */
export async function getHackathonAnalytics(
  scope: ResolvedAnalyticsScope,
): Promise<HackathonAnalyticsResult> {
  const { institutionId, departmentIds, dateFrom, dateTo } = scope
  const studentDeptCond = departmentIds
    ? Prisma.sql`AND sp."departmentId" = ANY(${departmentIds}::text[])`
    : Prisma.empty
  const achDateCond = buildIntervalPredicate(Prisma.sql`a."awardedAt"`, scope)
  const evtDateCond = buildIntervalPredicate(Prisma.sql`e."startsAt"`, scope)

  const [row] = await prisma.$queryRaw<
    Array<{
      external_count: number
      external_unique_students: number
      internal_count: number
      internal_unique_students: number
      unique_students: number
      synced_duplicates_excluded: number
    }>
  >`
    WITH internal_parts AS (
      SELECT ep.id, ep."syncedAchievementId", sp.id AS student_profile_id
      FROM "EventParticipation" ep
      JOIN "Event" e ON e.institution_id = ep.institution_id AND e.id = ep."eventId"
      JOIN "StudentProfile" sp ON sp.institution_id = ep.institution_id AND sp."userId" = ep."userId"
      WHERE ep.institution_id = ${institutionId}
        AND ep."registrationStatus" <> 'CANCELLED'
        AND ep."confirmedAt" IS NOT NULL
        AND ep."attendanceStatus" IN ('PRESENT', 'ATTENDED')
        AND (e."categoryCode" = 'HACKATHON' OR LOWER(COALESCE(e.subcategory, '')) LIKE '%hackathon%')
        ${studentDeptCond}
        ${evtDateCond}
    ),
    external_achs AS (
      SELECT a.id, a."studentProfileId" AS student_profile_id
      FROM "Achievement" a
      JOIN "StudentProfile" sp ON sp.institution_id = a.institution_id AND sp.id = a."studentProfileId"
      WHERE a.institution_id = ${institutionId}
        AND a."verificationStatus" = 'VERIFIED'
        AND (a."categoryCode" = 'HACKATHON' OR LOWER(COALESCE(a.subcategory, '')) LIKE '%hackathon%')
        ${studentDeptCond}
        ${achDateCond}
    ),
    external_deduped AS (
      SELECT ea.id, ea.student_profile_id
      FROM external_achs ea
      WHERE NOT EXISTS (
        SELECT 1 FROM internal_parts ip WHERE ip."syncedAchievementId" = ea.id
      )
    ),
    combined_students AS (
      SELECT student_profile_id FROM external_deduped
      UNION
      SELECT student_profile_id FROM internal_parts
    )
    SELECT
      (SELECT COUNT(*)::int FROM external_deduped) AS external_count,
      (SELECT COUNT(DISTINCT student_profile_id)::int FROM external_deduped) AS external_unique_students,
      (SELECT COUNT(*)::int FROM internal_parts) AS internal_count,
      (SELECT COUNT(DISTINCT student_profile_id)::int FROM internal_parts) AS internal_unique_students,
      (SELECT COUNT(*)::int FROM combined_students) AS unique_students,
      (SELECT COUNT(*)::int FROM external_achs ea WHERE EXISTS (SELECT 1 FROM internal_parts ip WHERE ip."syncedAchievementId" = ea.id)) AS synced_duplicates_excluded
  `

  return {
    externalAchievements: row.external_count,
    externalUniqueStudents: row.external_unique_students,
    internalParticipations: row.internal_count,
    internalUniqueStudents: row.internal_unique_students,
    combinedTotal: row.external_count + row.internal_count,
    uniqueStudents: row.unique_students,
    syncedDuplicatesExcluded: row.synced_duplicates_excluded,
  }
}
