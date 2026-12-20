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

  // Part D optimization: collapse Prisma's 7 sequential nested-select queries into 1 single SQL query
  const rows = await prisma.$queryRaw<
    Array<{
      id: string
      institutionId: string
      roleId: string
      firstName: string
      lastName: string
      email: string
      isActive: boolean
      mustChangePassword: boolean
      roleKey: string
      roleName: string
      permissionKeys: string[] | null
      institutionName: string | null
      academicYearLabel: string | null
      sessionDbId: string | null
      sessionRevokedAt: Date | null
      sessionExpiresAt: Date | null
      sessionLastActivityAt: Date | null
    }>
  >`
    SELECT
      u."id",
      u."institution_id" AS "institutionId",
      u."roleId",
      u."firstName",
      u."lastName",
      u."email",
      u."isActive",
      u."mustChangePassword",
      r."key" AS "roleKey",
      r."name" AS "roleName",
      ARRAY_REMOVE(ARRAY_AGG(DISTINCT p."key"), NULL) AS "permissionKeys",
      i."name" AS "institutionName",
      ay."label" AS "academicYearLabel",
      s."id" AS "sessionDbId",
      s."revokedAt" AS "sessionRevokedAt",
      s."expiresAt" AS "sessionExpiresAt",
      s."lastActivityAt" AS "sessionLastActivityAt"
    FROM "User" u
    INNER JOIN "Role" r
      ON r."institution_id" = u."institution_id" AND r."id" = u."roleId"
    LEFT JOIN "RolePermission" rp
      ON rp."institution_id" = r."institution_id" AND rp."roleId" = r."id"
    LEFT JOIN "Permission" p
      ON p."institution_id" = rp."institution_id" AND p."id" = rp."permissionId"
    LEFT JOIN "Institution" i
      ON i."id" = u."institution_id"
    LEFT JOIN LATERAL (
      SELECT "label" FROM "AcademicYear"
      WHERE "institution_id" = u."institution_id" AND "isCurrent" = true
      LIMIT 1
    ) ay ON true
    LEFT JOIN "AuthSession" s
      ON s."id" = ${sessionId}
      AND s."institution_id" = u."institution_id"
      AND s."userId" = u."id"
    WHERE u."institution_id" = ${user.institutionId}
      AND u."id" = ${user.id}
    GROUP BY
      u."id", u."institution_id", u."roleId", u."firstName", u."lastName", u."email",
      u."isActive", u."mustChangePassword", r."key", r."name", i."name", ay."label",
      s."id", s."revokedAt", s."expiresAt", s."lastActivityAt"
    LIMIT 1
  `

  const row = rows[0]
  if (!row) return null
  return {
    id: row.id,
    institutionId: row.institutionId,
    roleId: row.roleId,
    firstName: row.firstName,
    lastName: row.lastName,
    email: row.email,
    isActive: row.isActive,
    mustChangePassword: row.mustChangePassword,
    authSessions: row.sessionDbId
      ? [
          {
            id: row.sessionDbId,
            revokedAt: row.sessionRevokedAt,
            expiresAt: row.sessionExpiresAt ?? new Date(0),
            lastActivityAt: row.sessionLastActivityAt ?? new Date(0),
          },
        ]
      : [],
    role: {
      key: row.roleKey,
      name: row.roleName,
      rolePermissions: (row.permissionKeys ?? []).map((key) => ({ permission: { key } })),
    },
    institution: {
      name: row.institutionName ?? 'Attainly Institution',
      academicYears: row.academicYearLabel ? [{ label: row.academicYearLabel }] : [],
    },
  }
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
