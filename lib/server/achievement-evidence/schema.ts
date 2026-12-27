import 'server-only'
import { prisma } from '@/lib/server/db'

let cachedReady: { value: boolean; expiresAt: number } | null = null
const READY_TRUE_TTL_MS = 300_000 // 5 min once schema is confirmed live
const READY_FALSE_TTL_MS = 30_000 // 30 s while awaiting migration

/**
 * Explicit schema-readiness check for Sprint 7.2 tables.
 * Preserves 100% compatibility with the 18-migration production database
 * without relying on broad catch-all exception handlers.
 */
export async function hasAchievementEvidenceSchema(): Promise<boolean> {
  if (cachedReady && Date.now() < cachedReady.expiresAt) {
    return cachedReady.value
  }
  const rows = await prisma.$queryRaw<
    Array<{ ev: boolean; draft: boolean; audit: boolean }>
  >`
    SELECT
      to_regclass('public."AchievementEvidence"') IS NOT NULL AS ev,
      to_regclass('public."AchievementDraft"') IS NOT NULL AS draft,
      to_regclass('public."AchievementEvidenceAuditLog"') IS NOT NULL AS audit
  `
  const ready = Boolean(rows[0]?.ev && rows[0]?.draft && rows[0]?.audit)
  cachedReady = { value: ready, expiresAt: Date.now() + (ready ? READY_TRUE_TTL_MS : READY_FALSE_TTL_MS) }
  return ready
}

export function resetAchievementEvidenceSchemaCache(): void {
  cachedReady = null
}
