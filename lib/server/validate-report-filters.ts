import 'server-only'
import { z } from 'zod'
import { REPORT_REGISTRY, type ReportEntityType } from '@/lib/reporting-registry'
import type { ReportFilterValues } from '@/lib/report-types'
import { ClientError } from './api-error'

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function isValidIsoDate(val: string): boolean {
  if (!ISO_DATE_RE.test(val)) return false
  const [y, m, d] = val.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

const strictThresholdSchema = z
  .number({ message: 'Completeness threshold must be a whole number between 1 and 100.' })
  .int('Completeness threshold must be a whole number between 1 and 100.')
  .min(1, 'Completeness threshold must be between 1 and 100.')
  .max(100, 'Completeness threshold must be between 1 and 100.')

const strictSemesterSchema = z
  .number({ message: 'Semester must be a whole number.' })
  .int('Semester must be a whole number.')
  .min(1, 'Semester must be between 1 and 12.')
  .max(12, 'Semester must be between 1 and 12.')

const strictBatchYearSchema = z
  .number({ message: 'Batch year must be a whole number.' })
  .int('Batch year must be a whole number.')
  .min(1900, 'Batch year must be between 1900 and 2100.')
  .max(2100, 'Batch year must be between 1900 and 2100.')

function parseStrictFiniteNumber(raw: unknown, label: string): number {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) throw new ClientError(`${label} must be a valid number.`, 400)
    return raw
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return Number.NaN
    if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
      throw new ClientError(`${label} must be a valid number.`, 400)
    }
    return Number(trimmed)
  }
  throw new ClientError(`${label} must be a valid number.`, 400)
}

function parseStrictBoolean(raw: unknown, label: string): boolean {
  if (typeof raw === 'boolean') return raw
  throw new ClientError(`${label} must be a boolean (true or false).`, 400)
}

/**
 * Shared strict validator for report filters across UI actions, exports, saved reports, and snapshots.
 * Never silently widens an invalid or unsupported filter.
 */
export function validateReportFilters(
  entityType: ReportEntityType,
  raw: ReportFilterValues | undefined | null,
): ReportFilterValues {
  const entry = REPORT_REGISTRY[entityType]
  if (!entry) {
    throw new ClientError('Unknown report preset.', 400)
  }
  if (!raw || typeof raw !== 'object') return {}

  const allowed = new Set<string>(entry.allowedFilters)
  const clean: ReportFilterValues = {}

  const checkAllowed = (filterKey: string, label: string) => {
    if (!allowed.has(filterKey)) {
      throw new ClientError(`Filter "${label}" is not supported for ${entry.label}.`, 400)
    }
  }

  const hasText = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0

  if (raw.departmentId !== undefined && raw.departmentId !== null && raw.departmentId !== '') {
    checkAllowed('departmentId', 'Department')
    clean.departmentId = String(raw.departmentId).trim()
  }
  if (Array.isArray(raw.departmentIds) && raw.departmentIds.length > 0) {
    checkAllowed('departmentId', 'Departments')
    clean.departmentIds = [...new Set(raw.departmentIds.map((v) => String(v).trim()).filter(Boolean))]
    if (clean.departmentIds.length > 50) throw new ClientError('Too many department filters selected.', 400)
  }
  if (hasText(raw.courseId)) {
    checkAllowed('courseId', 'Course')
    clean.courseId = raw.courseId.trim()
  }
  if (hasText(raw.academicYearId)) {
    checkAllowed('academicYearId', 'Academic Year')
    clean.academicYearId = raw.academicYearId.trim()
  }
  if (Array.isArray(raw.academicYearIds) && raw.academicYearIds.length > 0) {
    checkAllowed('academicYearId', 'Academic Years')
    clean.academicYearIds = [...new Set(raw.academicYearIds.map((v) => String(v).trim()).filter(Boolean))]
    if (clean.academicYearIds.length > 20) throw new ClientError('Too many academic year filters selected.', 400)
  }
  if (hasText(raw.categoryCode)) {
    checkAllowed('categoryCode', 'Category')
    clean.categoryCode = raw.categoryCode.trim()
  }
  if (hasText(raw.eventType)) {
    checkAllowed('eventType', 'Event Type')
    clean.eventType = raw.eventType.trim()
  }
  if (hasText(raw.participationLevel)) {
    checkAllowed('participationLevel', 'Participation Level')
    clean.participationLevel = raw.participationLevel.trim()
  }
  if (hasText(raw.result)) {
    checkAllowed('result', 'Result')
    clean.result = raw.result.trim()
  }

  if (raw.threshold !== undefined && raw.threshold !== null && String(raw.threshold).trim() !== '') {
    checkAllowed('threshold', 'Completeness Threshold')
    const num = parseStrictFiniteNumber(raw.threshold, 'Completeness threshold')
    const parsed = strictThresholdSchema.safeParse(num)
    if (!parsed.success) {
      throw new ClientError(parsed.error.issues[0]?.message ?? 'Invalid completeness threshold.', 400)
    }
    clean.threshold = parsed.data
  }

  if (raw.semester !== undefined && raw.semester !== null && String(raw.semester).trim() !== '') {
    checkAllowed('semester', 'Semester')
    const num = parseStrictFiniteNumber(raw.semester, 'Semester')
    const parsed = strictSemesterSchema.safeParse(num)
    if (!parsed.success) {
      throw new ClientError(parsed.error.issues[0]?.message ?? 'Invalid semester.', 400)
    }
    clean.semester = parsed.data
  }

  if (raw.batchYear !== undefined && raw.batchYear !== null && String(raw.batchYear).trim() !== '') {
    checkAllowed('batchYear', 'Batch Year')
    const num = parseStrictFiniteNumber(raw.batchYear, 'Batch year')
    const parsed = strictBatchYearSchema.safeParse(num)
    if (!parsed.success) {
      throw new ClientError(parsed.error.issues[0]?.message ?? 'Invalid batch year.', 400)
    }
    clean.batchYear = parsed.data
  }

  if (hasText(raw.dateFrom)) {
    checkAllowed('dateRange', 'Start Date')
    const df = raw.dateFrom.trim()
    if (!isValidIsoDate(df)) throw new ClientError('Start date must be a valid YYYY-MM-DD date.', 400)
    clean.dateFrom = df
  }
  if (hasText(raw.dateTo)) {
    checkAllowed('dateRange', 'End Date')
    const dt = raw.dateTo.trim()
    if (!isValidIsoDate(dt)) throw new ClientError('End date must be a valid YYYY-MM-DD date.', 400)
    clean.dateTo = dt
  }
  if (clean.dateFrom && clean.dateTo && clean.dateFrom > clean.dateTo) {
    throw new ClientError('Start date cannot be after end date.', 400)
  }

  if (raw.verificationStatus !== undefined) {
    if (!['VERIFIED', 'PENDING', 'REJECTED', 'ALL'].includes(raw.verificationStatus)) {
      throw new ClientError('Invalid verification status filter.', 400)
    }
    clean.verificationStatus = raw.verificationStatus
  }
  if (raw.includeUnverified !== undefined && raw.includeUnverified !== null) {
    clean.includeUnverified = parseStrictBoolean(raw.includeUnverified, 'includeUnverified')
  }
  if (raw.includeMissingActivityDates !== undefined && raw.includeMissingActivityDates !== null) {
    clean.includeMissingActivityDates = parseStrictBoolean(raw.includeMissingActivityDates, 'includeMissingActivityDates')
  }
  if (hasText(raw.groupBy)) {
    clean.groupBy = raw.groupBy.trim()
  }
  if (hasText(raw.drillDownValue)) {
    clean.drillDownValue = raw.drillDownValue.trim()
  }
  if (hasText(raw.sortBy)) {
    clean.sortBy = raw.sortBy.trim()
  }
  if (raw.sortDir === 'asc' || raw.sortDir === 'desc') {
    clean.sortDir = raw.sortDir
  }
  if (raw.page !== undefined) {
    const p = parseStrictFiniteNumber(raw.page, 'Page')
    if (!Number.isInteger(p) || p < 1 || p > 100_000) {
      throw new ClientError('Page must be a positive whole number.', 400)
    }
    clean.page = p
  }
  if (raw.pageSize !== undefined) {
    const ps = parseStrictFiniteNumber(raw.pageSize, 'Page size')
    if (!Number.isInteger(ps) || ps < 1 || ps > 500) {
      throw new ClientError('Page size must be between 1 and 500.', 400)
    }
    clean.pageSize = ps
  }
  if (raw.exportAll !== undefined && raw.exportAll !== null) {
    clean.exportAll = parseStrictBoolean(raw.exportAll, 'exportAll')
  }
  if (Array.isArray(raw.selectedColumns) && raw.selectedColumns.length > 0) {
    clean.selectedColumns = raw.selectedColumns.map((c) => String(c).trim()).filter(Boolean)
  }

  return clean
}
