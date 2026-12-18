'use server'

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { getServerSession } from 'next-auth/next'
import { compare, hash } from 'bcryptjs'
import { encode } from 'next-auth/jwt'
import { z } from 'zod'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/server/db'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { resolveSessionCookieTarget } from '@/lib/server/session-cookie'
import { getActiveAuthSessionRecord, revokeAllUserAuthSessions } from '@/lib/server/auth-session-registry'
import { sanitizeActionError } from '@/lib/server/api-error'

export type ChangePasswordState = {
  status: 'idle' | 'success' | 'error'
  message: string
}

const passwordSchema = z.object({
  newPassword: z
    .string()
    .min(8, 'Password must be at least 8 characters long.')
    .max(72, 'Password must not exceed 72 characters.')
    .refine((val) => Buffer.byteLength(val, 'utf8') <= 72, 'Password must not exceed 72 UTF-8 bytes.'),
  confirmPassword: z.string().min(8, 'Confirm password must be at least 8 characters long.'),
}).refine((data) => data.newPassword === data.confirmPassword, {
  message: 'Passwords do not match.',
  path: ['confirmPassword'],
})

const portalByRole: Record<string, string> = {
  STUDENT: '/student',
  FACULTY: '/faculty',
  INSTITUTION_ADMIN: '/admin',
  DEPARTMENT_COORDINATOR: '/admin/verifications',
}

export async function changePasswordAction(
  _prevState: ChangePasswordState,
  formData: FormData,
): Promise<ChangePasswordState> {
  let targetPortal = '/'

  try {
    const principal = await getCurrentPrincipal({ allowMustChangePassword: true })
    const session = await getServerSession(authOptions)
    const roleKey = session?.user?.roleKey ?? ''

    const newPassword = formData.get('newPassword')
    const confirmPassword = formData.get('confirmPassword')
    const currentPassword = formData.get('currentPassword')

    const parsed = passwordSchema.safeParse({ newPassword, confirmPassword })
    if (!parsed.success) {
      const errorMsg = parsed.error.issues[0]?.message ?? 'Invalid password.'
      return { status: 'error', message: errorMsg }
    }

    const dbUser = await prisma.user.findUnique({
      where: {
        institutionId_id: {
          institutionId: principal.institutionId,
          id: principal.userId,
        },
      },
      select: {
        isActive: true,
        mustChangePassword: true,
        passwordHash: true,
      },
    })

    if (!dbUser || !dbUser.isActive) {
      return { status: 'error', message: 'Your account is disabled or unavailable.' }
    }

    if (!dbUser.mustChangePassword) {
      if (
        typeof currentPassword !== 'string' ||
        !currentPassword ||
        Buffer.byteLength(currentPassword, 'utf8') > 72 ||
        !dbUser.passwordHash ||
        !(await compare(currentPassword, dbUser.passwordHash))
      ) {
        return { status: 'error', message: 'Current password is required and must be valid.' }
      }
    }

    if (dbUser.passwordHash && (await compare(parsed.data.newPassword, dbUser.passwordHash))) {
      return { status: 'error', message: 'New password must be different from your current password.' }
    }

    const passwordHash = await hash(parsed.data.newPassword, 12)

    const updatedUser = await prisma.user.update({
      where: {
        institutionId_id: {
          institutionId: principal.institutionId,
          id: principal.userId,
        },
      },
      data: {
        passwordHash,
        mustChangePassword: false,
      },
      select: {
        id: true,
        institutionId: true,
        roleId: true,
        role: {
          select: {
            key: true,
            rolePermissions: { select: { permission: { select: { key: true } } } },
          },
        },
      },
    })

    const currentSession = await getServerSession(authOptions)
    const activeSessionId = currentSession?.sessionId
    await revokeAllUserAuthSessions({
      institutionId: principal.institutionId,
      userId: principal.userId,
      exceptSessionId: activeSessionId,
    })

    const freshRoleKey = updatedUser.role.key || roleKey
    const freshPermissions = updatedUser.role.rolePermissions.map(({ permission }) => permission.key)

    // Re-issue JWT cookie with mustChangePassword = false and fresh role/permissions while preserving sessionId & timing
    const secret = process.env.NEXTAUTH_SECRET ?? process.env.AUTH_SECRET
    if (secret && activeSessionId) {
      const nowMs = Date.now()
      const activeRecord = await getActiveAuthSessionRecord({
        sessionId: activeSessionId,
        institutionId: updatedUser.institutionId,
        userId: updatedUser.id,
        now: new Date(nowMs),
      })
      if (activeRecord) {
        const cookieStore = await cookies()
        const target = resolveSessionCookieTarget({
          hasSecureCookie: cookieStore.has('__Secure-next-auth.session-token'),
          hasPlainCookie: cookieStore.has('next-auth.session-token'),
          nextAuthUrl: process.env.NEXTAUTH_URL ?? process.env.AUTH_URL ?? null,
        })

        const remainingSeconds = Math.max(1, Math.floor((activeRecord.expiresAt - nowMs) / 1000))
        const updatedJwt = await encode({
          token: {
            sub: updatedUser.id,
            sessionId: activeRecord.sessionId,
            institutionId: updatedUser.institutionId,
            roleId: updatedUser.roleId,
            roleKey: freshRoleKey,
            permissions: freshPermissions,
            mustChangePassword: false,
            issuedAt: activeRecord.issuedAt,
            lastActivityAt: nowMs,
            sessionExpired: false,
          },
          secret,
          maxAge: remainingSeconds,
        })

        cookieStore.set(target.cookieName, updatedJwt, {
          httpOnly: true,
          sameSite: 'lax',
          path: '/',
          secure: target.secure,
          maxAge: remainingSeconds,
        })
        if (cookieStore.has(target.staleCookieName)) {
          cookieStore.set(target.staleCookieName, '', { path: '/', maxAge: 0 })
        }
      }
    }

    targetPortal = portalByRole[freshRoleKey] ?? '/'
  } catch (error: any) {
    if (error && typeof error === 'object' && 'digest' in error && typeof error.digest === 'string' && error.digest.startsWith('NEXT_REDIRECT')) {
      throw error
    }
    const message = sanitizeActionError(error, 'Could not change password.')
    return { status: 'error', message }
  }

  redirect(targetPortal)
}
