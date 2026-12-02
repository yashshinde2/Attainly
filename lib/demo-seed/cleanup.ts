import type { PrismaClient } from '@/generated/prisma/client'
import { DEFAULT_DEMO_SEED_CONFIG } from './config'
import { DEFAULT_MANIFEST_PATH, readManifest } from './manifest'

/**
 * Removes all seeded Phase 13B demo institutions and their exact-ID records.
 * Must run with an administrative/owner connection (not restricted attainly_runtime)
 * because ImportJob/AuditLog tables deny runtime DELETE.
 */
export async function cleanupDypsemDemoDataset(
  prisma: PrismaClient,
  options?: { manifestPath?: string },
): Promise<{ removedInstitutions: number }> {
  const manifest = readManifest(options?.manifestPath ?? DEFAULT_MANIFEST_PATH)
  const instIds = manifest?.ids.institutionIds ?? [
    DEFAULT_DEMO_SEED_CONFIG.institution.id,
    DEFAULT_DEMO_SEED_CONFIG.controlInstitution.id,
  ]

  let removedInstitutions = 0
  for (const id of instIds) {
    const existing = await prisma.institution.findUnique({ where: { id }, select: { id: true } })
    if (existing) {
      await prisma.institution.delete({ where: { id } })
      removedInstitutions++
    }
  }
  return { removedInstitutions }
}
