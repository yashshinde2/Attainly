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
 * Formats an actual instant as `YYYY-MM-DD` in `Asia/Kolkata` (IST).
 */
export function formatInstitutionIsoDate(value: Date | string | number): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString('en-CA', {
    timeZone: INSTITUTION_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
}

/**
 * Parses a `YYYY-MM-DD` date filter boundary in `Asia/Kolkata` (+05:30)
 * for filtering timestamp columns (e.g. `Event.startsAt`).
 */
export function parseIstDateBound(value: string, endOfDay: boolean): Date | null {
  const trimmed = value.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const d = new Date(`${trimmed}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}+05:30`)
    return Number.isNaN(d.getTime()) ? null : d
  }
  const d = new Date(trimmed)
  if (Number.isNaN(d.getTime())) return null
  if (endOfDay) d.setUTCHours(23, 59, 59, 999)
  return d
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
