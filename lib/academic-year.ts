/**
 * Shared academic year normalization and validation helpers.
 * Canonical format: YYYY-YY (e.g. 2025-26), where the two-digit end year
 * equals (startYear + 1) % 100.
 */

export function normalizeAcademicYear(raw: string): string {
  const trimmed = raw.trim().replace(/\s+/g, '')
  const longMatch = trimmed.match(/^(\d{4})-(\d{4})$/)
  if (longMatch) {
    const start = Number(longMatch[1])
    const end = Number(longMatch[2])
    if (end === start + 1) {
      return `${longMatch[1]}-${longMatch[2].slice(-2)}`
    }
  }
  return trimmed
}

export function isCanonicalAcademicYear(value: string): boolean {
  const m = value.match(/^(\d{4})-(\d{2})$/)
  if (!m) return false
  const start = Number(m[1])
  const endTwoDigit = Number(m[2])
  if (start < 1900 || start > 2100) return false
  return endTwoDigit === (start + 1) % 100
}

export function parseCanonicalAcademicYear(raw: string): string {
  const normalized = normalizeAcademicYear(raw)
  if (!isCanonicalAcademicYear(normalized)) {
    throw new Error(`Invalid Academic Year "${raw}". Expected canonical YYYY-YY format (e.g. 2025-26).`)
  }
  return normalized
}

export const ACADEMIC_YEAR_FORMAT_MESSAGE =
  'Academic year must be in YYYY-YY format (e.g. 2025-26).'
