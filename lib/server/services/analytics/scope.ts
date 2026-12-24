import 'server-only'
import { prisma } from '@/lib/server/db'
import {
  assertDepartmentAccess,
  resolveDepartmentScope,
} from '@/lib/server/services/admin-command'
import { requirePermission, type AuthenticatedPrincipal } from '@/lib/server/authorization'
import type { AnalyticsScopeInput } from '@/lib/analytics/types'

export const ANALYTICS_SMALL_GROUP_THRESHOLD = 5

export interface ResolvedAnalyticsScope {
  institutionId: string
  /** null = entire institution (admin only); string[] = explicit or coordinator-bounded department IDs. */
  departmentIds: string[] | null
  academicYearId: string | null
  academicYearLabel: string | null
  dateFrom: Date | null
  dateTo: Date | null
  verificationMode: 'VERIFIED_ONLY' | 'ALL_STATUSES'
}

function checkAnalyticsPermission(principal: AuthenticatedPrincipal) {
  if (principal.permissions.includes('report:view')) {
    requirePermission(principal, 'report:view')
    return
  }
  requirePermission(principal, 'user:manage')
}

/**
 * Shared authoritative scope resolver for all institutional analytics services.
 * Strictly enforces tenant isolation, coordinator department scope, and academic-year bounds.
 */
export async function resolveAnalyticsScope(
  principal: AuthenticatedPrincipal,
  input: AnalyticsScopeInput = {},
): Promise<ResolvedAnalyticsScope> {
  checkAnalyticsPermission(principal)
  const allowedDepts = await resolveDepartmentScope(principal)
  if (input.departmentId) {
    assertDepartmentAccess(allowedDepts, input.departmentId)
  }

  const departmentIds: string[] | null = input.departmentId
    ? [input.departmentId]
    : allowedDepts !== null
      ? allowedDepts
      : null

  let academicYearId: string | null = null
  let academicYearLabel: string | null = null
  let dateFrom: Date | null = null
  let dateTo: Date | null = null

  if (input.academicYearId) {
    const ay = await prisma.academicYear.findUnique({
      where: {
        institutionId_id: {
          institutionId: principal.institutionId,
          id: input.academicYearId,
        },
      },
      select: { id: true, label: true, startDate: true, endDate: true },
    })
    if (ay) {
      academicYearId = ay.id
      academicYearLabel = ay.label
      dateFrom = ay.startDate
      dateTo = ay.endDate
    }
  } else if (input.academicYearLabel) {
    const ay = await prisma.academicYear.findUnique({
      where: {
        institutionId_label: {
          institutionId: principal.institutionId,
          label: input.academicYearLabel,
        },
      },
      select: { id: true, label: true, startDate: true, endDate: true },
    })
    if (ay) {
      academicYearId = ay.id
      academicYearLabel = ay.label
      dateFrom = ay.startDate
      dateTo = ay.endDate
    }
  }

  return {
    institutionId: principal.institutionId,
    departmentIds,
    academicYearId,
    academicYearLabel,
    dateFrom,
    dateTo,
    verificationMode: input.verificationMode ?? 'VERIFIED_ONLY',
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
  // Explicitly reject foreign currencies or monthly stipends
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
