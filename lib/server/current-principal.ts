import 'server-only'
import { cache } from 'react'
import { getServerSession } from 'next-auth/next'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/server/db'
import { AuthenticationRequiredError, PasswordChangeRequiredError } from './action-guard'
import type { AuthenticatedPrincipal } from './authorization'
import { SESSION_INACTIVITY_LIMIT_MS } from '@/lib/session-policy'

export interface DbUserAuthRecord {
  id: string
  institutionId: string
  roleId: string
  isActive: boolean
  mustChangePassword: boolean
  authSessions?: Array<{
    id: string
    revokedAt: Date | null
    expiresAt: Date
    lastActivityAt: Date
  }>
  role: {
    key: string
    rolePermissions: Array<{ permission: { key: string } }>
  }
}

/**
 * Pure validation helper for resolving an active principal from a DB user record.
 * Exported for unit testing.
 */
export function resolveActivePrincipalFromRecord(
  dbUser: DbUserAuthRecord | null,
  options?: { allowMustChangePassword?: boolean },
): AuthenticatedPrincipal {
  if (!dbUser || !dbUser.isActive) {
    throw new AuthenticationRequiredError('Your account is disabled or no longer exists.')
  }
  if (dbUser.authSessions !== undefined) {
    const activeSession = dbUser.authSessions[0]
    const nowMs = Date.now()
    if (
      !activeSession ||
      activeSession.revokedAt !== null ||
      activeSession.expiresAt.getTime() <= nowMs ||
      nowMs - activeSession.lastActivityAt.getTime() >= SESSION_INACTIVITY_LIMIT_MS
    ) {
      throw new AuthenticationRequiredError('Your session has expired or been signed out.')
    }
  }
  if (dbUser.mustChangePassword && !options?.allowMustChangePassword) {
    throw new PasswordChangeRequiredError()
  }

  return {
    userId: dbUser.id,
    institutionId: dbUser.institutionId,
    roleId: dbUser.roleId,
    permissions: dbUser.role.rolePermissions.map(({ permission }) => permission.key),
  }
}

const getCachedSession = cache(async () => getServerSession(authOptions))

const getCachedDbUserContext = cache(async () => {
  const session = await getCachedSession()
  const user = session?.user
  const sessionId = session?.sessionId
  if (!user?.id || !user.institutionId || !sessionId) throw new AuthenticationRequiredError()

  return prisma.user.findUnique({
    where: {
      institutionId_id: {
        institutionId: user.institutionId,
        id: user.id,
      },
    },
    select: {
      id: true,
      institutionId: true,
      roleId: true,
      firstName: true,
      lastName: true,
      email: true,
      isActive: true,
      mustChangePassword: true,
      authSessions: {
        where: { id: sessionId },
        select: { id: true, revokedAt: true, expiresAt: true, lastActivityAt: true },
        take: 1,
      },
      role: {
        select: {
          key: true,
          name: true,
          rolePermissions: {
            select: {
              permission: { select: { key: true } },
            },
          },
        },
      },
      institution: {
        select: {
          name: true,
          academicYears: {
            where: { isCurrent: true },
            select: { label: true },
            take: 1,
          },
        },
      },
    },
  })
})

const getCachedPrincipalInner = cache(async (allowMustChangePassword: boolean): Promise<AuthenticatedPrincipal> => {
  const dbUser = await getCachedDbUserContext()
  return resolveActivePrincipalFromRecord(dbUser, { allowMustChangePassword })
})

export async function getCurrentPrincipal(options?: {
  allowMustChangePassword?: boolean
}): Promise<AuthenticatedPrincipal> {
  return getCachedPrincipalInner(Boolean(options?.allowMustChangePassword))
}

export async function getCurrentPrincipalWithShellContext() {
  const dbUser = await getCachedDbUserContext()
  const principal = resolveActivePrincipalFromRecord(dbUser, { allowMustChangePassword: false })
  return {
    principal,
    userName: dbUser ? `${dbUser.firstName} ${dbUser.lastName}`.trim() : 'Member',
    userEmail: dbUser?.email ?? '',
    roleLabel: dbUser?.role.name ?? '',
    institutionName: dbUser?.institution?.name ?? 'Attainly Institution',
    academicYearLabel: dbUser?.institution?.academicYears?.[0]?.label ?? null,
  }
}
