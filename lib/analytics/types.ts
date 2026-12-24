export type AnalyticsMetricState = 'AVAILABLE' | 'NO_DATA' | 'UNAVAILABLE' | 'SUPPRESSED'

export type AnalyticsVerificationPolicy =
  | 'VERIFIED_ONLY'
  | 'ALL_STATUSES'
  | 'CONFIRMED_ATTENDED'
  | 'ACTIVE_PROFILE'

export type AnalyticsDomain =
  | 'PLACEMENTS'
  | 'INTERNSHIPS'
  | 'EVENTS'
  | 'STUDENT_DEVELOPMENT'
  | 'FACULTY_RESEARCH'
  | 'VERIFICATION'

export interface AnalyticsBreakdownRow {
  key: string
  label: string
  count: number | null
  distinctCount?: number | null
  state?: AnalyticsMetricState
}

export interface AnalyticsMetricResult<T = number> {
  key: string
  label: string
  state: AnalyticsMetricState
  value: T | null
  countingUnit: string
  distinctIdentity?: string
  qualifyingCount?: number
  excludedCount?: number
  verificationPolicy: AnalyticsVerificationPolicy
  dateField?: string
  explanation?: string
  additiveAcrossDepartments?: boolean
  breakdowns?: AnalyticsBreakdownRow[]
  reportPreset?: string
  drillDownHref?: string
}

export interface AnalyticsMetricDefinition {
  key: string
  domain: AnalyticsDomain
  label: string
  description: string
  countingUnit: string
  sourceRecords: string[]
  numerator: string
  denominator?: string
  distinctIdentity?: string
  dateField?: string
  verificationPolicy: AnalyticsVerificationPolicy
  supportedFilters: Array<'departmentId' | 'academicYearId' | 'verificationMode'>
  permittedRoles: Array<'INSTITUTION_ADMIN' | 'DEPARTMENT_COORDINATOR' | 'FACULTY' | 'STUDENT'>
  additiveAcrossDepartments: boolean
  privacyRule: 'STANDARD' | 'SMALL_GROUP_LT5'
  reportPreset?: string
  drillDownHref?: string
}

export interface AnalyticsDateInterval {
  start: Date
  end: Date
}

export interface AnalyticsEffectiveFilters {
  departmentIds: string[] | null
  academicYearIds: string[]
  academicYearLabels: string[]
  dateIntervals: Array<{ start: string; end: string }>
  verificationMode: 'VERIFIED_ONLY' | 'ALL_STATUSES'
}

export interface AnalyticsScopeInput {
  departmentId?: string | null
  departmentIds?: string[] | null
  academicYearId?: string | null
  academicYearIds?: string[] | null
  academicYearLabel?: string | null
  dateFrom?: string | Date | null
  dateTo?: string | Date | null
  verificationMode?: 'VERIFIED_ONLY' | 'ALL_STATUSES'
}
