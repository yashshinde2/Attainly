import 'server-only'
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/server/db'
import { ClientError } from '@/lib/server/api-error'
import {
  assertDepartmentAccess,
  resolveDepartmentScope,
} from '@/lib/server/services/admin-command'
import { requirePermission, type AuthenticatedPrincipal } from '@/lib/server/authorization'
import type {
  AnalyticsDateInterval,
  AnalyticsEffectiveFilters,
  AnalyticsScopeInput,
} from '@/lib/analytics/types'

export const ANALYTICS_SMALL_GROUP_THRESHOLD = 5

export interface ResolvedAnalyticsScope {
  institutionId: string
  /** null = entire institution (admin only); string[] = validated explicit or coordinator-bounded department IDs. */
  departmentIds: string[] | null
  academicYearId: string | null
  academicYearIds: string[]
  academicYearLabel: string | null
  academicYearLabels: string[]
  /** Legacy contiguous envelope (only used when single interval); prefer dateIntervals for SQL filters. */
  dateFrom: Date | null
  dateTo: Date | null
  /** Independent date intervals supporting nonconsecutive academic years intersected with explicit dates. */
  dateIntervals: AnalyticsDateInterval[]
  /** True when explicit date bounds intersected with selected academic years yield an empty window. */
  isEmptyWindow: boolean
  verificationMode: 'VERIFIED_ONLY' | 'ALL_STATUSES'
  effectiveFilters: AnalyticsEffectiveFilters
}

function checkAnalyticsPermission(principal: AuthenticatedPrincipal) {
  if (principal.permissions.includes('report:view')) {
    requirePermission(principal, 'report:view')
    return
  }
  requirePermission(principal, 'user:manage')
}

function parseOptionalDate(raw: string | Date | null | undefined, label: string): Date | null {
  if (!raw) return null
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) {
      throw new ClientError(`Invalid ${label} date.`, 400)
    }
    return raw
  }
  const trimmed = raw.trim()
  if (!trimmed) return null
  const parsed = new Date(trimmed)
  if (Number.isNaN(parsed.getTime())) {
    throw new ClientError(`Invalid ${label} date.`, 400)
  }
  return parsed
}

/**
 * Builds a parameterized SQL interval predicate for a date column.
 * Supports nonconsecutive academic years without including intermediate unselected years.
 */
export function buildIntervalPredicate(
  columnSql: Prisma.Sql,
  scope: Pick<ResolvedAnalyticsScope, 'dateIntervals' | 'isEmptyWindow'>,
): Prisma.Sql {
  if (scope.isEmptyWindow) {
    return Prisma.sql`AND 1 = 0`
  }
  if (scope.dateIntervals.length === 0) {
    return Prisma.empty
  }
  if (scope.dateIntervals.length === 1) {
    const iv = scope.dateIntervals[0]
    return Prisma.sql`AND ${columnSql} >= ${iv.start} AND ${columnSql} <= ${iv.end}`
  }
  const clauses = scope.dateIntervals.map(
    (iv) => Prisma.sql`(${columnSql} >= ${iv.start} AND ${columnSql} <= ${iv.end})`,
  )
  return Prisma.sql`AND (${Prisma.join(clauses, ' OR ')})`
}

/**
 * Shared authoritative scope resolver for all institutional analytics services.
 * A01: Strictly rejects invalid, unknown, and cross-institution departments and academic years.
 * Never silently widens an invalid or empty filter.
 */
export async function resolveAnalyticsScope(
  principal: AuthenticatedPrincipal,
  input: AnalyticsScopeInput = {},
): Promise<ResolvedAnalyticsScope> {
  checkAnalyticsPermission(principal)
  const allowedDepts = await resolveDepartmentScope(principal)

  // Validate requested department IDs against BOTH authorization scope AND institution existence.
  const requestedDeptIds = Array.from(
    new Set(
      [
        ...(input.departmentIds ?? []),
        ...(input.departmentId ? [input.departmentId] : []),
      ]
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  )

  if (requestedDeptIds.length > 0) {
    for (const deptId of requestedDeptIds) {
      assertDepartmentAccess(allowedDepts, deptId)
    }
    const existingDepts = await prisma.department.findMany({
      where: {
        institutionId: principal.institutionId,
        id: { in: requestedDeptIds },
      },
      select: { id: true },
    })
    if (existingDepts.length !== requestedDeptIds.length) {
      throw new ClientError('One or more selected departments do not exist in this institution.', 400)
    }
  }

  const departmentIds: string[] | null =
    requestedDeptIds.length > 0
      ? requestedDeptIds
      : allowedDepts !== null
        ? allowedDepts
        : null

  // Validate requested academic years strictly — reject unknown/foreign values instead of widening.
  const requestedAyIds = Array.from(
    new Set(
      [
        ...(input.academicYearIds ?? []),
        ...(input.academicYearId ? [input.academicYearId] : []),
      ]
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  )
  const requestedAyLabel = input.academicYearLabel?.trim() || null

  const ayRecords: Array<{ id: string; label: string; startDate: Date; endDate: Date }> = []

  if (requestedAyIds.length > 0) {
    const rows = await prisma.academicYear.findMany({
      where: {
        institutionId: principal.institutionId,
        id: { in: requestedAyIds },
      },
      select: { id: true, label: true, startDate: true, endDate: true },
      orderBy: { startDate: 'asc' },
    })
    if (rows.length !== requestedAyIds.length) {
      throw new ClientError('One or more selected academic years are invalid or belong to another institution.', 400)
    }
    ayRecords.push(...rows)
  } else if (requestedAyLabel) {
    const ay = await prisma.academicYear.findUnique({
      where: {
        institutionId_label: {
          institutionId: principal.institutionId,
          label: requestedAyLabel,
        },
      },
      select: { id: true, label: true, startDate: true, endDate: true },
    })
    if (!ay) {
      throw new ClientError(`Academic year "${requestedAyLabel}" does not exist in this institution.`, 400)
    }
    ayRecords.push(ay)
  }

  const explicitFrom = parseOptionalDate(input.dateFrom, 'start')
  const explicitTo = parseOptionalDate(input.dateTo, 'end')
  if (explicitFrom && explicitTo && explicitFrom > explicitTo) {
    throw new ClientError('Start date must be on or before end date.', 400)
  }

  // Build independent intervals for nonconsecutive academic years and intersect with explicit dates.
  let rawIntervals: AnalyticsDateInterval[] = ayRecords.map((ay) => ({
    start: ay.startDate,
    end: ay.endDate,
  }))

  let isEmptyWindow = false
  if (explicitFrom || explicitTo) {
    if (rawIntervals.length === 0) {
      if (explicitFrom && explicitTo) {
        rawIntervals = [{ start: explicitFrom, end: explicitTo }]
      } else if (explicitFrom) {
        rawIntervals = [{ start: explicitFrom, end: new Date('9999-12-31T23:59:59.999Z') }]
      } else if (explicitTo) {
        rawIntervals = [{ start: new Date('1970-01-01T00:00:00.000Z'), end: explicitTo }]
      }
    } else {
      const intersected: AnalyticsDateInterval[] = []
      for (const iv of rawIntervals) {
        const start = explicitFrom && explicitFrom > iv.start ? explicitFrom : iv.start
        const end = explicitTo && explicitTo < iv.end ? explicitTo : iv.end
        if (start <= end) {
          intersected.push({ start, end })
        }
      }
      rawIntervals = intersected
      if (rawIntervals.length === 0) {
        isEmptyWindow = true
      }
    }
  }

  const academicYearIds = ayRecords.map((a) => a.id)
  const academicYearLabels = ayRecords.map((a) => a.label)
  const dateFrom = !isEmptyWindow && rawIntervals.length === 1 ? rawIntervals[0].start : null
  const dateTo = !isEmptyWindow && rawIntervals.length === 1 ? rawIntervals[0].end : null
  const verificationMode = input.verificationMode ?? 'VERIFIED_ONLY'

  return {
    institutionId: principal.institutionId,
    departmentIds,
    academicYearId: academicYearIds.length === 1 ? academicYearIds[0] : null,
    academicYearIds,
    academicYearLabel: academicYearLabels.length === 1 ? academicYearLabels[0] : null,
    academicYearLabels,
    dateFrom,
    dateTo,
    dateIntervals: rawIntervals,
    isEmptyWindow,
    verificationMode,
    effectiveFilters: {
      departmentIds,
      academicYearIds,
      academicYearLabels,
      dateIntervals: rawIntervals.map((iv) => ({
        start: iv.start.toISOString(),
        end: iv.end.toISOString(),
      })),
      verificationMode,
    },
  }
}

/**
 * Parses a free-text placement CTC string strictly into INR LPA.
 * Never mixes incompatible currencies or units (USD, EUR, monthly stipend, unlabelled huge numbers).
 */
export function parseSafeLpaAmount(raw: string | null | undefined): number | null {
  if (!raw) return null
  const text = raw.trim().toUpperCase().replace(/,/g, '')
  if (!text) return null
  if (/(USD|\$|EUR|€|GBP|£|\/MONTH|PER MONTH|PM\b)/.test(text)) return null

  const lpaMatch = text.match(/^(?:INR|RS\.?|₹)?\s*(\d+(?:\.\d+)?)\s*(?:LPA|LAKHS?|LAKH|L\b)?$/)
  if (!lpaMatch) return null
  const value = Number.parseFloat(lpaMatch[1])
  if (!Number.isFinite(value) || value <= 0 || value > 500) return null
  return value
}

export function computeNumericStats(values: number[]): {
  count: number
  min: number
  max: number
  mean: number
  median: number
} | null {
  if (values.length === 0) return null
  const sorted = values.slice().sort((a, b) => a - b)
  const sum = sorted.reduce((acc, v) => acc + v, 0)
  const mid = Math.floor(sorted.length / 2)
  const median =
    sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
  return {
    count: sorted.length,
    min: Number(sorted[0].toFixed(2)),
    max: Number(sorted[sorted.length - 1].toFixed(2)),
    mean: Number((sum / sorted.length).toFixed(2)),
    median: Number(median.toFixed(2)),
  }
}
