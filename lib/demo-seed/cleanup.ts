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
): Promise<{
  removedUsers: number
  removedInstitutions: number
  removedLocalFiles: number
  preservedManifestUsers: number
  preservedManifestEvents: number
  dryRun: boolean
}> {
  const manifest = readManifest(options?.manifestPath ?? DEFAULT_MANIFEST_PATH)
  if (!manifest && !options?.forceDisposableTenant) {
    throw new Error('Cleanup aborted: demo seed manifest not found. Pass forceDisposableTenant only for an explicitly approved disposable tenant.')
  }

  const dryRun = Boolean(options?.dryRun)
  let removedUsers = 0
  let removedInstitutions = 0
  let removedLocalFiles = 0
  let preservedManifestUsers = 0
  let preservedManifestEvents = 0

  if (manifest) {
    if (!dryRun) {
      const instIds = manifest.ids.institutionIds
      const manifestCutoff = manifest.generatedAt ? new Date(manifest.generatedAt) : null
      const validCutoff = manifestCutoff && !Number.isNaN(manifestCutoff.getTime()) ? manifestCutoff : null

      // Delete local synthetic PDF evidence files listed in manifest
      const docs = await prisma.document.findMany({
        where: { institutionId: { in: instIds }, id: { in: manifest.ids.documentIds } },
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

      // Preserve manifest-owned events & users that have post-seed records attached
      const protectedEventIds = new Set<string>()
      const protectedUserIds = new Set<string>()

      if (validCutoff && manifest.ids.eventIds.length > 0) {
        const postEventParts = await prisma.eventParticipation.findMany({
          where: {
            institutionId: { in: instIds },
            eventId: { in: manifest.ids.eventIds },
            createdAt: { gt: validCutoff },
          },
          select: { eventId: true, userId: true },
        })
        for (const p of postEventParts) {
          protectedEventIds.add(p.eventId)
          protectedUserIds.add(p.userId)
        }
      }

      if (manifest.ids.userIds.length > 0) {
        const [postDocs, postImports, postExports, postSnapshots, postAchs] = await Promise.all([
          prisma.document.findMany({
            where: {
              institutionId: { in: instIds },
              ownerUserId: { in: manifest.ids.userIds },
              ...(manifest.ids.documentIds.length > 0 ? { id: { notIn: manifest.ids.documentIds } } : {}),
            },
            select: { ownerUserId: true },
          }),
          prisma.importJob.findMany({
            where: {
              institutionId: { in: instIds },
              requestedByUserId: { in: manifest.ids.userIds },
              ...(manifest.ids.importJobIds.length > 0 ? { id: { notIn: manifest.ids.importJobIds } } : {}),
            },
            select: { requestedByUserId: true },
          }),
          prisma.exportJob.findMany({
            where: {
              institutionId: { in: instIds },
              requestedByUserId: { in: manifest.ids.userIds },
              ...(manifest.ids.exportJobIds.length > 0 ? { id: { notIn: manifest.ids.exportJobIds } } : {}),
            },
            select: { requestedByUserId: true },
          }),
          validCutoff
            ? prisma.reportSnapshot.findMany({
                where: {
                  institutionId: { in: instIds },
                  createdByUserId: { in: manifest.ids.userIds },
                  createdAt: { gt: validCutoff },
                },
                select: { createdByUserId: true },
              })
            : Promise.resolve([]),
          validCutoff
            ? prisma.achievement.findMany({
                where: {
                  institutionId: { in: instIds },
                  studentProfile: { userId: { in: manifest.ids.userIds } },
                  createdAt: { gt: validCutoff },
                },
                select: { studentProfile: { select: { userId: true } } },
              })
            : Promise.resolve([]),
        ])
        for (const d of postDocs) protectedUserIds.add(d.ownerUserId)
        for (const j of postImports) protectedUserIds.add(j.requestedByUserId)
        for (const j of postExports) protectedUserIds.add(j.requestedByUserId)
        for (const s of postSnapshots) protectedUserIds.add(s.createdByUserId)
        for (const a of postAchs) protectedUserIds.add(a.studentProfile.userId)
      }

      const deletableEventIds = manifest.ids.eventIds.filter((id) => !protectedEventIds.has(id))
      const deletableUserIds = manifest.ids.userIds.filter((id) => !protectedUserIds.has(id))
      preservedManifestEvents = manifest.ids.eventIds.length - deletableEventIds.length
      preservedManifestUsers = manifest.ids.userIds.length - deletableUserIds.length

      await prisma.inspectionCollection.deleteMany({
        where: { institutionId: { in: instIds }, id: { in: manifest.ids.inspectionIds } },
      })
      await prisma.dataCollectionRequest.deleteMany({
        where: { institutionId: { in: instIds }, id: { in: manifest.ids.dataRequestIds } },
      })
      await prisma.exportJob.deleteMany({
        where: { institutionId: { in: instIds }, id: { in: manifest.ids.exportJobIds } },
      })
      await prisma.importJob.deleteMany({
        where: { institutionId: { in: instIds }, id: { in: manifest.ids.importJobIds } },
      })
      if (deletableEventIds.length > 0) {
        await prisma.event.deleteMany({
          where: { institutionId: { in: instIds }, id: { in: deletableEventIds } },
        })
      }

      if (deletableUserIds.length > 0) {
        const delUsers = await prisma.user.deleteMany({
          where: { institutionId: { in: instIds }, id: { in: deletableUserIds } },
        })
        removedUsers = delUsers.count
      }

      for (const id of instIds) {
        const existing = await prisma.institution.findUnique({ where: { id }, select: { id: true, slug: true } })
        if (existing && existing.slug.endsWith('-demo')) {
          const [remainingUsers, remainingEvents] = await Promise.all([
            prisma.user.count({ where: { institutionId: id } }),
            prisma.event.count({ where: { institutionId: id, id: { notIn: deletableEventIds } } }),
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

  return {
    removedUsers,
    removedInstitutions,
    removedLocalFiles,
    preservedManifestUsers,
    preservedManifestEvents,
    dryRun,
  }
}
