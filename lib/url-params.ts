/**
 * Safely normalizes URL query parameters, handling repeated array params,
 * non-integers, NaN, and Infinity without throwing.
 */
export function parseStringParam(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

export function parseBoundedPage(value: string | string[] | undefined, maxPage = 10000): number {
  const raw = parseStringParam(value)
  if (!raw || !/^\d+$/.test(raw)) return 1
  const n = Number.parseInt(raw, 10)
  if (!Number.isSafeInteger(n) || n < 1) return 1
  return Math.min(n, maxPage)
}

export function parseBoundedIntParam(
  value: string | string[] | undefined,
  min: number,
  max: number,
): number | undefined {
  const raw = parseStringParam(value)
  if (!raw || !/^-?\d+$/.test(raw)) return undefined
  const n = Number.parseInt(raw, 10)
  if (!Number.isSafeInteger(n) || n < min || n > max) return undefined
  return n
}
