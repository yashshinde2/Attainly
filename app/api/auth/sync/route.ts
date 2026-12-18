import { NextResponse, type NextRequest } from 'next/server'
import { encode, getToken } from 'next-auth/jwt'
import { prisma } from '@/lib/server/db'
import { resolveSessionCookieTarget } from '@/lib/server/session-cookie'
import { clearSessionAuthCookiesOnResponse, evaluateSessionTimeouts } from '@/lib/session-policy'
import { getActiveAuthSessionRecord } from '@/lib/server/auth-session-registry'

const portalByRole: Record<string, string> = {
  STUDENT: '/student',
  FACULTY: '/faculty',
  INSTITUTION_ADMIN: '/admin',
  DEPARTMENT_COORDINATOR: '/admin/verifications',
}

function clearAndRedirect(request: NextRequest) {
  const res = NextResponse.redirect(new URL('/login?reason=expired', request.url))
  clearSessionAuthCookiesOnResponse(res)
  res.headers.set('Cache-Control', 'private, no-store, no-cache, must-revalidate')
  return res
}

export async function GET(request: NextRequest) {
  const secret = process.env.NEXTAUTH_SECRET ?? process.env.AUTH_SECRET
  if (!secret) {
    return clearAndRedirect(request)
  }

  const token = await getToken({ req: request, secret })
  const nowMs = Date.now()
  const timeoutCheck = evaluateSessionTimeouts(token, nowMs)
  if (!token?.sub || typeof token.institutionId !== 'string' || !timeoutCheck.valid || typeof token.sessionId !== 'string') {
    return clearAndRedirect(request)
  }

  const activeSession = await getActiveAuthSessionRecord({
    sessionId: token.sessionId,
    institutionId: token.institutionId,
    userId: token.sub,
    now: new Date(nowMs),
  })
  if (!activeSession) {
    return clearAndRedirect(request)
  }

  const dbUser = await prisma.user.findUnique({
    where: {
      institutionId_id: {
        institutionId: token.institutionId,
        id: token.sub,
      },
    },
    select: {
      id: true,
      institutionId: true,
      roleId: true,
      isActive: true,
      mustChangePassword: true,
      role: {
        select: {
          key: true,
          rolePermissions: {
            select: { permission: { select: { key: true } } },
          },
        },
      },
    },
  })

  if (!dbUser || !dbUser.isActive) {
    return clearAndRedirect(request)
  }

  const freshPermissions = dbUser.role.rolePermissions.map(({ permission }) => permission.key)
  const targetUrl = dbUser.mustChangePassword
    ? '/change-password'
    : (portalByRole[dbUser.role.key] ?? '/')

  const response = NextResponse.redirect(new URL(targetUrl, request.url))
  response.headers.set('Cache-Control', 'private, no-store, no-cache, must-revalidate')

  const target = resolveSessionCookieTarget({
    hasSecureCookie: request.cookies.has('__Secure-next-auth.session-token'),
    hasPlainCookie: request.cookies.has('next-auth.session-token'),
    nextAuthUrl: process.env.NEXTAUTH_URL ?? process.env.AUTH_URL ?? null,
    requestUrl: request.url,
  })

  const remainingSeconds = Math.max(1, Math.floor((activeSession.expiresAt - nowMs) / 1000))
  const updatedJwt = await encode({
    token: {
      sub: dbUser.id,
      sessionId: activeSession.sessionId,
      institutionId: dbUser.institutionId,
      roleId: dbUser.roleId,
      roleKey: dbUser.role.key,
      permissions: freshPermissions,
      mustChangePassword: dbUser.mustChangePassword,
      issuedAt: activeSession.issuedAt,
      lastActivityAt: activeSession.lastActivityAt,
      sessionExpired: false,
    },
    secret,
    maxAge: remainingSeconds,
  })

  response.cookies.set(target.cookieName, updatedJwt, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: target.secure,
    maxAge: remainingSeconds,
  })
  if (request.cookies.has(target.staleCookieName)) {
    response.cookies.set(target.staleCookieName, '', { path: '/', maxAge: 0 })
  }

  return response
}
