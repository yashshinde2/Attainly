/**
 * Builds an RFC-compliant Server-Timing header value from named duration metrics (in ms).
 * Portable across Vercel, Node/Express, and AWS containers.
 */
export function formatServerTiming(metrics: Record<string, number>): string {
  return Object.entries(metrics)
    .filter(([, dur]) => Number.isFinite(dur) && dur >= 0)
    .map(([name, dur]) => `${name};dur=${dur.toFixed(1)}`)
    .join(', ')
}

export function attachServerTiming<T extends Response>(response: T, metrics: Record<string, number>): T {
  const value = formatServerTiming(metrics)
  if (value) {
    response.headers.set('Server-Timing', value)
  }
  return response
}
