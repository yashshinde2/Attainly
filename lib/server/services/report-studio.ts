import 'server-only'
import { createReportRowSorter } from './report-row-sort'
import { prisma } from '@/lib/server/db'
import type { Prisma } from '@/generated/prisma/client'
import { requirePermission, type AuthenticatedPrincipal } from '../authorization'
import { assertDepartmentAccess, resolveDepartmentScope } from './admin-command'
import { getInstitutionConfigOrDefault } from './institution-config'
import { REPORT_REGISTRY, type ReportEntityType } from '@/lib/reporting-registry'
import { validateReportFilters } from '@/lib/server/validate-report-filters'
import { ClientError } from '@/lib/server/api-error'
import { buildAchievementCategoryWhere } from '@/lib/classification'
import { formatInstitutionIsoDate, parseIstDateBound } from '@/lib/date-time'
import type { ReportFilterValues, ReportSummaryMetric, ReportTableResult } from '@/lib/report-types'
import {
  computeDistinctPublicationStats,
  computeEventParticipationMetrics,
  computePlacementMetrics,
  evaluateOfficialDateFilter,
  isHackathonAchievement,
  isWithinDateWindow,
  resolveActivityDateWithFlag,
  resolveEffectiveActivityDate,
  type DateWindow,
} from './reporting-math'
import {
  certificationResearchPatentStats,
  criterionCoverageReport,
  profileCompletenessLaggards,
  streamCompletenessLaggards,
  verificationQueueAging,
} from './reports'

async function resolveDateWindow(
  institutionId: string,
  filters: ReportFilterValues,
): Promise<{ window?: DateWindow; label?: string }> {
  let from: Date | undefined
  let to: Date | undefined
  let intervals: Array<{ from: Date; to: Date }> | undefined
  let label: string | undefined

  const ayIds = filters.academicYearIds?.length
    ? filters.academicYearIds
    : filters.academicYearId
      ? [filters.academicYearId]
      : []

  if (ayIds.length > 0) {
    const uniqueAyIds = [...new Set(ayIds)]
    const ays = await prisma.academicYear.findMany({
      where: { institutionId, id: { in: uniqueAyIds } },
    })
    // A06: Reject unknown or foreign academic-year IDs instead of silently widening the report.
    if (ays.length !== uniqueAyIds.length) {
      throw new ClientError('One or more selected academic years are invalid or outside this institution.', 400)
    }
    if (ays.length === 1) {
      from = new Date(ays[0].startDate)
      to = new Date(ays[0].endDate)
    } else {
      intervals = ays.map((a) => ({ from: new Date(a.startDate), to: new Date(a.endDate) }))
    }
    label = ays.map((a) => a.label).join(', ')
  }
  let rawFrom: Date | undefined
  let rawTo: Date | undefined
  if (filters.dateFrom) {
    const d = new Date(filters.dateFrom)
    if (Number.isNaN(d.getTime())) throw new ClientError('Invalid dateFrom filter.', 400)
    rawFrom = d
  }
  if (filters.dateTo) {
    const d = new Date(filters.dateTo)
    if (Number.isNaN(d.getTime())) throw new ClientError('Invalid dateTo filter.', 400)
    d.setUTCHours(23, 59, 59, 999)
    rawTo = d
  }
  // C01: Reject invalid user date range up front; distinguish from valid range disjoint with AY.
  if (rawFrom && rawTo && rawFrom.getTime() > rawTo.getTime()) {
    throw new ClientError('dateFrom cannot be after dateTo.', 400)
  }

  if (rawFrom) {
    // A06: Intersect explicit dateFrom with any academic-year window (never silently widen).
    from = from ? new Date(Math.max(from.getTime(), rawFrom.getTime())) : rawFrom
  }
  if (rawTo) {
    to = to ? new Date(Math.min(to.getTime(), rawTo.getTime())) : rawTo
  }
  if (intervals && intervals.length > 0 && (from || to)) {
    intervals = intervals
      .map((iv) => ({
        from: from ? new Date(Math.max(iv.from.getTime(), from.getTime())) : iv.from,
        to: to ? new Date(Math.min(iv.to.getTime(), to.getTime())) : iv.to,
      }))
      .filter((iv) => iv.from.getTime() <= iv.to.getTime())
    // B01: Disjoint intersection between selected academic years and explicit date range
    // must explicitly return zero rows — NEVER fall through to an unrestricted/partial filter!
    if (intervals.length === 0) {
      return { window: { empty: true }, label }
    }
  }
  // C01: Single AY disjoint with valid user dateFrom/dateTo returns zero rows instead of throwing.
  if (from && to && from.getTime() > to.getTime()) {
    return { window: { empty: true }, label }
  }
  return {
    window: from || to || (intervals && intervals.length > 0) ? { from, to, intervals } : undefined,
    label,
  }
}

async function resolveIstTimestampWindow(
  institutionId: string,
  filters: ReportFilterValues,
): Promise<DateWindow | undefined> {
  const base = await resolveDateWindow(institutionId, {
    academicYearId: filters.academicYearId,
    academicYearIds: filters.academicYearIds,
  })
  if (base.window?.empty) {
    return { empty: true }
  }
  const toIstBound = (d: Date | undefined, endOfDay: boolean): Date | undefined =>
    d ? (parseIstDateBound(d.toISOString().slice(0, 10), endOfDay) ?? d) : undefined

  let from = toIstBound(base.window?.from, false)
  let to = toIstBound(base.window?.to, true)
  let intervals = base.window?.intervals?.map((interval) => ({
    from: toIstBound(interval.from, false) ?? interval.from,
    to: toIstBound(interval.to, true) ?? interval.to,
  }))

  let rawFrom: Date | undefined
  let rawTo: Date | undefined
  if (filters.dateFrom) {
    const parsed = parseIstDateBound(filters.dateFrom, false)
    if (!parsed) throw new ClientError('Invalid dateFrom filter.', 400)
    rawFrom = parsed
  }
  if (filters.dateTo) {
    const parsed = parseIstDateBound(filters.dateTo, true)
    if (!parsed) throw new ClientError('Invalid dateTo filter.', 400)
    rawTo = parsed
  }
  if (rawFrom && rawTo && rawFrom.getTime() > rawTo.getTime()) {
    throw new ClientError('dateFrom cannot be after dateTo.', 400)
  }
  if (rawFrom) {
    from = from ? new Date(Math.max(from.getTime(), rawFrom.getTime())) : rawFrom
  }
  if (rawTo) {
    to = to ? new Date(Math.min(to.getTime(), rawTo.getTime())) : rawTo
  }
  if (intervals && intervals.length > 0 && (from || to)) {
    intervals = intervals
      .map((iv) => ({
        from: from ? new Date(Math.max(iv.from.getTime(), from.getTime())) : iv.from,
        to: to ? new Date(Math.min(iv.to.getTime(), to.getTime())) : iv.to,
      }))
      .filter((iv) => iv.from.getTime() <= iv.to.getTime())
    if (intervals.length === 0) return { empty: true }
  }
  if (from && to && from.getTime() > to.getTime()) {
    return { empty: true }
  }
  return from || to || intervals?.length
    ? { from, to, intervals }
    : undefined
}

function buildVerificationWhere(filters: ReportFilterValues) {
  if (filters.verificationStatus === 'ALL' || filters.includeUnverified) return {}
  if (filters.verificationStatus) {
    return { verificationStatus: filters.verificationStatus }
  }
  return { verificationStatus: 'VERIFIED' as const }
}

const EXPORT_MAX_ROWS = 100000

const BATCHED_PRESETS = new Set<ReportEntityType>([
  'STUDENT_ACADEMICS', 'ACHIEVEMENTS', 'SPORTS_CULTURAL', 'INTERNSHIPS',
  'PLACEMENTS', 'HIGHER_EDUCATION', 'FACULTY_QUALIFICATIONS', 'FACULTY_EXPERIENCE',
  'FACULTY_FDPS', 'FACULTY_CONSULTANCY', 'FACULTY_WORKLOAD', 'EVENTS',
  'CERTIFICATIONS', 'RESEARCH_PUBLICATIONS', 'COMPLETENESS_LAGGARDS', 'HACKATHONS',
])

function compareReportRows(
  a: ReportTableResult['rows'][number],
  b: ReportTableResult['rows'][number],
  key: string,
  direction: number,
) {
  const av = a[key] ?? ''
  const bv = b[key] ?? ''
  if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * direction
  return String(av).localeCompare(String(bv)) * direction
}

function applySortAndPaginate<T extends Record<string, string | number | boolean>>(
  rows: T[],
  filters: ReportFilterValues,
): { pagedRows: T[]; totalRows: number; page: number; pageSize: number; truncated?: boolean } {
  const sorted = [...rows]
  if (filters.sortBy) {
    const key = filters.sortBy
    const dir = filters.sortDir === 'asc' ? 1 : -1
    sorted.sort((a, b) => compareReportRows(a, b, key, dir))
  }
  if (filters.exportAll) {
    const pagedRows = sorted.slice(0, EXPORT_MAX_ROWS)
    return {
      pagedRows,
      totalRows: sorted.length,
      page: 1,
      pageSize: pagedRows.length || 1,
      ...(sorted.length > EXPORT_MAX_ROWS ? { truncated: true } : {}),
    }
  }
  const pageSize = Math.min(Math.max(filters.pageSize ?? 25, 1), 500)
  const page = Math.max(filters.page ?? 1, 1)
  const start = (page - 1) * pageSize
  return {
    pagedRows: sorted.slice(start, start + pageSize),
    totalRows: sorted.length,
    page,
    pageSize,
  }
}

function applyGrouping<T extends Record<string, string | number | boolean>>(
  rows: T[],
  groupBy: string | undefined,
): { columns: Array<{ key: string; label: string }>; rows: Array<Record<string, string | number | boolean>> } | null {
  if (!groupBy) return null
  const map = new Map<string, number>()
  for (const row of rows) {
    const keyVal = String(row[groupBy] ?? 'Unspecified')
    map.set(keyVal, (map.get(keyVal) ?? 0) + 1)
  }
  return {
    columns: [
      { key: 'groupValue', label: groupBy },
      { key: 'recordCount', label: 'Record Count' },
    ],
    rows: Array.from(map.entries())
      .map(([groupValue, recordCount]) => ({ groupValue, recordCount }))
      .sort((a, b) => Number(b.recordCount) - Number(a.recordCount)),
  }
}

export async function runStudioReport(
  principal: AuthenticatedPrincipal,
  entityType: ReportEntityType,
  rawFilters: ReportFilterValues = {},
  writeBatch?: (columns: ReportTableResult['columns'], rows: ReportTableResult['rows']) => Promise<void>,
  exportLimit = EXPORT_MAX_ROWS,
): Promise<ReportTableResult> {
  requirePermission(principal, 'report:view')
  const filters = validateReportFilters(entityType, rawFilters)
  const defaultCompletenessSort = entityType === 'COMPLETENESS_LAGGARDS' && Number.isFinite(exportLimit) && !filters.sortBy
  if (writeBatch && filters.exportAll && BATCHED_PRESETS.has(entityType) &&
      (filters.groupBy || filters.sortBy || filters.drillDownValue || defaultCompletenessSort)) {
    const { groupBy, sortBy, sortDir, drillDownValue, ...sourceFilters } = filters
    const drillDown = Boolean(groupBy && drillDownValue)
    const grouped = Boolean(groupBy && !drillDown)
    const direction = sortDir === 'asc' ? 1 : -1
    const groupKey = (row: ReportTableResult['rows'][number]) => String(row[groupBy!] ?? 'Unspecified')
    const input = await createReportRowSorter(grouped
      ? (a, b) => groupKey(a) < groupKey(b) ? -1 : groupKey(a) > groupKey(b) ? 1 : 0
      : (a, b) => sortBy
        ? compareReportRows(a, b, sortBy, direction)
        : defaultCompletenessSort
          ? Number.parseFloat(String(a.completenessPercentage)) - Number.parseFloat(String(b.completenessPercentage))
          : 0)
    try {
      const source = await runStudioReport(principal, entityType, sourceFilters, async (_columns, rows) => {
        await input.add(drillDown ? rows.filter((row) => groupKey(row) === drillDownValue) : rows)
      }, Number.POSITIVE_INFINITY)
      const columns = grouped
        ? [{ key: 'groupValue', label: groupBy! }, { key: 'recordCount', label: 'Record Count' }]
        : source.columns
      let totalRows = 0
      let output: ReportTableResult['rows'] = []
      const emit = async (row: ReportTableResult['rows'][number]) => {
        if (totalRows++ >= exportLimit) return
        output.push(row)
        if (output.length === 1000) {
          await writeBatch(columns, output)
          output = []
        }
      }
      if (grouped) {
        const groups = await createReportRowSorter((a, b) =>
          (sortBy ? compareReportRows(a, b, sortBy, direction) : 0) ||
          Number(b.recordCount) - Number(a.recordCount) || Number(a.firstIndex) - Number(b.firstIndex))
        try {
          let group: { groupValue: string; recordCount: number; firstIndex: number } | undefined
          let batch: ReportTableResult['rows'] = []
          for await (const { row, index } of input.entries()) {
            const key = groupKey(row)
            if (group?.groupValue === key) {
              group.recordCount++
            } else {
              if (group) batch.push(group)
              group = { groupValue: key, recordCount: 1, firstIndex: index }
              if (batch.length === 1000) {
                await groups.add(batch)
                batch = []
              }
            }
          }
          if (group) batch.push(group)
          await groups.add(batch)
          for await (const { row } of groups.entries()) {
            await emit({ groupValue: row.groupValue, recordCount: row.recordCount })
          }
        } finally {
          await groups.cleanup()
        }
      } else {
        for await (const { row } of input.entries()) await emit(row)
      }
      if (output.length) await writeBatch(columns, output)
      return {
        ...source, columns, totalRows, pageSize: Math.min(totalRows, exportLimit) || 1,
        truncated: totalRows > exportLimit || undefined,
        groupedBy: grouped ? groupBy : undefined,
        drillDownValue: drillDown ? drillDownValue : undefined,
        ...(drillDown ? {
          title: `${source.title} - ${groupBy}: ${drillDownValue}`,
          appliedFilters: { ...source.appliedFilters, [groupBy!]: drillDownValue! },
        } : {}),
      }
    } finally {
      await input.cleanup()
    }
  }

  const { institutionId } = principal
  const registry = REPORT_REGISTRY[entityType]
  if (!registry) throw new Error(`Unsupported report type: ${entityType}`)

  const allowedDepts = await resolveDepartmentScope(principal)
  const requestedDeptIds = filters.departmentIds?.length
    ? filters.departmentIds
    : filters.departmentId
      ? [filters.departmentId]
      : []
  for (const dId of requestedDeptIds) {
    assertDepartmentAccess(allowedDepts, dId)
  }

  const effectiveDeptIds = requestedDeptIds.length
    ? requestedDeptIds
    : allowedDepts

  const deptScopeFilter = effectiveDeptIds
    ? effectiveDeptIds.length === 1
      ? effectiveDeptIds[0]
      : { in: effectiveDeptIds }
    : undefined

  const [institution, { window: dateWindow, label: ayLabel }, allDepartments, instConfig] = await Promise.all([
    prisma.institution.findUnique({ where: { id: institutionId }, select: { name: true } }),
    resolveDateWindow(institutionId, filters),
    prisma.department.findMany({ where: { institutionId }, select: { id: true, code: true } }),
    getInstitutionConfigOrDefault(institutionId),
  ])
  const deptCodeById = new Map(allDepartments.map((d) => [d.id, d.code]))

  const includeUnverified = Boolean(filters.includeUnverified || filters.verificationStatus === 'ALL')
  const verificationWhere = buildVerificationWhere(filters)
  const verificationScope =
    filters.verificationStatus && filters.verificationStatus !== 'ALL'
      ? `${filters.verificationStatus} records only`
      : includeUnverified
        ? 'Includes verified, pending, and rejected (provisional) records'
        : 'Verified records only (official baseline)'

  const generatedAt = new Date().toISOString()
  let rawRows: Array<Record<string, string | number | boolean>> = []
  let summaryMetrics: ReportSummaryMetric[] = []
  let excludedMissingDateCount = 0
  let streamedRows = 0
  let sqlTotalRows: number | null = null
  let columns = registry.columns
    .filter((c) => !filters.selectedColumns?.length || filters.selectedColumns.includes(c.key))
    .map((c) => ({ key: c.key, label: c.label }))

  const streamPlainExport = writeBatch && filters.exportAll && !filters.groupBy && !filters.sortBy && !filters.drillDownValue

  // B01: Short-circuit empty date intersections with exact preset columns and zero totals.
  if (dateWindow?.empty) {
    return {
      entityType,
      title: registry.label,
      subtitle: registry.description,
      institutionName: institution?.name ?? 'Attainly Institution',
      countingUnit: registry.countingUnit,
      dateFieldSemantics: registry.dateFieldSemantics,
      verificationScope,
      excludedMissingDateCount: 0,
      summaryMetrics: [],
      columns,
      rows: [],
      totalRows: 0,
      page: 1,
      pageSize: filters.pageSize ?? 25,
      generatedAt,
    }
  }
  const streamPreset = async <T extends { id: string }>(
    query: (after: string | undefined, take: number) => Promise<T[]>,
    format: (row: T) => ReportTableResult['rows'][number],
    includeRow: (row: T) => boolean = () => true,
  ) => {
    let cursor: string | undefined
    let total = 0
    while (true) {
      const batch = await query(cursor, 1000)
      if (!batch.length) break
      const matched = batch.filter(includeRow)
      total += matched.length
      const rows = matched.slice(0, Math.max(0, exportLimit - streamedRows)).map(format)
      if (rows.length) await writeBatch!(columns, rows)
      streamedRows += rows.length
      cursor = batch[batch.length - 1].id
    }
    sqlTotalRows = (sqlTotalRows ?? 0) + total
  }

  switch (entityType) {
    case 'STUDENT_ACADEMICS': {
      const where: Prisma.StudentSemesterRecordWhereInput = {
        institutionId,
        ...(filters.semester ? { semesterNumber: filters.semester } : {}),
        studentProfile: {
          ...(deptScopeFilter ? { departmentId: deptScopeFilter } : {}),
          ...(filters.courseId ? { courseId: filters.courseId } : {}),
          ...(filters.batchYear ? { admissionYear: filters.batchYear } : {}),
        },
      }
      const include = {
        studentProfile: {
          include: {
            user: { select: { firstName: true, lastName: true } },
            department: { select: { code: true } },
          },
        },
      } satisfies Prisma.StudentSemesterRecordInclude
      const toReportRow = (r: Prisma.StudentSemesterRecordGetPayload<{ include: typeof include }>) => ({
        studentName: `${r.studentProfile.user.firstName} ${r.studentProfile.user.lastName}`,
        enrollmentNumber: r.studentProfile.enrollmentNumber ?? '—',
        departmentCode: r.studentProfile.department?.code ?? 'Unassigned',
        batchYear: r.studentProfile.admissionYear ?? '—',
        semester: r.semesterNumber,
        sgpa: r.sgpa ?? '—',
        cgpa: r.cgpaAtSemester ?? '—',
        backlogsCount: r.backlogCount ?? 0,
      })
      if (writeBatch && filters.exportAll && !filters.groupBy && !filters.sortBy && !filters.drillDownValue) {
        await prisma.$transaction(async (tx) => {
          sqlTotalRows = await tx.studentSemesterRecord.count({ where })
          let cursor: { semesterNumber: number; id: string } | undefined
          while (streamedRows < Math.min(sqlTotalRows, exportLimit)) {
            const records = await tx.studentSemesterRecord.findMany({
              where: cursor ? { AND: [where, { OR: [
                { semesterNumber: { gt: cursor.semesterNumber } },
                { semesterNumber: cursor.semesterNumber, id: { gt: cursor.id } },
              ] }] } : where,
              include,
              orderBy: [{ semesterNumber: 'asc' }, { id: 'asc' }],
              take: Math.min(5000, exportLimit - streamedRows),
            })
            if (!records.length) break
            await writeBatch(columns, records.map(toReportRow))
            streamedRows += records.length
            cursor = records[records.length - 1]
          }
        }, { isolationLevel: 'RepeatableRead', timeout: 120000 })
        break
      }
      const records = await prisma.studentSemesterRecord.findMany({
        where,
        include,
        orderBy: [{ semesterNumber: 'asc' }, { id: 'asc' }],
      })
      summaryMetrics = [
        { label: 'Unique Students', value: new Set(records.map((r) => r.studentProfileId)).size },
        { label: 'Semester Records', value: records.length },
      ]
      rawRows = records.map(toReportRow)
      break
    }

    case 'ACHIEVEMENTS':
    case 'SPORTS_CULTURAL': {
      const catFilter: Prisma.AchievementWhereInput =
        entityType === 'SPORTS_CULTURAL'
          ? { category: { in: ['SPORTS', 'CULTURAL'] } }
          : (buildAchievementCategoryWhere(filters.categoryCode) as Prisma.AchievementWhereInput)

      const includeMissing = Boolean(filters.includeMissingActivityDates)
      const andClauses: Prisma.AchievementWhereInput[] = []
      if (Object.keys(catFilter).length > 0) andClauses.push(catFilter)
      if (deptScopeFilter) {
        andClauses.push({
          OR: [
            { departmentId: deptScopeFilter },
            { departmentId: null, studentProfile: { departmentId: deptScopeFilter } },
          ],
        })
      }
      const baseWhere: Prisma.AchievementWhereInput = {
        institutionId,
        ...verificationWhere,
        ...(andClauses.length > 0 ? { AND: andClauses } : {}),
        ...(filters.participationLevel ? { participationLevel: filters.participationLevel } : {}),
        ...(filters.result ? { status: filters.result as never } : {}),
        ...(filters.batchYear ? { studentProfile: { admissionYear: filters.batchYear } } : {}),
      }
      const bounds = {
        ...(dateWindow?.from ? { gte: dateWindow.from } : {}),
        ...(dateWindow?.to ? { lte: dateWindow.to } : {}),
      }
      const activityDateWhere = (field: 'awardedAt' | 'createdAt'): Prisma.AchievementWhereInput => ({
        AND: [
          { [field]: bounds },
          ...(dateWindow?.intervals?.length ? [{
            OR: dateWindow.intervals.map(({ from, to }) => ({ [field]: { gte: from, lte: to } })),
          }] : []),
        ],
      })
      const dated: Prisma.AchievementWhereInput = {
        AND: [{ awardedAt: { not: null } }, activityDateWhere('awardedAt')],
      }
      const dateWhere: Prisma.AchievementWhereInput = includeMissing
        ? { OR: [dated, { awardedAt: null, ...activityDateWhere('createdAt') }] }
        : dated

      const canSqlPaginate = !filters.groupBy && !filters.drillDownValue && !filters.sortBy

      const reqPage = filters.exportAll ? 1 : Math.max(1, filters.page ?? 1)
      const reqPageSize = filters.exportAll ? exportLimit : Math.min(500, Math.max(1, filters.pageSize ?? 25))
      const combinedWhere: Prisma.AchievementWhereInput = { AND: [baseWhere, dateWhere] }

      if (canSqlPaginate) {
        const snapshotWhere: Prisma.AchievementWhereInput = combinedWhere
        const achSelect = {
          id: true,
          title: true,
          category: true,
          categoryCode: true,
          teamName: true,
          participationLevel: true,
          status: true,
          awardedAt: true,
          createdAt: true,
          verificationStatus: true,
          departmentId: true,
          studentProfile: {
            select: {
              enrollmentNumber: true,
              user: { select: { firstName: true, lastName: true } },
              department: { select: { code: true } },
            },
          },
        } satisfies Prisma.AchievementSelect

        const achOrderBy: Prisma.AchievementOrderByWithRelationInput[] = [
          { createdAt: 'desc' },
          { id: 'asc' },
        ]
        const startOffset = filters.exportAll ? 0 : (reqPage - 1) * reqPageSize
        const chunkLimit = 5000

        const toReportRow = (r: Prisma.AchievementGetPayload<{ select: typeof achSelect }>) => {
          const resolved = resolveActivityDateWithFlag(r.awardedAt, r.createdAt)
          return {
            title: r.title,
            studentName: `${r.studentProfile.user.firstName} ${r.studentProfile.user.lastName}`,
            enrollmentNumber: r.studentProfile.enrollmentNumber ?? '—',
            departmentCode:
              (r.departmentId ? deptCodeById.get(r.departmentId) : undefined) ??
              r.studentProfile.department?.code ??
              'Unassigned',
            category: r.categoryCode ?? r.category,
            teamName: r.teamName ?? 'Individual',
            participationLevel: r.participationLevel ?? '—',
            status: r.status,
            activityDate: resolved.isFallbackCreatedAt
              ? `${resolved.date.toISOString().slice(0, 10)} (fallback)`
              : resolved.date.toISOString().slice(0, 10),
            verificationStatus: r.verificationStatus,
          }
        }

        const runSqlQuery = async (db: typeof prisma) => {
          const [totalCount, uniqueGroups, missingAwardedCount] = await Promise.all([
            db.achievement.count({ where: snapshotWhere }),
            db.studentProfile.count({ where: { institutionId, achievements: { some: snapshotWhere } } }),
            includeMissing ? Promise.resolve(0) : db.achievement.count({ where: { ...baseWhere, awardedAt: null } }),
          ])

          const targetTotal = Math.min(totalCount, startOffset + reqPageSize)
          const rows: Array<ReturnType<typeof toReportRow>> = []
          if (filters.exportAll) {
            let lastCursor: { createdAt: Date; id: string } | null = null
            while (rows.length + streamedRows < targetTotal) {
              const take = Math.min(chunkLimit, targetTotal - rows.length - streamedRows)
              const cursorWhere: Prisma.AchievementWhereInput = lastCursor
                ? {
                    AND: [
                      snapshotWhere,
                      {
                        OR: [
                          { createdAt: { lt: lastCursor.createdAt } },
                          { createdAt: lastCursor.createdAt, id: { gt: lastCursor.id } },
                        ],
                      },
                    ],
                  }
                : snapshotWhere
              const batch = await db.achievement.findMany({
                where: cursorWhere,
                select: achSelect,
                orderBy: achOrderBy,
                take,
              })
              if (batch.length === 0) break
              if (writeBatch) {
                await writeBatch(columns, batch.map(toReportRow))
                streamedRows += batch.length
              } else {
                for (const row of batch) rows.push(toReportRow(row))
              }
              const last = batch[batch.length - 1]
              lastCursor = { createdAt: last.createdAt, id: last.id }
              if (batch.length < take) break
            }
          } else {
            const batch = await db.achievement.findMany({
              where: snapshotWhere,
              select: achSelect,
              orderBy: achOrderBy,
              skip: startOffset,
              take: Math.min(chunkLimit, reqPageSize),
            })
            for (const row of batch) rows.push(toReportRow(row))
          }
          return { pagedAch: rows, totalCount, uniqueGroups, missingAwardedCount }
        }

        const { pagedAch, totalCount, uniqueGroups, missingAwardedCount } =
          filters.exportAll && typeof (prisma as unknown as { $transaction?: unknown }).$transaction === 'function'
            ? await prisma
                .$transaction((tx) => runSqlQuery(tx as unknown as typeof prisma), {
                  isolationLevel: 'RepeatableRead',
                  timeout: writeBatch ? 120000 : 30000,
                })
                .catch((err) => {
                  if (!writeBatch && err instanceof TypeError) return runSqlQuery(prisma)
                  throw err
                })
            : await runSqlQuery(prisma)

        excludedMissingDateCount += missingAwardedCount
        sqlTotalRows = totalCount
        summaryMetrics = [
          { label: 'Activity Records', value: totalCount },
          { label: 'Unique Students', value: uniqueGroups },
          ...(excludedMissingDateCount > 0
            ? [{ label: 'Excluded (Missing Activity Date)', value: excludedMissingDateCount }]
            : []),
        ]
        rawRows = pagedAch
        break
      }

      const [rows, missingAwardedCount] = await Promise.all([
        prisma.achievement.findMany({
          where: combinedWhere,
          include: {
            studentProfile: {
              include: {
                user: { select: { firstName: true, lastName: true } },
                department: { select: { code: true } },
              },
            },
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        }),
        includeMissing ? Promise.resolve(0) : prisma.achievement.count({ where: { ...baseWhere, awardedAt: null } }),
      ])

      excludedMissingDateCount += missingAwardedCount
      const dateFiltered = includeMissing
        ? rows.filter((r) => {
            const res = evaluateOfficialDateFilter(r.awardedAt, r.createdAt, dateWindow, true)
            return res.included
          })
        : rows
      const uniqueStudents = new Set(dateFiltered.map((r) => r.studentProfileId)).size
      summaryMetrics = [
        { label: 'Activity Records', value: dateFiltered.length },
        { label: 'Unique Students', value: uniqueStudents },
        ...(excludedMissingDateCount > 0 ? [{ label: 'Excluded (Missing Activity Date)', value: excludedMissingDateCount }] : []),
      ]
      rawRows = dateFiltered.map((r) => {
        const resolved = resolveActivityDateWithFlag(r.awardedAt, r.createdAt)
        return {
          title: r.title,
          studentName: `${r.studentProfile.user.firstName} ${r.studentProfile.user.lastName}`,
          enrollmentNumber: r.studentProfile.enrollmentNumber ?? '—',
          departmentCode:
            (r.departmentId ? deptCodeById.get(r.departmentId) : undefined) ??
            r.studentProfile.department?.code ??
            'Unassigned',
          category: r.categoryCode ?? r.category,
          teamName: r.teamName ?? 'Individual',
          participationLevel: r.participationLevel ?? '—',
          status: r.status,
          activityDate: resolved.isFallbackCreatedAt
            ? `${resolved.date.toISOString().slice(0, 10)} (fallback)`
            : resolved.date.toISOString().slice(0, 10),
          verificationStatus: r.verificationStatus,
        }
      })
      break
    }

    case 'HACKATHONS': {
      const includeMissing = Boolean(filters.includeMissingActivityDates)
      const hackathonBaseWhere: Prisma.AchievementWhereInput = {
        institutionId,
        ...verificationWhere,
        ...(filters.participationLevel ? { participationLevel: filters.participationLevel } : {}),
        ...(buildAchievementCategoryWhere('HACKATHON') as Prisma.AchievementWhereInput),
        studentProfile: {
          ...(deptScopeFilter ? { departmentId: deptScopeFilter } : {}),
          ...(filters.batchYear ? { admissionYear: filters.batchYear } : {}),
        },
      }
      const hackathonDateWhere: Prisma.AchievementWhereInput = includeMissing
        ? {}
        : {
            awardedAt: {
              not: null,
              ...(dateWindow?.from ? { gte: dateWindow.from } : {}),
              ...(dateWindow?.to ? { lte: dateWindow.to } : {}),
            },
          }
      const achievementOptions = {
        where: { ...hackathonBaseWhere, ...hackathonDateWhere },
        include: {
          studentProfile: {
            include: {
              user: { select: { firstName: true, lastName: true } },
              department: { select: { code: true } },
            },
          },
        },
      } satisfies Prisma.AchievementFindManyArgs
      const eventOptions = {
        where: {
          institutionId,
          categoryCode: 'HACKATHON',
          ...(deptScopeFilter ? { departmentId: deptScopeFilter } : {}),
          ...(filters.participationLevel ? { level: filters.participationLevel } : {}),
          ...(dateWindow
            ? {
                startsAt: {
                  ...(dateWindow.from ? { gte: dateWindow.from } : {}),
                  ...(dateWindow.to ? { lte: dateWindow.to } : {}),
                },
              }
            : {}),
        },
        include: {
          department: { select: { code: true } },
          participation: {
            include: {
              user: {
                select: {
                  firstName: true,
                  lastName: true,
                  student: { select: { id: true, admissionYear: true, department: { select: { code: true } } } },
                },
              },
            },
          },
        },
      } satisfies Prisma.EventFindManyArgs
      const readExternal = (after?: string, take?: number) => prisma.achievement.findMany({
        ...achievementOptions, take, orderBy: { id: 'asc' },
        where: { AND: [achievementOptions.where, ...(after ? [{ id: { gt: after } }] : [])] },
      })
      const istDateWindow = await resolveIstTimestampWindow(institutionId, filters)
      const formatExternal = (r: Awaited<ReturnType<typeof readExternal>>[number]) => {
        const resolved = resolveActivityDateWithFlag(r.awardedAt, r.createdAt)
        return {
          title: r.title,
          studentName: `${r.studentProfile.user.firstName} ${r.studentProfile.user.lastName}`,
          departmentCode:
          (r.departmentId ? deptCodeById.get(r.departmentId) : undefined) ??
          r.studentProfile.department?.code ??
          'Unassigned',
          teamName: r.teamName ?? 'Individual',
          participationLevel: r.participationLevel ?? '—',
          status: r.status,
          activityDate: resolved.isFallbackCreatedAt
            ? `${resolved.date.toISOString().slice(0, 10)} (fallback)`
            : resolved.date.toISOString().slice(0, 10),
          verificationStatus: r.verificationStatus,
        }
      }
      const externalDateMatches = (row: Awaited<ReturnType<typeof readExternal>>[number]) =>
        isHackathonAchievement(row) && evaluateOfficialDateFilter(row.awardedAt, row.createdAt, dateWindow, includeMissing).included

      // A01: Single shared effective verification policy & deterministic comparator for preview + streaming XLSX
      const effectiveHackathonStatus =
        filters.verificationStatus ?? (includeUnverified ? 'ALL' : 'VERIFIED')
      const compareHackathonRows = (
        a: Record<string, string | number | boolean>,
        b: Record<string, string | number | boolean>,
      ) => {
        const dCmp = String(b.activityDate ?? '').localeCompare(String(a.activityDate ?? ''))
        if (dCmp !== 0) return dCmp
        const tCmp = String(a.title ?? '').localeCompare(String(b.title ?? ''))
        if (tCmp !== 0) return tCmp
        const sCmp = String(a.studentName ?? '').localeCompare(String(b.studentName ?? ''))
        if (sCmp !== 0) return sCmp
        const depCmp = String(a.departmentCode ?? '').localeCompare(String(b.departmentCode ?? ''))
        if (depCmp !== 0) return depCmp
        const tmCmp = String(a.teamName ?? '').localeCompare(String(b.teamName ?? ''))
        if (tmCmp !== 0) return tmCmp
        const stCmp = String(a.status ?? '').localeCompare(String(b.status ?? ''))
        if (stCmp !== 0) return stCmp
        return String(a.verificationStatus ?? '').localeCompare(String(b.verificationStatus ?? ''))
      }

      if (streamPlainExport) {
        const hackExportRows: ReportTableResult['rows'] = []
        let pCursor: string | undefined
        while (true) {
          const batch = await prisma.eventParticipation.findMany({
            where: {
              institutionId,
              event: eventOptions.where,
              user: {
                student: filters.batchYear
                  ? { is: { admissionYear: filters.batchYear } }
                  : { isNot: null },
              },
              registrationStatus: { not: 'CANCELLED' },
              ...(effectiveHackathonStatus === 'VERIFIED'
                ? { confirmedAt: { not: null } }
                : effectiveHackathonStatus === 'PENDING'
                  ? { confirmedAt: null }
                  : effectiveHackathonStatus === 'REJECTED'
                    ? { id: { in: [] } }
                    : {}),
              OR: [
                { attendanceStatus: { in: ['PRESENT', 'ATTENDED'] } },
                { registrationStatus: 'CONFIRMED', attendanceStatus: { not: 'ABSENT' } },
              ],
              ...(pCursor ? { id: { gt: pCursor } } : {}),
            },
            orderBy: { id: 'asc' },
            take: 500,
            include: {
              event: { include: { department: { select: { code: true } } } },
              user: eventOptions.include.participation.include.user,
            },
          })
          if (!batch.length) break
          pCursor = batch[batch.length - 1].id
          for (const p of batch) {
            if (!isWithinDateWindow(p.event.startsAt, istDateWindow)) continue
            hackExportRows.push({
              title: p.event.title,
              studentName: `${p.user.firstName} ${p.user.lastName}`,
              departmentCode: p.user.student?.department?.code ?? p.event.department.code,
              teamName: p.teamName ?? 'Individual',
              participationLevel: p.event.level,
              status: p.role === 'WINNER' ? 'WINNER' : 'PARTICIPATION',
              activityDate: formatInstitutionIsoDate(p.event.startsAt),
              verificationStatus: p.confirmedAt ? 'VERIFIED' : 'PENDING',
            })
          }
          if (batch.length < 500) break
        }

        let eCursor: string | undefined
        while (true) {
          const rows = await readExternal(eCursor, 500)
          if (!rows.length) break
          eCursor = rows[rows.length - 1].id
          const sourceIds = [...new Set(rows.flatMap((row) => (row.sourceEventId ? [row.sourceEventId] : [])))]
          const internal = sourceIds.length
            ? await prisma.event.findMany({
                where: { ...eventOptions.where, id: { in: sourceIds } },
                select: { id: true, startsAt: true },
              })
            : []
          const synced = new Set(
            internal.filter((event) => isWithinDateWindow(event.startsAt, istDateWindow)).map((event) => event.id),
          )
          for (const row of rows) {
            const duplicate = Boolean(row.sourceEventId && synced.has(row.sourceEventId))
            if (!duplicate && externalDateMatches(row)) {
              hackExportRows.push(formatExternal(row))
            }
          }
          if (rows.length < 500) break
        }

        hackExportRows.sort(compareHackathonRows)
        const limitedRows = hackExportRows.slice(0, Math.max(0, exportLimit))
        for (let i = 0; i < limitedRows.length; i += 500) {
          await writeBatch!(columns, limitedRows.slice(i, i + 500))
        }
        streamedRows = limitedRows.length
        sqlTotalRows = hackExportRows.length
        break
      }

      const [achRows, hackathonEvents] = await Promise.all([
        readExternal(),
        prisma.event.findMany(eventOptions),
      ])
      const externalHackathons = achRows
        .filter((r) => isHackathonAchievement(r))
        .filter((r) => {
          const res = evaluateOfficialDateFilter(r.awardedAt, r.createdAt, dateWindow, includeMissing)
          if (!res.included && res.isMissingActivityDate) excludedMissingDateCount += 1
          return res.included
        })

      const internalHackathons = hackathonEvents.filter((e) =>
        isWithinDateWindow(e.startsAt, istDateWindow),
      )

      // Deduplicate: track internal synced achievement IDs / sourceEventIds so we never double-count
      const internalEventIds = new Set(internalHackathons.map((e) => e.id))
      const externalOnly = externalHackathons.filter(
        (a) => !a.sourceEventId || !internalEventIds.has(a.sourceEventId),
      )

      const uniqueStudents = new Set<string>()
      const winningStudents = new Set<string>()
      const winningTeams = new Set<string>()
      let totalRegistrations = 0
      let actualParticipants = 0

      for (const a of externalOnly) {
        uniqueStudents.add(a.studentProfileId)
        actualParticipants += 1
        totalRegistrations += 1
        if (a.status === 'WINNER') {
          winningStudents.add(a.studentProfileId)
          if (a.teamName) winningTeams.add(`${a.title}::${a.teamName}`)
        }
      }

      const internalRows: Array<Record<string, string | number | boolean>> = []
      for (const evt of internalHackathons) {
        for (const p of evt.participation) {
          if (p.registrationStatus === 'CANCELLED') continue
          // Filter internal hackathon reporting to students only
          if (!p.user.student) continue
          // A01: Apply identical shared effectiveHackathonStatus & batchYear filters
          if (filters.batchYear && p.user.student.admissionYear !== filters.batchYear) continue
          const rowVerif = p.confirmedAt ? 'VERIFIED' : 'PENDING'
          if (
            effectiveHackathonStatus === 'VERIFIED' ||
            effectiveHackathonStatus === 'PENDING' ||
            effectiveHackathonStatus === 'REJECTED'
          ) {
            if (rowVerif !== effectiveHackathonStatus) continue
          }
          totalRegistrations += 1
          const isPresent =
            p.attendanceStatus === 'PRESENT' ||
            p.attendanceStatus === 'ATTENDED' ||
            (p.registrationStatus === 'CONFIRMED' && p.attendanceStatus !== 'ABSENT')
          if (!isPresent) continue
          actualParticipants += 1
          const stuKey = p.user.student.id
          uniqueStudents.add(stuKey)
          if (p.role === 'WINNER') {
            winningStudents.add(stuKey)
            if (p.teamName) winningTeams.add(`${evt.id}::${p.teamName}`)
          }
          internalRows.push({
            title: evt.title,
            studentName: `${p.user.firstName} ${p.user.lastName}`,
            departmentCode: p.user.student.department?.code ?? evt.department.code,
            teamName: p.teamName ?? 'Individual',
            participationLevel: evt.level,
            status: p.role === 'WINNER' ? 'WINNER' : 'PARTICIPATION',
            activityDate: formatInstitutionIsoDate(evt.startsAt),
            verificationStatus: rowVerif,
          })
        }
      }

      summaryMetrics = [
        { label: 'Hackathon Events', value: internalHackathons.length + new Set(externalOnly.map((a) => a.title)).size },
        { label: 'Registrations', value: totalRegistrations },
        { label: 'Actual Participants', value: actualParticipants },
        { label: 'Unique Students', value: uniqueStudents.size },
        { label: 'Winning Students', value: winningStudents.size },
        { label: 'Winning Teams', value: winningTeams.size },
        ...(excludedMissingDateCount > 0 ? [{ label: 'Excluded (Missing Activity Date)', value: excludedMissingDateCount }] : []),
      ]

      // A05: Deterministic tie-breaker ordering across preview, pagination, XLSX & snapshots
      rawRows = [
        ...internalRows,
        ...externalOnly.map(formatExternal),
      ].sort(compareHackathonRows)
      break
    }

    case 'CERTIFICATIONS': {
      const sCertsOptions = {
        where: {
          institutionId,
          ...verificationWhere,
          studentProfile: {
            ...(deptScopeFilter ? { departmentId: deptScopeFilter } : {}),
            ...(filters.batchYear ? { admissionYear: filters.batchYear } : {}),
          },
        },
        include: {
          studentProfile: {
            include: { user: { select: { firstName: true, lastName: true } }, department: { select: { code: true } } },
          },
        },
      }
      const querySCerts = (after?: string, take?: number) => prisma.studentCertification.findMany({
        ...sCertsOptions,
        orderBy: { id: 'asc' },
        ...(take ? { take, where: { AND: [sCertsOptions.where, ...(after ? [{ id: { gt: after } }] : [])] } } : {}),
      })
      const fCertsOptions = {
        where: {
          institutionId,
          ...verificationWhere,
          facultyProfile: {
            ...(deptScopeFilter ? { departmentId: deptScopeFilter } : {}),
          },
        },
        include: {
          facultyProfile: {
            include: { user: { select: { firstName: true, lastName: true } }, department: { select: { code: true } } },
          },
        },
      }
      const queryFCerts = (after?: string, take?: number) =>
        // A05: Student admission batch filter excludes faculty certifications
        filters.batchYear
          ? Promise.resolve([])
          : prisma.facultyCertification.findMany({
              ...fCertsOptions,
              orderBy: { id: 'asc' },
              ...(take ? { take, where: { AND: [fCertsOptions.where, ...(after ? [{ id: { gt: after } }] : [])] } } : {}),
            })
      const formatSCerts = (c: Awaited<ReturnType<typeof querySCerts>>[number]) => ({
        ownerKey: `S:${c.studentProfileId}`,
        name: c.name,
        issuer: c.issuer ?? '—',
        ownerName: `${c.studentProfile.user.firstName} ${c.studentProfile.user.lastName}`,
        ownerRole: 'STUDENT',
        departmentCode: c.studentProfile.department?.code ?? 'Unassigned',
        issuedDate: resolveEffectiveActivityDate(c.issuedAt, c.createdAt).toISOString().slice(0, 10),
        verificationStatus: c.verificationStatus,
      })
      const formatFCerts = (c: Awaited<ReturnType<typeof queryFCerts>>[number]) => ({
        ownerKey: `F:${c.facultyProfileId}`,
        name: c.name,
        issuer: c.issuer ?? '—',
        ownerName: `${c.facultyProfile.user.firstName} ${c.facultyProfile.user.lastName}`,
        ownerRole: 'FACULTY',
        departmentCode: c.facultyProfile.department?.code ?? 'Unassigned',
        issuedDate: resolveEffectiveActivityDate(c.issuedAt, c.createdAt).toISOString().slice(0, 10),
        verificationStatus: c.verificationStatus,
      })
      const includeRow = (row: { issuedAt: Date | null; createdAt: Date }) =>
        isWithinDateWindow(resolveEffectiveActivityDate(row.issuedAt, row.createdAt), dateWindow)
      if (streamPlainExport) {
        await streamPreset(querySCerts, (row) => {
          const { ownerKey: _, ...data } = formatSCerts(row)
          return data
        }, includeRow)
        await streamPreset(queryFCerts, (row) => {
          const { ownerKey: _, ...data } = formatFCerts(row)
          return data
        }, includeRow)
        break
      }
      const [sCerts, fCerts] = await Promise.all([querySCerts(), queryFCerts()])

      const combined = [
        ...sCerts.filter(includeRow).map(formatSCerts),
        ...fCerts.filter(includeRow).map(formatFCerts),
      ]
      summaryMetrics = [
        { label: 'Certification Records', value: combined.length },
        { label: 'Unique Earners', value: new Set(combined.map((c) => c.ownerKey)).size },
      ]
      rawRows = combined.map(({ ownerKey: _k, ...rest }) => rest)
      break
    }

    case 'INTERNSHIPS': {
      const dateRange = dateWindow
        ? {
            ...(dateWindow.from ? { gte: dateWindow.from } : {}),
            ...(dateWindow.to ? { lte: dateWindow.to } : {}),
          }
        : null
      const queryOptions = {
        where: {
          institutionId,
          ...verificationWhere,
          ...(dateRange
            ? { OR: [{ startDate: dateRange }, { startDate: null, createdAt: dateRange }] }
            : {}),
          ...(deptScopeFilter
            ? {
                OR: [
                  { departmentId: deptScopeFilter },
                  { departmentId: null, studentProfile: { departmentId: deptScopeFilter } },
                ],
              }
            : {}),
          ...(filters.batchYear ? { studentProfile: { admissionYear: filters.batchYear } } : {}),
        },
        include: {
          studentProfile: {
            include: { user: { select: { firstName: true, lastName: true } }, department: { select: { code: true } } },
          },
        },
      } as const
      const query = (after?: string, take?: number) => prisma.studentInternship.findMany({
        ...queryOptions,
        orderBy: { id: 'asc' },
        ...(take ? { take, where: { AND: [queryOptions.where, ...(after ? [{ id: { gt: after } }] : [])] } } : {}),
      })
      const formatRow = (r: Awaited<ReturnType<typeof query>>[number]) => ({
        company: r.organization,
        role: r.role ?? '—',
        studentName: `${r.studentProfile.user.firstName} ${r.studentProfile.user.lastName}`,
        departmentCode: r.studentProfile.department?.code ?? 'Unassigned',
        batchYear: r.studentProfile.admissionYear ?? '—',
        startDate: resolveEffectiveActivityDate(r.startDate, r.createdAt).toISOString().slice(0, 10),
        stipend: r.stipendAmount ?? '—',
        verificationStatus: r.verificationStatus,
      })
      const includeRow = (r: Awaited<ReturnType<typeof query>>[number]) => isWithinDateWindow(resolveEffectiveActivityDate(r.startDate, r.createdAt), dateWindow)
      if (streamPlainExport) {
        await streamPreset(query, formatRow, includeRow)
        break
      }
      const rows = await query()
      const filtered = rows.filter(includeRow)
      summaryMetrics = [
        { label: 'Internship Records', value: filtered.length },
        { label: 'Unique Students', value: new Set(filtered.map((r) => r.studentProfileId)).size },
      ]
      rawRows = filtered.map(formatRow)
      break
    }

    case 'PLACEMENTS': {
      const dateRange = dateWindow
        ? {
            ...(dateWindow.from ? { gte: dateWindow.from } : {}),
            ...(dateWindow.to ? { lte: dateWindow.to } : {}),
          }
        : null
      const queryOptions = {
        where: {
          institutionId,
          ...verificationWhere,
          ...(dateRange
            ? { OR: [{ offeredAt: dateRange }, { offeredAt: null, createdAt: dateRange }] }
            : {}),
          ...(deptScopeFilter
            ? {
                OR: [
                  { departmentId: deptScopeFilter },
                  { departmentId: null, studentProfile: { departmentId: deptScopeFilter } },
                ],
              }
            : {}),
          ...(filters.batchYear ? { studentProfile: { admissionYear: filters.batchYear } } : {}),
        },
        include: {
          studentProfile: {
            include: { user: { select: { firstName: true, lastName: true } }, department: { select: { code: true } } },
          },
        },
      } as const
      const query = (after?: string, take?: number) => prisma.studentPlacementOffer.findMany({
        ...queryOptions,
        orderBy: { id: 'asc' },
        ...(take ? { take, where: { AND: [queryOptions.where, ...(after ? [{ id: { gt: after } }] : [])] } } : {}),
      })
      const formatRow = (r: Awaited<ReturnType<typeof query>>[number]) => ({
        studentName: `${r.studentProfile.user.firstName} ${r.studentProfile.user.lastName}`,
        enrollmentNumber: r.studentProfile.enrollmentNumber ?? '—',
        departmentCode: r.studentProfile.department?.code ?? 'Unassigned',
        batchYear: r.studentProfile.admissionYear ?? '—',
        companyName: r.companyName,
        roleTitle: r.role,
        packageLpa: r.packageCtc ?? '—',
        offerStatus: r.status,
        verificationStatus: r.verificationStatus,
      })
      const includeRow = (r: Awaited<ReturnType<typeof query>>[number]) => isWithinDateWindow(resolveEffectiveActivityDate(r.offeredAt, r.createdAt), dateWindow)
      if (streamPlainExport) {
        await streamPreset(query, formatRow, includeRow)
        break
      }
      const rows = await query()
      const filtered = rows.filter(includeRow)
      const metrics = computePlacementMetrics(
        filtered.map((r) => {
          const num = r.packageCtc ? Number.parseFloat(r.packageCtc.replace(/[^0-9.]/g, '')) : null
          return {
            studentProfileId: r.studentProfileId,
            packageLpa: num !== null && Number.isFinite(num) ? num : null,
            offerStatus: r.status,
            verificationStatus: r.verificationStatus,
          }
        }),
        true,
      )
      summaryMetrics = [
        { label: 'Offers Received', value: metrics.offersReceived },
        { label: 'Students with Offers', value: metrics.studentsReceivingOffers },
        { label: 'Accepted Offers', value: metrics.acceptedOffers },
        { label: 'Confirmed Placed Students', value: metrics.confirmedPlacedStudents },
      ]
      rawRows = filtered.map(formatRow)
      break
    }

    case 'HIGHER_EDUCATION': {
      const queryOptions = {
        where: {
          institutionId,
          ...verificationWhere,
          studentProfile: {
            ...(deptScopeFilter ? { departmentId: deptScopeFilter } : {}),
            ...(filters.batchYear ? { admissionYear: filters.batchYear } : {}),
          },
        },
        include: {
          studentProfile: {
            include: { user: { select: { firstName: true, lastName: true } }, department: { select: { code: true } } },
          },
        },
      } as const
      const query = (after?: string, take?: number) => prisma.studentGraduateOutcome.findMany({
        ...queryOptions,
        orderBy: { id: 'asc' },
        ...(take ? { take, where: { AND: [queryOptions.where, ...(after ? [{ id: { gt: after } }] : [])] } } : {}),
      })
      const formatRow = (r: Awaited<ReturnType<typeof query>>[number]) => ({
        studentName: `${r.studentProfile.user.firstName} ${r.studentProfile.user.lastName}`,
        departmentCode: r.studentProfile.department?.code ?? 'Unassigned',
        outcomeType: r.outcomeType,
        institutionOrVenture: r.organizationOrUniversity ?? '—',
        programOrExam: r.programOrRole ?? '—',
        admissionYear: r.recordedAt.getFullYear(),
        verificationStatus: r.verificationStatus,
      })
      if (streamPlainExport) {
        await streamPreset(query, formatRow, (r) => isWithinDateWindow(r.recordedAt, dateWindow))
        break
      }
      const rows = (await query()).filter((r) => isWithinDateWindow(r.recordedAt, dateWindow))
      summaryMetrics = [
        { label: 'Graduate Outcomes', value: rows.length },
        { label: 'Unique Students', value: new Set(rows.map((r) => r.studentProfileId)).size },
      ]
      rawRows = rows.map(formatRow)
      break
    }

    case 'FACULTY_QUALIFICATIONS': {
      const queryOptions = {
        where: {
          institutionId,
          facultyProfile: { ...(deptScopeFilter ? { departmentId: deptScopeFilter } : {}) },
        },
        include: {
          facultyProfile: {
            include: { user: { select: { firstName: true, lastName: true } }, department: { select: { code: true } } },
          },
        },
      } as const
      const query = (after?: string, take?: number) => prisma.facultyEducation.findMany({
        ...queryOptions,
        orderBy: { id: 'asc' },
        ...(take ? { take, where: { AND: [queryOptions.where, ...(after ? [{ id: { gt: after } }] : [])] } } : {}),
      })
      const formatRow = (r: Awaited<ReturnType<typeof query>>[number]) => ({
        facultyName: `${r.facultyProfile.user.firstName} ${r.facultyProfile.user.lastName}`,
        employeeId: r.facultyProfile.employeeId ?? '—',
        departmentCode: r.facultyProfile.department?.code ?? 'Unassigned',
        degree: r.qualification,
        specialization: r.fieldOfStudy ?? '—',
        institutionName: r.institutionName,
        yearOfCompletion: r.yearCompleted ?? '—',
      })
      if (streamPlainExport) {
        await streamPreset(query, formatRow)
        break
      }
      const rows = await query()
      summaryMetrics = [
        { label: 'Qualification Records', value: rows.length },
        { label: 'Unique Faculty', value: new Set(rows.map((r) => r.facultyProfileId)).size },
      ]
      rawRows = rows.map(formatRow)
      break
    }

    case 'FACULTY_EXPERIENCE': {
      const queryOptions = {
        where: { institutionId, ...(deptScopeFilter ? { departmentId: deptScopeFilter } : {}) },
        include: {
          user: { select: { firstName: true, lastName: true } },
          department: { select: { code: true } },
          experiences: true,
        },
      } as const
      const query = (after?: string, take?: number) => prisma.facultyProfile.findMany({
        ...queryOptions,
        orderBy: { id: 'asc' },
        ...(take ? { take, where: { AND: [queryOptions.where, ...(after ? [{ id: { gt: after } }] : [])] } } : {}),
      })
      const formatRow = (r: Awaited<ReturnType<typeof query>>[number]) => {
        const calcYears = (type: string) =>
          Math.round(
            r.experiences
              .filter((e) => e.type === type && e.startDate)
              .reduce((acc, e) => {
                const end = e.endDate ?? new Date()
                return acc + Math.max(0, (end.getTime() - e.startDate!.getTime()) / (365.25 * 24 * 3600 * 1000))
              }, 0) * 10,
          ) / 10
        return {
          facultyName: `${r.user.firstName} ${r.user.lastName}`,
          employeeId: r.employeeId ?? '—',
          departmentCode: r.department?.code ?? 'Unassigned',
          designation: r.designation ?? '—',
          employmentStatus: r.employmentStatus,
          teachingYears: calcYears('TEACHING'),
          industryYears: calcYears('INDUSTRY'),
        }
      }
      if (streamPlainExport) {
        await streamPreset(query, formatRow)
        break
      }
      const rows = await query()
      summaryMetrics = [{ label: 'Unique Faculty Profiles', value: rows.length }]
      rawRows = rows.map(formatRow)
      break
    }

    case 'RESEARCH_PUBLICATIONS': {
      const canonicalOptions = {
        where: {
          institutionId,
          ...verificationWhere,
          ...(deptScopeFilter
            ? {
                contributors: {
                  some: {
                    OR: [
                      { departmentId: deptScopeFilter },
                      { departmentId: null, facultyProfile: { departmentId: deptScopeFilter } },
                    ],
                  },
                },
              }
            : {}),
        },
        include: { _count: { select: { contributors: true } } },
      }
      const queryCanonical = (after?: string, take?: number) => prisma.canonicalPublication.findMany({
        ...canonicalOptions,
        orderBy: { id: 'asc' },
        ...(take ? { take, where: { AND: [canonicalOptions.where, ...(after ? [{ id: { gt: after } }] : [])] } } : {}),
      })
      const facultyPapersOptions = {
        where: {
          institutionId,
          ...verificationWhere,
          facultyProfile: { ...(deptScopeFilter ? { departmentId: deptScopeFilter } : {}) },
        },
      }
      const queryFacultyPapers = (after?: string, take?: number) => prisma.facultyResearchPaper.findMany({
        ...facultyPapersOptions,
        orderBy: { id: 'asc' },
        ...(take ? { take, where: { AND: [facultyPapersOptions.where, ...(after ? [{ id: { gt: after } }] : [])] } } : {}),
      })
      const formatCanonical = (p: Awaited<ReturnType<typeof queryCanonical>>[number]) => ({
        id: p.id,
        title: p.title,
        sourceScope: 'Canonical Publication',
        venue: p.journalOrConference ?? '—',
        doi: p.doi ?? '—',
        indexing: p.indexing ?? '—',
        authorCount: Math.max(1, p._count.contributors),
        publishedDate: resolveEffectiveActivityDate(p.publishedAt, p.createdAt).toISOString().slice(0, 10),
        verificationStatus: p.verificationStatus,
      })
      const formatFacultyPapers = (p: Awaited<ReturnType<typeof queryFacultyPapers>>[number]) => ({
        id: p.id,
        title: p.title,
        sourceScope: 'Faculty Paper',
        venue: p.publication ?? '—',
        doi: p.doi ?? '—',
        indexing: '—',
        authorCount: 1,
        publishedDate: resolveEffectiveActivityDate(p.publishedAt, p.createdAt).toISOString().slice(0, 10),
        verificationStatus: p.verificationStatus,
      })
      const includeRow = (row: { publishedAt: Date | null; createdAt: Date }) =>
        isWithinDateWindow(resolveEffectiveActivityDate(row.publishedAt, row.createdAt), dateWindow)
      if (streamPlainExport) {
        await streamPreset(queryCanonical, (row) => {
          const { id: _, ...data } = formatCanonical(row)
          return data
        }, includeRow)
        await streamPreset(queryFacultyPapers, (row) => {
          const { id: _, ...data } = formatFacultyPapers(row)
          return data
        }, includeRow)
        break
      }
      const [canonical, facultyPapers] = await Promise.all([queryCanonical(), queryFacultyPapers()])

      const allPubs = [
        ...canonical.filter(includeRow).map(formatCanonical),
        ...facultyPapers.filter(includeRow).map(formatFacultyPapers),
      ]

      const pubMetrics = computeDistinctPublicationStats(
        allPubs.map((p) => ({
          id: p.id,
          doi: p.doi === '—' ? null : p.doi,
          title: p.title,
          verificationStatus: p.verificationStatus,
          authorCount: p.authorCount,
        })),
        true,
      )
      summaryMetrics = [
        { label: 'Distinct Publications', value: pubMetrics.distinctPublications },
        { label: 'Total Records', value: pubMetrics.totalRecords },
        { label: 'Author Credits', value: pubMetrics.totalAuthorCredits },
      ]
      rawRows = allPubs.map(({ id: _id, ...rest }) => rest)
      break
    }

    case 'FACULTY_FDPS': {
      const queryOptions = {
        where: {
          institutionId,
          ...verificationWhere,
          ...(dateWindow
            ? {
                startDate: {
                  ...(dateWindow.from ? { gte: dateWindow.from } : {}),
                  ...(dateWindow.to ? { lte: dateWindow.to } : {}),
                },
              }
            : {}),
          ...(deptScopeFilter
            ? {
                OR: [
                  { departmentId: deptScopeFilter },
                  { departmentId: null, facultyProfile: { departmentId: deptScopeFilter } },
                ],
              }
            : {}),
        },
        include: {
          facultyProfile: {
            include: { user: { select: { firstName: true, lastName: true } }, department: { select: { code: true } } },
          },
        },
      } as const
      const query = (after?: string, take?: number) => prisma.facultyDevelopmentProgram.findMany({
        ...queryOptions,
        orderBy: { id: 'asc' },
        ...(take ? { take, where: { AND: [queryOptions.where, ...(after ? [{ id: { gt: after } }] : [])] } } : {}),
      })
      const formatRow = (r: Awaited<ReturnType<typeof query>>[number]) => ({
        title: r.title,
        facultyName: `${r.facultyProfile.user.firstName} ${r.facultyProfile.user.lastName}`,
        departmentCode:
          (r.departmentId ? deptCodeById.get(r.departmentId) : undefined) ??
          r.facultyProfile.department?.code ??
          'Unassigned',
        organizer: r.organizer,
        mode: r.mode,
        startDate: r.startDate.toISOString().slice(0, 10),
        endDate: r.endDate.toISOString().slice(0, 10),
        verificationStatus: r.verificationStatus,
      })
      const includeRow = (r: Awaited<ReturnType<typeof query>>[number]) => isWithinDateWindow(resolveEffectiveActivityDate(r.startDate, r.createdAt), dateWindow)
      if (streamPlainExport) {
        await streamPreset(query, formatRow, includeRow)
        break
      }
      const rows = await query()
      const filtered = rows.filter(includeRow)
      summaryMetrics = [
        { label: 'FDP / STTP Records', value: filtered.length },
        { label: 'Unique Faculty', value: new Set(filtered.map((r) => r.facultyProfileId)).size },
      ]
      rawRows = filtered.map(formatRow)
      break
    }

    case 'FACULTY_CONSULTANCY': {
      const queryOptions = {
        where: {
          institutionId,
          ...verificationWhere,
          ...(dateWindow
            ? {
                startDate: {
                  ...(dateWindow.from ? { gte: dateWindow.from } : {}),
                  ...(dateWindow.to ? { lte: dateWindow.to } : {}),
                },
              }
            : {}),
          ...(deptScopeFilter
            ? {
                OR: [
                  { departmentId: deptScopeFilter },
                  { departmentId: null, facultyProfile: { departmentId: deptScopeFilter } },
                ],
              }
            : {}),
        },
        include: {
          facultyProfile: {
            include: { user: { select: { firstName: true, lastName: true } }, department: { select: { code: true } } },
          },
        },
      } as const
      const query = (after?: string, take?: number) => prisma.facultyConsultancy.findMany({
        ...queryOptions,
        orderBy: { id: 'asc' },
        ...(take ? { take, where: { AND: [queryOptions.where, ...(after ? [{ id: { gt: after } }] : [])] } } : {}),
      })
      const formatRow = (r: Awaited<ReturnType<typeof query>>[number]) => ({
        title: r.title,
        facultyName: `${r.facultyProfile.user.firstName} ${r.facultyProfile.user.lastName}`,
        departmentCode:
          (r.departmentId ? deptCodeById.get(r.departmentId) : undefined) ??
          r.facultyProfile.department?.code ??
          'Unassigned',
        clientOrganization: r.clientOrganization,
        amount: r.amount ?? 0,
        startDate: r.startDate.toISOString().slice(0, 10),
        verificationStatus: r.verificationStatus,
      })
      const includeRow = (r: Awaited<ReturnType<typeof query>>[number]) => isWithinDateWindow(resolveEffectiveActivityDate(r.startDate, r.createdAt), dateWindow)
      if (streamPlainExport) {
        await streamPreset(query, formatRow, includeRow)
        break
      }
      const rows = await query()
      const filtered = rows.filter(includeRow)
      const totalAmount = filtered.reduce((acc, r) => acc + (Number(r.amount) || 0), 0)
      summaryMetrics = [
        { label: 'Consultancy Projects', value: filtered.length },
        { label: 'Unique Faculty', value: new Set(filtered.map((r) => r.facultyProfileId)).size },
        { label: 'Total Amount', value: totalAmount },
      ]
      rawRows = filtered.map(formatRow)
      break
    }

    case 'FACULTY_WORKLOAD': {
      const ayLabels = ayLabel ? ayLabel.split(',').map((s) => s.trim()).filter(Boolean) : []
      const queryOptions = {
        where: {
          institutionId,
          ...(filters.semester ? { semester: filters.semester } : {}),
          ...(ayLabels.length > 0 ? { academicYear: { in: ayLabels } } : {}),
          facultyProfile: { ...(deptScopeFilter ? { departmentId: deptScopeFilter } : {}) },
        },
        include: {
          facultyProfile: {
            include: { user: { select: { firstName: true, lastName: true } }, department: { select: { code: true } } },
          },
        },
      } as const
      const query = (after?: string, take?: number) => prisma.facultyTeachingLoad.findMany({
        ...queryOptions,
        orderBy: { id: 'asc' },
        ...(take ? { take, where: { AND: [queryOptions.where, ...(after ? [{ id: { gt: after } }] : [])] } } : {}),
      })
      const formatRow = (r: Awaited<ReturnType<typeof query>>[number]) => ({
        facultyName: `${r.facultyProfile.user.firstName} ${r.facultyProfile.user.lastName}`,
        departmentCode: r.facultyProfile.department?.code ?? 'Unassigned',
        academicYear: r.academicYear,
        semester: r.semester,
        courseCode: r.subjectCode ? `${r.subjectCode} — ${r.subjectName}` : r.subjectName,
        hoursPerWeek: r.hoursPerWeek,
        studentCount: r.studentCount ?? '—',
      })
      if (streamPlainExport) {
        await streamPreset(query, formatRow)
        break
      }
      const rows = await query()
      summaryMetrics = [
        { label: 'Workload Entries', value: rows.length },
        { label: 'Unique Faculty', value: new Set(rows.map((r) => r.facultyProfileId)).size },
      ]
      rawRows = rows.map(formatRow)
      break
    }

    case 'EVENTS': {
      const queryOptions = {
        where: {
          institutionId,
          ...(deptScopeFilter ? { departmentId: deptScopeFilter } : {}),
          ...(filters.eventType ? { OR: [{ type: filters.eventType }, { categoryCode: filters.eventType }] } : {}),
        },
        include: {
          department: { select: { code: true } },
          participation: {
            select: { userId: true, registrationStatus: true, attendanceStatus: true, role: true },
          },
        },
        orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
      } satisfies Prisma.EventFindManyArgs
      const query = (after?: string, take?: number) => prisma.event.findMany({
        ...queryOptions,
        take,
        ...(after ? { cursor: { institutionId_id: { institutionId, id: after } }, skip: 1 } : {}),
      })
      const istDateWindow = await resolveIstTimestampWindow(institutionId, filters)
      const includeRow = (e: Awaited<ReturnType<typeof query>>[number]) => isWithinDateWindow(e.startsAt, istDateWindow)
      let totalRegs = 0
      let totalConfirmed = 0
      let totalAttended = 0
      let totalAbsent = 0
      let totalWinners = 0
      const formatRow = (e: Awaited<ReturnType<typeof query>>[number]) => {
        const m = computeEventParticipationMetrics(e.participation)
        totalRegs += m.registrations
        totalConfirmed += m.confirmedParticipants
        totalAttended += m.attendedParticipants
        totalAbsent += m.absentParticipants
        totalWinners += m.winners
        return {
          title: e.title,
          departmentCode: e.department.code,
          category: e.categoryCode ?? e.type,
          level: e.level,
          status: e.status,
          registeredCount: m.registrations,
          confirmedCount: m.confirmedParticipants,
          attendedCount: m.attendedParticipants,
          absentCount: m.absentParticipants,
          pendingCount: m.pendingParticipants,
          cancelledCount: m.cancelledParticipants,
          winnersCount: m.winners,
          startDate: formatInstitutionIsoDate(e.startsAt),
        }
      }
      if (streamPlainExport) {
        await streamPreset(query, formatRow, includeRow)
        break
      }
      const filtered = (await query()).filter(includeRow)
      rawRows = filtered.map(formatRow)
      summaryMetrics = [
        { label: 'Total Events', value: filtered.length },
        { label: 'Registrations', value: totalRegs },
        { label: 'Confirmed', value: totalConfirmed },
        { label: 'Attended', value: totalAttended },
        { label: 'Absent', value: totalAbsent },
        { label: 'Winners', value: totalWinners },
      ]
      break
    }

    case 'VERIFICATION_AGING': {
      const aging = await verificationQueueAging({ principal })
      rawRows = aging.map((r) => ({ ...r }))
      summaryMetrics = [{ label: 'Total Pending', value: aging.reduce((s, r) => s + r.totalPending, 0) }]
      break
    }

    case 'COMPLETENESS_LAGGARDS': {
      const options = { principal, departmentId: filters.departmentId ?? null, threshold: filters.threshold ?? 50 }
      const format = (r: Awaited<ReturnType<typeof profileCompletenessLaggards>>[number]) => ({
        name: r.name,
        email: r.email,
        role: r.role,
        departmentName: r.departmentName,
        completenessPercentage: `${r.completenessPercentage}%`,
        missingSummary: r.missingSections.join(', '),
      })
      if (streamPlainExport) {
        let batch: ReportTableResult['rows'] = []
        for await (const row of streamCompletenessLaggards(options)) {
          batch.push(format(row))
          if (batch.length === 500) {
            await writeBatch!(columns, batch)
            streamedRows += batch.length
            batch = []
          }
        }
        if (batch.length) await writeBatch!(columns, batch)
        streamedRows += batch.length
        sqlTotalRows = streamedRows
        break
      }
      const laggards = await profileCompletenessLaggards(options)
      rawRows = laggards.map(format)
      summaryMetrics = [{ label: 'Flagged Profiles', value: laggards.length }]
      break
    }

    case 'CRITERION_COVERAGE': {
      const cov = await criterionCoverageReport({ principal })
      rawRows = cov.map((r) => ({
        code: r.code,
        label: r.label,
        verifiedCount: r.verifiedCount,
        totalTaggedCount: r.totalTaggedCount,
        status: r.isGap ? 'Gap (0 verified)' : 'Covered',
      }))
      summaryMetrics = [{ label: 'Zero-Coverage Criteria', value: cov.filter((c) => c.isGap).length }]
      break
    }

    case 'CERT_RESEARCH_PATENT': {
      const effectiveRange =
        dateWindow?.from || dateWindow?.to
          ? {
              from: dateWindow.from ? dateWindow.from.toISOString().slice(0, 10) : null,
              to: dateWindow.to ? dateWindow.to.toISOString().slice(0, 10) : null,
            }
          : filters.dateFrom || filters.dateTo
            ? { from: filters.dateFrom ?? null, to: filters.dateTo ?? null }
            : undefined
      const stats = await certificationResearchPatentStats({
        principal,
        departmentId: filters.departmentId ?? null,
        departmentIds: filters.departmentIds ?? null,
        batchYear: filters.batchYear ?? null,
        dateRange: effectiveRange,
        dateIntervals: dateWindow?.intervals ?? null,
        includeUnverified,
        verificationStatus: filters.verificationStatus,
      })
      rawRows = stats.map((r) => ({ ...r }))
      summaryMetrics = [
        { label: 'Total Records', value: stats.reduce((s, r) => s + r.count, 0) },
      ]
      break
    }

    case 'DATA_QUALITY': {
      const stuDeptWhere = deptScopeFilter ? { departmentId: deptScopeFilter } : {}
      const facDeptWhere = deptScopeFilter ? { departmentId: deptScopeFilter } : {}
      const achDeptWhere: Prisma.AchievementWhereInput = deptScopeFilter
        ? {
            OR: [
              { departmentId: deptScopeFilter },
              { departmentId: null, studentProfile: { departmentId: deptScopeFilter } },
            ],
          }
        : {}
      const certDeptWhere: Prisma.StudentCertificationWhereInput = deptScopeFilter
        ? {
            OR: [
              { departmentId: deptScopeFilter },
              { departmentId: null, studentProfile: { departmentId: deptScopeFilter } },
            ],
          }
        : {}
      const [missingEnrollment, missingStudentDept, missingEmployeeId, unverifiedAch, missingEvidenceAch, missingAchDate, missingCertDate] =
        await Promise.all([
          prisma.studentProfile.count({ where: { institutionId, ...stuDeptWhere, enrollmentNumber: null } }),
          deptScopeFilter
            ? Promise.resolve(0)
            : prisma.studentProfile.count({ where: { institutionId, departmentId: null } }),
          prisma.facultyProfile.count({ where: { institutionId, ...facDeptWhere, employeeId: null } }),
          prisma.achievement.count({ where: { institutionId, ...achDeptWhere, verificationStatus: 'PENDING' } }),
          prisma.achievement.count({ where: { institutionId, ...achDeptWhere, documentUrls: { isEmpty: true } } }),
          prisma.achievement.count({ where: { institutionId, ...achDeptWhere, awardedAt: null } }),
          prisma.studentCertification.count({ where: { institutionId, ...certDeptWhere, issuedAt: null } }),
        ])
      rawRows = [
        { checkName: 'Students missing enrollment number', scope: 'Student Profiles', issueCount: missingEnrollment, severity: missingEnrollment > 0 ? 'HIGH' : 'OK', recommendation: 'Assign enrollment numbers in Admin → Users & Access' },
        { checkName: 'Students missing department assignment', scope: 'Student Profiles', issueCount: missingStudentDept, severity: missingStudentDept > 0 ? 'HIGH' : 'OK', recommendation: 'Assign department in Student Identity' },
        { checkName: 'Faculty missing employee ID', scope: 'Faculty Profiles', issueCount: missingEmployeeId, severity: missingEmployeeId > 0 ? 'MEDIUM' : 'OK', recommendation: 'Assign employee ID in Faculty Identity' },
        { checkName: 'Pending unverified achievements', scope: 'Verification Queue', issueCount: unverifiedAch, severity: unverifiedAch > 0 ? 'MEDIUM' : 'OK', recommendation: 'Review in Admin → Verifications' },
        { checkName: 'Achievements without supporting evidence URLs', scope: 'Evidence Audit', issueCount: missingEvidenceAch, severity: missingEvidenceAch > 0 ? 'MEDIUM' : 'OK', recommendation: 'Request evidence via Data Collection Requests' },
        { checkName: 'Achievements missing actual activity date (awardedAt)', scope: 'Official Date Audit', issueCount: missingAchDate, severity: missingAchDate > 0 ? 'MEDIUM' : 'OK', recommendation: 'Update actual activity dates so records appear in official dated reports' },
        { checkName: 'Student certifications missing issuedAt date', scope: 'Official Date Audit', issueCount: missingCertDate, severity: missingCertDate > 0 ? 'LOW' : 'OK', recommendation: 'Add certificate issue dates' },
      ]
      summaryMetrics = [{ label: 'Total Quality Flags', value: rawRows.reduce((s, r) => s + Number(r.issueCount), 0) }]
      break
    }

    default: {
      const _exhaustive: never = entityType
      throw new Error(`Unsupported report type: ${String(_exhaustive)}`)
    }
  }

  const drillVal = filters.drillDownValue
  const isDrillDown = Boolean(filters.groupBy && drillVal !== undefined && drillVal !== '')
  const drillFilteredRows = isDrillDown
    ? rawRows.filter((row) => String(row[filters.groupBy!] ?? 'Unspecified') === drillVal)
    : rawRows

  const grouped = !isDrillDown ? applyGrouping(rawRows, filters.groupBy) : null
  const effectiveColumns = grouped ? grouped.columns : columns
  const effectiveRows = grouped ? grouped.rows : drillFilteredRows
  const { pagedRows, totalRows, page, pageSize, truncated } =
    sqlTotalRows !== null
      ? {
          pagedRows: effectiveRows,
          totalRows: sqlTotalRows,
          page: filters.exportAll ? 1 : Math.max(1, filters.page ?? 1),
          pageSize: filters.exportAll
            ? effectiveRows.length || 1
            : Math.min(500, Math.max(1, filters.pageSize ?? 25)),
          truncated: Boolean(filters.exportAll && (sqlTotalRows > exportLimit || sqlTotalRows > effectiveRows.length + streamedRows)),
        }
      : applySortAndPaginate(effectiveRows, filters)

  if (writeBatch && filters.exportAll) {
    for (let offset = 0; offset < pagedRows.length; offset += 1000) {
      await writeBatch(effectiveColumns, pagedRows.slice(offset, offset + 1000))
    }
  }

  return {
    entityType,
    title: isDrillDown ? `${registry.label} — ${filters.groupBy}: ${drillVal}` : registry.label,
    subtitle: instConfig.reportHeaderSubtitle || registry.description,
    institutionName: instConfig.reportHeaderTitle
      ? `${institution?.name ?? 'Attainly Institution'} — ${instConfig.reportHeaderTitle}`
      : (institution?.name ?? 'Attainly Institution'),
    countingUnit: registry.countingUnit,
    dateFieldSemantics: registry.dateFieldSemantics,
    verificationScope: filters.includeMissingActivityDates
      ? `${verificationScope} (Provisional: includes missing activity dates)`
      : verificationScope,
    excludedMissingDateCount,
    groupedBy: grouped ? filters.groupBy : undefined,
    drillDownValue: isDrillDown ? drillVal : undefined,
    appliedFilters: {
      ...(filters.departmentIds?.length ? { departments: filters.departmentIds.map((id) => deptCodeById.get(id) ?? id).join(', ') } : {}),
      ...(ayLabel ? { academicYear: ayLabel } : {}),
      ...(filters.departmentId ? { departmentId: filters.departmentId } : {}),
      ...(filters.batchYear ? { batchYear: String(filters.batchYear) } : {}),
      ...(filters.dateFrom ? { from: filters.dateFrom } : {}),
      ...(filters.dateTo ? { to: filters.dateTo } : {}),
      ...(isDrillDown ? { [`${filters.groupBy}`]: drillVal! } : {}),
    },
    summaryMetrics,
    columns: effectiveColumns,
    rows: writeBatch && filters.exportAll ? [] : pagedRows,
    totalRows,
    page,
    pageSize,
    ...(truncated ? { truncated } : {}),
    generatedAt,
  }
}

/**
 * C03: Shared server-derived effective department scope helper for both standard
 * and package snapshots. Always strips any client-supplied `__effectiveDepartmentIds`.
 */
export function buildSnapshotEffectiveScopeFilters(
  allowedDepts: string[] | null,
  baseFilters: Record<string, unknown>,
): Record<string, unknown> {
  const storedFilters: Record<string, unknown> = { ...baseFilters }
  delete storedFilters.__effectiveDepartmentIds
  if (allowedDepts !== null) {
    const requested = Array.isArray(baseFilters.departmentIds) && baseFilters.departmentIds.length > 0
      ? (baseFilters.departmentIds as unknown[]).filter((d): d is string => typeof d === 'string' && d.trim().length > 0).map((d) => d.trim())
      : typeof baseFilters.departmentId === 'string' && baseFilters.departmentId.trim()
        ? [baseFilters.departmentId.trim()]
        : []
    const effective = requested.length > 0 ? requested : allowedDepts
    storedFilters.__effectiveDepartmentIds = [...new Set(effective)]
  }
  return storedFilters
}

export async function createReportSnapshot(
  principal: AuthenticatedPrincipal,
  input: {
    name: string
    savedReportId?: string | null
    entityType?: ReportEntityType
    result?: ReportTableResult
    filters: ReportFilterValues
  },
) {
  requirePermission(principal, 'report:view')
  const entityType = input.entityType ?? input.result?.entityType
  if (!entityType || !(entityType in REPORT_REGISTRY)) {
    throw new Error('Valid report entityType is required to create a snapshot.')
  }
  // AUD-10: Always regenerate authoritative snapshot server-side from validated filters
  const authoritative = await runStudioReport(principal, entityType, {
    ...input.filters,
    exportAll: true,
  })
  // B03 / C03: Persist server-derived effective department scope (never trusting client-supplied metadata).
  const allowedDepts = await resolveDepartmentScope(principal)
  const storedFilters = buildSnapshotEffectiveScopeFilters(
    allowedDepts,
    input.filters as Record<string, unknown>,
  )
  return prisma.reportSnapshot.create({
    data: {
      institutionId: principal.institutionId,
      savedReportId: input.savedReportId ?? null,
      name: input.name.trim(),
      entityType: authoritative.entityType,
      filters: storedFilters as unknown as Prisma.InputJsonValue,
      metricDefinition: authoritative.countingUnit ?? authoritative.subtitle,
      verificationScope: authoritative.verificationScope ?? 'Verified records only',
      rowCount: authoritative.totalRows ?? authoritative.rows.length,
      payload: authoritative as unknown as Prisma.InputJsonValue,
      createdByUserId: principal.userId,
    },
  })
}

function canPrincipalAccessSnapshotScope(
  allowedDepts: string[] | null,
  rawFilters: unknown,
  rawPayload?: unknown,
): boolean {
  // Institution-wide admin principal has full institution scope.
  if (allowedDepts === null) return true
  // Unassigned coordinator cannot access any department-scoped or institutional snapshot.
  if (allowedDepts.length === 0) return false

  const extractDeptIds = (obj: unknown): string[] => {
    if (!obj || typeof obj !== 'object') return []
    const rec = obj as Record<string, unknown>
    if (Array.isArray(rec.__effectiveDepartmentIds)) {
      return rec.__effectiveDepartmentIds
        .filter((d): d is string => typeof d === 'string' && d.trim().length > 0)
        .map((d) => d.trim())
    }
    const out: string[] = []
    if (typeof rec.departmentId === 'string' && rec.departmentId.trim()) {
      out.push(rec.departmentId.trim())
    }
    if (Array.isArray(rec.departmentIds)) {
      for (const d of rec.departmentIds) {
        if (typeof d === 'string' && d.trim()) out.push(d.trim())
      }
    }
    return out
  }

  let deptIds = extractDeptIds(rawFilters)
  if (deptIds.length === 0 && rawPayload && typeof rawPayload === 'object') {
    const meta = (rawPayload as { metadata?: { appliedFilters?: unknown } }).metadata
    deptIds = extractDeptIds(meta?.appliedFilters)
  }
  // Fail closed: institution-wide / unprovable legacy snapshots cannot be read by scoped coordinators.
  if (deptIds.length === 0) return false
  return deptIds.every((id) => allowedDepts.includes(id))
}

export async function listReportSnapshots(
  principal: AuthenticatedPrincipal,
  options?: { offset?: number; limit?: number },
) {
  requirePermission(principal, 'report:view')
  const allowedDepts = await resolveDepartmentScope(principal)
  const take = Math.min(50, Math.max(1, options?.limit ?? 20))
  const skip = Math.max(0, options?.offset ?? 0)
  if (allowedDepts !== null && allowedDepts.length === 0) return []

  // B04: Authorization-aware deterministic pagination (no duplicates or missed rows across pages).
  const targetCount = skip + take
  const authorized: Array<{
    id: string
    institutionId: string
    name: string
    entityType: string
    rowCount: number
    verificationScope: string
    filters: Prisma.JsonValue
    createdAt: Date
    createdByUserId: string
  }> = []
  let dbSkip = 0
  const chunkSize = 100
  while (authorized.length < targetCount) {
    const batch = await prisma.reportSnapshot.findMany({
      where: {
        institutionId: principal.institutionId,
        ...(allowedDepts !== null ? { createdByUserId: principal.userId } : {}),
      },
      select: {
        id: true,
        institutionId: true,
        name: true,
        entityType: true,
        rowCount: true,
        verificationScope: true,
        filters: true,
        createdAt: true,
        createdByUserId: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: dbSkip,
      take: chunkSize,
    })
    if (batch.length === 0) break
    dbSkip += batch.length
    for (const row of batch) {
      if (canPrincipalAccessSnapshotScope(allowedDepts, row.filters)) {
        authorized.push(row)
        if (authorized.length >= targetCount) break
      }
    }
    if (batch.length < chunkSize) break
  }
  return authorized.slice(skip, skip + take)
}

export async function getReportSnapshotPayload(principal: AuthenticatedPrincipal, snapshotId: string) {
  requirePermission(principal, 'report:view')
  const allowedDepts = await resolveDepartmentScope(principal)
  if (allowedDepts !== null && allowedDepts.length === 0) return null
  const snap = await prisma.reportSnapshot.findFirst({
    where: {
      id: snapshotId,
      institutionId: principal.institutionId,
      ...(allowedDepts !== null ? { createdByUserId: principal.userId } : {}),
    },
    select: {
      id: true,
      filters: true,
      payload: true,
    },
  })
  if (!snap) return null
  if (!canPrincipalAccessSnapshotScope(allowedDepts, snap.filters, snap.payload)) {
    return null
  }
  return snap
}
