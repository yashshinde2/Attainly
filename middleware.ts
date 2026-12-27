import { getToken } from 'next-auth/jwt'
import { NextResponse, type NextRequest } from 'next/server'
import { clearSessionAuthCookiesOnResponse, evaluateSessionTimeouts } from '@/lib/session-policy'
import {
  buildMaintenanceHeaders,
  isMaintenanceAllowedPath,
  isMaintenanceModeEnabled,
  MAINTENANCE_FULL_MESSAGE,
  MAINTENANCE_RETRY_AFTER_SECONDS,
  renderMaintenanceHtml,
} from '@/lib/maintenance-mode'

function withNoStoreHeaders(response: NextResponse): NextResponse {
  response.headers.set('Cache-Control', 'private, no-store, no-cache, must-revalidate')
  response.headers.set('Pragma', 'no-cache')
  response.headers.set('Expires', '0')
  return response
}

const portalByRole: Record<string, string> = {
  STUDENT: '/student',
  FACULTY: '/faculty',
  INSTITUTION_ADMIN: '/admin',
  DEPARTMENT_COORDINATOR: '/admin/verifications',
}

const allowedRolesByPortal: Record<string, string[]> = {
  '/student': ['STUDENT'],
  '/faculty': ['FACULTY'],
  '/admin': ['INSTITUTION_ADMIN', 'DEPARTMENT_COORDINATOR'],
}

const adminOnlyPaths = ['/admin/people', '/admin/settings', '/admin/departments', '/admin/courses']

export async function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname

  // Centralized maintenance mode gate (off by default unless ATTAINLY_MAINTENANCE_MODE=true)
  if (isMaintenanceModeEnabled()) {
    if (isMaintenanceAllowedPath(pathname)) {
      return NextResponse.next()
    }
    const headers = buildMaintenanceHeaders()
    const isApiOrAction =
      pathname.startsWith('/api/') ||
      pathname === '/api' ||
      request.headers.has('next-action') ||
      (request.headers.get('accept')?.includes('application/json') &&
        !request.headers.get('accept')?.includes('text/html'))

    if (isApiOrAction) {
      return NextResponse.json(
        {
          error: MAINTENANCE_FULL_MESSAGE,
          maintenance: true,
          retryAfterSeconds: MAINTENANCE_RETRY_AFTER_SECONDS,
        },
        { status: 503, headers },
      )
    }

    return new NextResponse(renderMaintenanceHtml(), {
      status: 503,
      headers: {
        ...headers,
        'Content-Type': 'text/html; charset=utf-8',
      },
    })
  }

  const isChangePasswordRoute = pathname === '/change-password' || pathname.startsWith('/change-password/')
  const portal = Object.keys(allowedRolesByPortal).find((path) => pathname === path || pathname.startsWith(`${path}/`))

  if (!portal && !isChangePasswordRoute) return NextResponse.next()

  const secret = process.env.NEXTAUTH_SECRET ?? process.env.AUTH_SECRET
  if (!secret) {
    const loginUrl = new URL('/login', request.url)
    loginUrl.searchParams.set('error', 'auth-config')
    return NextResponse.redirect(loginUrl)
  }

  const secureCookie =
    process.env.NODE_ENV === 'production' &&
    (process.env.NEXTAUTH_URL?.startsWith('https://') ?? true)
  const token = await getToken({ req: request, secret, secureCookie })
  const timeoutCheck = evaluateSessionTimeouts(token, Date.now())
  if (!token?.sub || typeof token.roleKey !== 'string' || !timeoutCheck.valid) {
    const loginUrl = new URL('/login', request.url)
    loginUrl.searchParams.set('callbackUrl', `${pathname}${request.nextUrl.search}`)
    if (token?.sub && !timeoutCheck.valid) {
      loginUrl.searchParams.set('reason', timeoutCheck.reason === 'INACTIVITY_TIMEOUT' ? 'idle' : 'expired')
    }
    const redirectRes = NextResponse.redirect(loginUrl)
    if (token && !timeoutCheck.valid) {
      clearSessionAuthCookiesOnResponse(redirectRes)
    }
    return withNoStoreHeaders(redirectRes)
  }

  // Forced password change gate
  if (token.mustChangePassword === true) {
    if (!isChangePasswordRoute) {
      return withNoStoreHeaders(NextResponse.redirect(new URL('/change-password', request.url)))
    }
    return withNoStoreHeaders(NextResponse.next())
  }

  // If user has already changed password and visits /change-password, redirect to their portal
  if (isChangePasswordRoute) {
    return withNoStoreHeaders(NextResponse.redirect(new URL(portalByRole[token.roleKey] ?? '/', request.url)))
  }

  // Role portal matching
  if (portal && !allowedRolesByPortal[portal].includes(token.roleKey)) {
    return withNoStoreHeaders(NextResponse.redirect(new URL(portalByRole[token.roleKey] ?? '/', request.url)))
  }

  // Prevent DEPARTMENT_COORDINATOR from accessing institution-wide admin-only routes
  if (
    token.roleKey === 'DEPARTMENT_COORDINATOR' &&
    adminOnlyPaths.some((p) => pathname === p || pathname.startsWith(`${p}/`))
  ) {
    return withNoStoreHeaders(NextResponse.redirect(new URL('/admin/verifications', request.url)))
  }

  return withNoStoreHeaders(NextResponse.next())
}

export const config = {
  matcher: ['/:path*'],
}
