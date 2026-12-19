import 'server-only'
import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/server/db'
import { SESSION_ABSOLUTE_LIMIT_MS, SESSION_INACTIVITY_LIMIT_MS } from '@/lib/session-policy'

export async function createAuthSessionRecord(params: {
  institutionId: string
  userId: string
  now?: Date
}) {
  const now = params.now ?? new Date()
  const expiresAt = new Date(now.getTime() + SESSION_ABSOLUTE_LIMIT_MS)
  const id = randomUUID()
  await prisma.authSession.create({
    data: {
      id,
      institutionId: params.institutionId,
      userId: params.userId,
      issuedAt: now,
      lastActivityAt: now,
      expiresAt,
    },
  })
  return {
    sessionId: id,
    issuedAt: now.getTime(),
    lastActivityAt: now.getTime(),
    expiresAt: expiresAt.getTime(),
  }
}

export async function getActiveAuthSessionRecord(params: {
  sessionId: string
  institutionId: string
  userId: string
  now?: Date
}) {
  const now = params.now ?? new Date()
  const idleCutoff = new Date(now.getTime() - SESSION_INACTIVITY_LIMIT_MS)
  const row = await prisma.authSession.findFirst({
    where: {
      id: params.sessionId,
      institutionId: params.institutionId,
      userId: params.userId,
      revokedAt: null,
      expiresAt: { gt: now },
      lastActivityAt: { gt: idleCutoff },
    },
    select: {
      id: true,
      issuedAt: true,
      lastActivityAt: true,
      expiresAt: true,
    },
  })
  if (!row) return null
  return {
    sessionId: row.id,
    issuedAt: row.issuedAt.getTime(),
    lastActivityAt: row.lastActivityAt.getTime(),
    expiresAt: row.expiresAt.getTime(),
  }
}

export async function touchAuthSessionRecord(params: {
  sessionId: string
  institutionId: string
  userId: string
  now?: Date
}) {
  const now = params.now ?? new Date()
  const idleCutoff = new Date(now.getTime() - SESSION_INACTIVITY_LIMIT_MS)
  // Single atomic UPDATE ... RETURNING avoids an extra SELECT round-trip on every heartbeat.
  // A06: GREATEST prevents out-of-order older heartbeats from moving lastActivityAt backwards.
  const rows = await prisma.$queryRaw<
    Array<{ id: string; issuedAt: Date; lastActivityAt: Date; expiresAt: Date }>
  >`
    UPDATE "AuthSession"
    SET "lastActivityAt" = GREATEST("lastActivityAt", ${now})
    WHERE "id" = ${params.sessionId}
      AND "institution_id" = ${params.institutionId}
      AND "userId" = ${params.userId}
      AND "revokedAt" IS NULL
      AND "expiresAt" > ${now}
      AND "lastActivityAt" > ${idleCutoff}
    RETURNING "id", "issuedAt", "lastActivityAt", "expiresAt"
  `
  const row = rows[0]
  if (!row) return null
  return {
    sessionId: row.id,
    issuedAt: row.issuedAt.getTime(),
    lastActivityAt: row.lastActivityAt.getTime(),
    expiresAt: row.expiresAt.getTime(),
  }
}

export async function revokeAuthSessionRecord(params: {
  sessionId: string
  institutionId: string
  userId: string
}) {
  await prisma.authSession.updateMany({
    where: {
      id: params.sessionId,
      institutionId: params.institutionId,
      userId: params.userId,
      revokedAt: null,
    },
    data: {
      revokedAt: new Date(),
    },
  })
}

export async function revokeAllUserAuthSessions(params: {
  institutionId: string
  userId: string
  exceptSessionId?: string
}) {
  await prisma.authSession.updateMany({
    where: {
      institutionId: params.institutionId,
      userId: params.userId,
      revokedAt: null,
      ...(params.exceptSessionId ? { id: { not: params.exceptSessionId } } : {}),
    },
    data: {
      revokedAt: new Date(),
    },
  })
}

/**
 * Maintenance-role cleanup helper for expired or revoked sessions older than the retention window.
 * Never called by attainly_runtime (which intentionally lacks DELETE privileges on AuthSession).
 */
export async function buildExpiredAuthSessionCleanupSql(retentionDays = 7): Promise<{
  sql: string
  retentionDays: number
}> {
  const safeDays = Math.max(1, Math.min(365, Math.floor(retentionDays)))
  return {
    retentionDays: safeDays,
    sql: `DELETE FROM "AuthSession" WHERE "expiresAt" < NOW() - INTERVAL '${safeDays} days' OR ("revokedAt" IS NOT NULL AND "revokedAt" < NOW() - INTERVAL '${safeDays} days');`,
  }
}
