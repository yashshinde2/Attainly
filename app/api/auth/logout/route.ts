import { NextRequest, NextResponse } from 'next/server'
import { getToken } from 'next-auth/jwt'
import { clearSessionAuthCookiesOnResponse } from '@/lib/session-policy'
import { revokeAuthSessionRecord } from '@/lib/server/auth-session-registry'

const NO_STORE_HEADERS = {
  'Cache-Control': 'private, no-store, no-cache, must-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
}

export async function POST(req: NextRequest) {
  const secret = process.env.NEXTAUTH_SECRET ?? process.env.AUTH_SECRET
  if (secret) {
    const token = await getToken({ req, secret }).catch(() => null)
    if (
      token?.sub &&
      typeof token.institutionId === 'string' &&
      typeof token.sessionId === 'string' &&
      token.sessionId.length > 0
    ) {
      await revokeAuthSessionRecord({
        sessionId: token.sessionId,
        institutionId: token.institutionId,
        userId: token.sub,
      }).catch(() => {})
    }
  }

  const res = NextResponse.json({ ok: true }, { status: 200, headers: NO_STORE_HEADERS })
  clearSessionAuthCookiesOnResponse(res)
  return res
}
