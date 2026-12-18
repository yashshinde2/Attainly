/**
 * Server- and client-shared session lifetime & inactivity constants and helpers.
 * - 15-minute server-enforced inactivity timeout
 * - 60-second client warning before inactivity logout (at 14 minutes)
 * - 60-minute absolute session lifetime
 */

export const SESSION_INACTIVITY_LIMIT_MS = 15 * 60 * 1000
export const SESSION_INACTIVITY_WARNING_MS = 60 * 1000
export const SESSION_ABSOLUTE_LIMIT_MS = 60 * 60 * 1000
export const SESSION_HEARTBEAT_MIN_INTERVAL_MS = 60 * 1000

export type SessionTimeoutReason = 'INACTIVITY_TIMEOUT' | 'ABSOLUTE_TIMEOUT'

export interface SessionTimingToken {
  issuedAt?: unknown
  lastActivityAt?: unknown
  sessionExpired?: unknown
}

export function evaluateSessionTimeouts(
  token: SessionTimingToken | null | undefined,
  nowMs: number = Date.now(),
): { valid: true } | { valid: false; reason: SessionTimeoutReason } {
  if (!token || token.sessionExpired === true) {
    return { valid: false, reason: 'INACTIVITY_TIMEOUT' }
  }

  if (typeof token.issuedAt === 'number' && Number.isFinite(token.issuedAt)) {
    if (nowMs - token.issuedAt > SESSION_ABSOLUTE_LIMIT_MS) {
      return { valid: false, reason: 'ABSOLUTE_TIMEOUT' }
    }
  }

  if (typeof token.lastActivityAt === 'number' && Number.isFinite(token.lastActivityAt)) {
    if (nowMs - token.lastActivityAt > SESSION_INACTIVITY_LIMIT_MS) {
      return { valid: false, reason: 'INACTIVITY_TIMEOUT' }
    }
  }

  return { valid: true }
}

export function clearSessionAuthCookiesOnResponse(
  response: { cookies: { set: (name: string, value: string, opts: Record<string, unknown>) => void } },
): void {
  const cookieNames = [
    'next-auth.session-token',
    '__Secure-next-auth.session-token',
    'next-auth.csrf-token',
    '__Host-next-auth.csrf-token',
  ]
  for (const name of cookieNames) {
    response.cookies.set(name, '', {
      path: '/',
      maxAge: 0,
      httpOnly: true,
      sameSite: 'lax',
      secure: name.startsWith('__'),
    })
  }
}
