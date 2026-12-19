import { NextRequest, NextResponse } from 'next/server'
import { getToken } from 'next-auth/jwt'
import { clearSessionAuthCookiesOnResponse } from '@/lib/session-policy'
import { revokeAuthSessionRecord } from '@/lib/server/auth-session-registry'
import { logOperationalEvent } from '@/lib/server/logger'

const NO_STORE_HEADERS = {
  'Cache-Control': 'private, no-store, no-cache, must-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
}

export async function POST(req: NextRequest) {
  const secret = process.env.NEXTAUTH_SECRET ?? process.env.AUTH_SECRET
  if (!secret) {
    return NextResponse.json(
      { ok: false, revoked: false, error: 'AUTH_MISCONFIGURED' },
      { status: 500, headers: NO_STORE_HEADERS },
    )
  }

  let token: Awaited<ReturnType<typeof getToken>> = null
  try {
    token = await getToken({ req, secret })
  } catch {
    // Malformed/unreadable token cannot be matched to an active registry row; clear cookies safely
    const res = NextResponse.json(
      { ok: true, revoked: true, alreadySignedOut: true },
      { status: 200, headers: NO_STORE_HEADERS },
    )
    clearSessionAuthCookiesOnResponse(res)
    return res
  }

  if (
    token?.sub &&
    typeof token.institutionId === 'string' &&
    typeof token.sessionId === 'string' &&
    token.sessionId.length > 0
  ) {
    try {
      await revokeAuthSessionRecord({
        sessionId: token.sessionId,
        institutionId: token.institutionId,
        userId: token.sub,
      })
    } catch {
      logOperationalEvent('warn', 'auth.logout.revocation_failed', {
        reason: 'session_registry_unavailable',
      })
      return NextResponse.json(
        {
          ok: false,
          revoked: false,
          error: 'REVOCATION_FAILED',
          message: 'Sign-out could not be confirmed with the server. Please retry.',
        },
        { status: 503, headers: NO_STORE_HEADERS },
      )
    }
  }

  const res = NextResponse.json(
    { ok: true, revoked: true },
    { status: 200, headers: NO_STORE_HEADERS },
  )
  clearSessionAuthCookiesOnResponse(res)
  return res
}
