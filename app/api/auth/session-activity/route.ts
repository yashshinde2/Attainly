import { NextRequest, NextResponse } from 'next/server'
import { encode, getToken } from 'next-auth/jwt'
import {
  SESSION_ABSOLUTE_LIMIT_MS,
  SESSION_INACTIVITY_LIMIT_MS,
  clearSessionAuthCookiesOnResponse,
  evaluateSessionTimeouts,
} from '@/lib/session-policy'
import { getActiveAuthSessionRecord, touchAuthSessionRecord } from '@/lib/server/auth-session-registry'
import { resolveSessionCookieTarget } from '@/lib/server/session-cookie'

const NO_STORE_HEADERS = {
  'Cache-Control': 'private, no-store, no-cache, must-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
}

export async function POST(req: NextRequest) {
  const secret = process.env.NEXTAUTH_SECRET ?? process.env.AUTH_SECRET
  if (!secret) {
    return NextResponse.json({ ok: false, reason: 'MISCONFIGURED' }, { status: 500, headers: NO_STORE_HEADERS })
  }

  const token = await getToken({ req, secret })
  const now = Date.now()
  const timeoutCheck = evaluateSessionTimeouts(token, now)

  if (
    !token?.sub ||
    typeof token.institutionId !== 'string' ||
    typeof token.sessionId !== 'string' ||
    !timeoutCheck.valid
  ) {
    const res = NextResponse.json(
      { ok: false, reason: timeoutCheck.valid ? 'UNAUTHENTICATED' : timeoutCheck.reason },
      { status: 401, headers: NO_STORE_HEADERS },
    )
    clearSessionAuthCookiesOnResponse(res)
    return res
  }

  const touched = await touchAuthSessionRecord({
    sessionId: token.sessionId,
    institutionId: token.institutionId,
    userId: token.sub,
    now: new Date(now),
  })

  if (!touched) {
    const res = NextResponse.json(
      { ok: false, reason: 'SESSION_EXPIRED_OR_REVOKED' },
      { status: 401, headers: NO_STORE_HEADERS },
    )
    clearSessionAuthCookiesOnResponse(res)
    return res
  }

  const maxAgeSeconds = Math.max(1, Math.floor((touched.expiresAt - now) / 1000))
  const updatedToken = {
    ...token,
    sessionId: touched.sessionId,
    issuedAt: touched.issuedAt,
    lastActivityAt: touched.lastActivityAt,
    sessionExpired: false,
  }

  const encoded = await encode({
    token: updatedToken,
    secret,
    maxAge: maxAgeSeconds,
  })

  const target = resolveSessionCookieTarget({
    hasSecureCookie: req.cookies.has('__Secure-next-auth.session-token'),
    hasPlainCookie: req.cookies.has('next-auth.session-token'),
    nextAuthUrl: process.env.NEXTAUTH_URL ?? process.env.AUTH_URL ?? null,
    requestUrl: req.url,
  })

  const res = NextResponse.json(
    {
      ok: true,
      sessionId: touched.sessionId,
      issuedAt: touched.issuedAt,
      lastActivityAt: touched.lastActivityAt,
      expiresAt: touched.expiresAt,
      serverNow: now,
    },
    { status: 200, headers: NO_STORE_HEADERS },
  )

  res.cookies.set(target.cookieName, encoded, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: target.secure,
    maxAge: maxAgeSeconds,
  })

  return res
}

export async function GET(req: NextRequest) {
  const secret = process.env.NEXTAUTH_SECRET ?? process.env.AUTH_SECRET
  if (!secret) {
    return NextResponse.json({ authenticated: false }, { status: 500, headers: NO_STORE_HEADERS })
  }
  const token = await getToken({ req, secret })
  const now = Date.now()
  const timeoutCheck = evaluateSessionTimeouts(token, now)

  if (
    !token?.sub ||
    typeof token.institutionId !== 'string' ||
    typeof token.sessionId !== 'string' ||
    !timeoutCheck.valid
  ) {
    const res = NextResponse.json(
      { authenticated: false, reason: timeoutCheck.valid ? 'UNAUTHENTICATED' : timeoutCheck.reason },
      { status: 401, headers: NO_STORE_HEADERS },
    )
    clearSessionAuthCookiesOnResponse(res)
    return res
  }

  const active = await getActiveAuthSessionRecord({
    sessionId: token.sessionId,
    institutionId: token.institutionId,
    userId: token.sub,
    now: new Date(now),
  })

  if (!active) {
    const res = NextResponse.json(
      { authenticated: false, reason: 'SESSION_EXPIRED_OR_REVOKED' },
      { status: 401, headers: NO_STORE_HEADERS },
    )
    clearSessionAuthCookiesOnResponse(res)
    return res
  }

  return NextResponse.json(
    {
      authenticated: true,
      sessionId: active.sessionId,
      issuedAt: active.issuedAt,
      lastActivityAt: active.lastActivityAt,
      expiresAt: active.expiresAt,
      serverNow: now,
      inactivityLimitMs: SESSION_INACTIVITY_LIMIT_MS,
      absoluteLimitMs: SESSION_ABSOLUTE_LIMIT_MS,
    },
    { status: 200, headers: NO_STORE_HEADERS },
  )
}
