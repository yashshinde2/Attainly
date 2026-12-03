export const INSTITUTION_TIMEZONE = 'Asia/Kolkata'

/**
 * Formats an actual instant (timestamp such as `createdAt`, `submittedAt`, `lastExportedAt`)
 * in the institution's local timezone (`Asia/Kolkata`, IST).
 */
export function formatInstitutionTimestamp(
  value: Date | string | number,
  options?: { includeTime?: boolean },
): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  if (options?.includeTime) {
    return `${date.toLocaleString('en-IN', {
      timeZone: INSTITUTION_TIMEZONE,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    })} IST`
  }
  return date.toLocaleDateString('en-IN', {
    timeZone: INSTITUTION_TIMEZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
}

/**
 * Formats a date-only calendar date (stored at UTC midnight, e.g., `awardedAt`, `issuedAt`)
 * without timezone-induced off-by-one day shifts.
 */
export function formatCalendarDate(value: Date | string | number): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString('en-GB', { timeZone: 'UTC' })
}
