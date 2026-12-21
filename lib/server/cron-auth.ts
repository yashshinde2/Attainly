import 'server-only'
import { timingSafeEqual } from 'node:crypto'

/**
 * Verifies an Authorization: Bearer <CRON_SECRET> header in constant time.
 * Always returns false if CRON_SECRET is unset or blank.
 */
export function isAuthorizedCronRequest(request: { headers: { get(name: string): string | null } }): boolean {
  const cronSecret = process.env.CRON_SECRET?.trim()
  if (!cronSecret) return false
  const header = request.headers.get('authorization')
  if (!header) return false
  const expected = Buffer.from(`Bearer ${cronSecret}`, 'utf8')
  const actual = Buffer.from(header, 'utf8')
  if (expected.length !== actual.length) return false
  return timingSafeEqual(expected, actual)
}
