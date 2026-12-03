import * as fs from 'node:fs/promises'
import type { PrismaClient } from '@/generated/prisma/client'
import { resolveLocalBlobPath } from '@/lib/server/repositories/blob-document-storage'
import { DEFAULT_MANIFEST_PATH, readManifest } from './manifest'

/**
 * AUD-11: Removes ONLY manifest-owned records (or explicitly approved disposable demo tenants
 * when manifest exists). Never deletes an institution without manifest verification unless
 * `forceDisposableTenant` is explicitly passed.
 */
export async function cleanupDypsemDemoDataset(
  prisma: PrismaClient,
  options?: { manifestPath?: string; dryRun?: boolean; forceDisposableTenant?: boolean },
): Promise<{ removedUsers: number; removedInstitutions: number; removedLocalFiles: number; dryRun: boolean }> {
  const manifest = readManifest(options?.manifestPath ?? DEFAULT_MANIFEST_PATH)
  if (!manifest && !options?.forceDisposableTenant) {
    throw new Error('Cleanup aborted: demo seed manifest not found. Pass forceDisposableTenant only for an explicitly approved disposable tenant.')
  }

  const dryRun = Boolean(options?.dryRun)
  let removedUsers = 0
  let removedInstitutions = 0
  let removedLocalFiles = 0

  if (manifest) {
    if (!dryRun) {
      // Delete local synthetic PDF evidence files listed in manifest
      const docs = await prisma.document.findMany({
        where: { institutionId: { in: manifest.ids.institutionIds }, id: { in: manifest.ids.documentIds } },
        select: { pathname: true },
      })
      for (const d of docs) {
        try {
          const p = resolveLocalBlobPath(d.pathname)
          await fs.unlink(p)
          removedLocalFiles++
        } catch {
          // Ignore if already absent or non-local
        }
      }

      await prisma.inspectionCollection.deleteMany({
        where: { institutionId: { in: manifest.ids.institutionIds }, id: { in: manifest.ids.inspectionIds } },
      })
      await prisma.dataCollectionRequest.deleteMany({
        where: { institutionId: { in: manifest.ids.institutionIds }, id: { in: manifest.ids.dataRequestIds } },
      })
      await prisma.exportJob.deleteMany({
        where: { institutionId: { in: manifest.ids.institutionIds }, id: { in: manifest.ids.exportJobIds } },
      })
      await prisma.importJob.deleteMany({
        where: { institutionId: { in: manifest.ids.institutionIds }, id: { in: manifest.ids.importJobIds } },
      })
      await prisma.event.deleteMany({
        where: { institutionId: { in: manifest.ids.institutionIds }, id: { in: manifest.ids.eventIds } },
      })

      const delUsers = await prisma.user.deleteMany({
        where: { institutionId: { in: manifest.ids.institutionIds }, id: { in: manifest.ids.userIds } },
      })
      removedUsers = delUsers.count

      for (const id of manifest.ids.institutionIds) {
        const existing = await prisma.institution.findUnique({ where: { id }, select: { id: true, slug: true } })
        if (existing && existing.slug.endsWith('-demo')) {
          const [remainingUsers, remainingEvents] = await Promise.all([
            prisma.user.count({ where: { institutionId: id } }),
            prisma.event.count({ where: { institutionId: id, id: { notIn: manifest.ids.eventIds } } }),
          ])
          if (remainingUsers === 0 && remainingEvents === 0) {
            await prisma.institution.delete({ where: { id } })
            removedInstitutions++
          }
        }
      }
    } else {
      removedUsers = manifest.ids.userIds.length
      removedInstitutions = manifest.ids.institutionIds.length
    }
  }

  return { removedUsers, removedInstitutions, removedLocalFiles, dryRun }
}
