import { REPORT_REGISTRY, type ReportEntityType } from '@/lib/reporting-registry'

export interface ReportDeepLinkInput {
  type: ReportEntityType
  departmentId?: string | null
  academicYear?: string | null
  verificationMode?: 'VERIFIED_ONLY' | 'ALL_STATUSES'
}

/**
 * Shared typed deep-link builder from dashboards/charts into Report Studio.
 * Preserves only filters explicitly supported by the target report preset so
 * navigation never silently widens or injects unsupported query parameters.
 */
export function buildReportStudioHref(input: ReportDeepLinkInput): string {
  const def = REPORT_REGISTRY[input.type]
  const params = new URLSearchParams()
  params.set('type', input.type)

  if (input.departmentId && def.allowedFilters.includes('departmentId')) {
    params.set('departmentId', input.departmentId)
  }
  if (input.academicYear && def.allowedFilters.includes('academicYearId')) {
    params.set('academicYear', input.academicYear)
  }
  if (
    input.verificationMode === 'ALL_STATUSES' &&
    def.allowedFilters.includes('verificationStatus')
  ) {
    params.set('verificationStatus', 'ALL')
  }
  if (
    input.verificationMode === 'ALL_STATUSES' &&
    def.allowedFilters.includes('includeUnverified')
  ) {
    params.set('includeUnverified', '1')
  }

  return `/admin/reports?${params.toString()}`
}

/**
 * Builds a scope-preserving link to the Verification Center queue.
 */
export function buildVerificationQueueHref(input: {
  departmentId?: string | null
  academicYear?: string | null
  overdueOnly?: boolean
} = {}): string {
  const params = new URLSearchParams()
  if (input.departmentId) params.set('departmentId', input.departmentId)
  if (input.academicYear) params.set('academicYear', input.academicYear)
  if (input.overdueOnly) params.set('overdueOnly', '1')
  const qs = params.toString()
  return qs ? `/admin/verifications?${qs}` : '/admin/verifications'
}

/**
 * Builds a scope-preserving link to student/faculty directories.
 */
export function buildDirectoryHref(
  portal: 'students' | 'faculty',
  departmentId?: string | null,
): string {
  const base = `/admin/${portal}`
  return departmentId ? `${base}?departmentId=${encodeURIComponent(departmentId)}` : base
}
