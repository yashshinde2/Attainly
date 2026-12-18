import { NextRequest, NextResponse } from 'next/server'
import { encode, getToken } from 'next-auth/jwt'
import {
  SESSION_ABSOLUTE_LIMIT_MS,
  clearSessionAuthCookiesOnResponse,
  evaluateSessionTimeouts,
} from '@/lib/session-policy'

const NO_STORE_HEADERS = {
  'Cache-Control': 'private, no-store, no-cache, must-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
}

export async function POST(req: NextRequest) {
  const secret = process.env.NEXTAUTH_SECRET
  if (!secret) {
    return NextResponse.json({ ok: false, reason: 'MISCONFIGURED' }, { status: 500, headers: NO_STORE_HEADERS })
  }

  const token = await getToken({ req, secret })
  const now = Date.now()
  const timeoutCheck = evaluateSessionTimeouts(token, now)

  if (!token?.sub || !timeoutCheck.valid) {
    const res = NextResponse.json(
      { ok: false, reason: timeoutCheck.valid ? 'UNAUTHENTICATED' : timeoutCheck.reason },
      { status: 401, headers: NO_STORE_HEADERS },
    )
    clearSessionAuthCookiesOnResponse(res)
    return res
  }

  const updatedToken = {
    ...token,
    lastActivityAt: now,
  }

  const maxAgeSeconds = Math.max(
    1,
    Math.floor(
      typeof token.issuedAt === 'number'
        ? Math.max(0, token.issuedAt + SESSION_ABSOLUTE_LIMIT_MS - now) / 1000
        : SESSION_ABSOLUTE_LIMIT_MS / 1000,
    ),
  )

  const encoded = await encode({
    token: updatedToken,
    secret,
    maxAge: maxAgeSeconds,
  })

  const useSecure =
    req.cookies.has('__Secure-next-auth.session-token') ||
    (process.env.NODE_ENV === 'production' && (process.env.NEXTAUTH_URL?.startsWith('https://') ?? req.nextUrl.protocol === 'https:'))
  const cookieName = useSecure ? '__Secure-next-auth.session-token' : 'next-auth.session-token'

  const res = NextResponse.json(
    {
      ok: true,
      lastActivityAt: now,
      issuedAt: typeof token.issuedAt === 'number' ? token.issuedAt : now,
    },
    { status: 200, headers: NO_STORE_HEADERS },
  )

  res.cookies.set(cookieName, encoded, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: useSecure,
    maxAge: maxAgeSeconds,
  })

  return res
}

export async function GET(req: NextRequest) {
  const secret = process.env.NEXTAUTH_SECRET
  if (!secret) {
    return NextResponse.json({ authenticated: false }, { status: 500, headers: NO_STORE_HEADERS })
  }
  const token = await getToken({ req, secret })
  const timeoutCheck = evaluateSessionTimeouts(token, Date.now())
  if (!token?.sub || !timeoutCheck.valid) {
    const res = NextResponse.json(
      { authenticated: false, reason: timeoutCheck.valid ? 'UNAUTHENTICATED' : timeoutCheck.reason },
      { status: 401, headers: NO_STORE_HEADERS },
    )
    clearSessionAuthCookiesOnResponse(res)
    return res
  }
  return NextResponse.json(
    {
      authenticated: true,
      userId: token.sub,
      issuedAt: token.issuedAt ?? null,
      lastActivityAt: token.lastActivityAt ?? null,
    },
    { status: 200, headers: NO_STORE_HEADERS },
  )
}
