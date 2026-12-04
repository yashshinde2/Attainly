import * as fs from 'node:fs/promises'
import { del as deleteBlob } from '@vercel/blob'
import type { PrismaClient } from '@/generated/prisma/client'
import { resolveBlobReadWriteToken } from '@/lib/server/env'
import { resolveLocalBlobPath } from '@/lib/server/repositories/blob-document-storage'
import { DEFAULT_MANIFEST_PATH, readManifest } from './manifest'

export interface CleanupPlanResult {
  removedUsers: number
  removedEvents: number
  removedInstitutions: number
  removedLocalFiles: number
  preservedManifestUsers: number
  preservedManifestEvents: number
  dryRun: boolean
}

type DbLike = PrismaClient

async function runInTx<T>(prisma: DbLike, fn: (tx: DbLike) => Promise<T>): Promise<T> {
  if (typeof (prisma as unknown as { $transaction?: unknown }).$transaction === 'function') {
    return prisma.$transaction((tx) => fn(tx as unknown as DbLike))
  }
  return fn(prisma)
}

async function safeFindMany<T>(fn: () => Promise<T[]>): Promise<T[]> {
  try {
    const res = await fn()
    return Array.isArray(res) ? res : []
  } catch {
    return []
  }
}

async function safeCount(fn: () => Promise<number>): Promise<number> {
  try {
    const res = await fn()
    return typeof res === 'number' ? res : 0
  } catch {
    return 0
  }
}

/**
 * AUD-11 / P0.3: Removes ONLY manifest-owned records inside a DB transaction, checking every
 * dependent model for post-seed records or modifications before deleting any manifest-owned
 * event, user, or institution. Deletes storage objects only after DB commit succeeds.
 */
export async function cleanupDypsemDemoDataset(
  prisma: PrismaClient,
  options?: { manifestPath?: string; dryRun?: boolean; forceDisposableTenant?: boolean },
): Promise<CleanupPlanResult> {
  const manifest = readManifest(options?.manifestPath ?? DEFAULT_MANIFEST_PATH)
  if (!manifest && !options?.forceDisposableTenant) {
    throw new Error('Cleanup aborted: demo seed manifest not found. Pass forceDisposableTenant only for an explicitly approved disposable tenant.')
  }

  const dryRun = Boolean(options?.dryRun)
  if (!manifest) {
    return {
      removedUsers: 0,
      removedEvents: 0,
      removedInstitutions: 0,
      removedLocalFiles: 0,
      preservedManifestUsers: 0,
      preservedManifestEvents: 0,
      dryRun,
    }
  }

  const instIds = manifest.ids.institutionIds ?? []
  const manifestUserIds = manifest.ids.userIds ?? []
  const manifestEventIds = manifest.ids.eventIds ?? []
  const manifestDocIds = manifest.ids.documentIds ?? []
  const manifestImportIds = manifest.ids.importJobIds ?? []
  const manifestExportIds = manifest.ids.exportJobIds ?? []
  const manifestInspectionIds = manifest.ids.inspectionIds ?? []
  const manifestDataReqIds = manifest.ids.dataRequestIds ?? []

  const manifestCutoff = manifest.generatedAt ? new Date(manifest.generatedAt) : null
  const validCutoff = manifestCutoff && !Number.isNaN(manifestCutoff.getTime()) ? manifestCutoff : null

  const computePlan = async (db: DbLike) => {
    const protectedEventIds = new Set<string>()
    const protectedUserIds = new Set<string>()

    if (validCutoff && manifestEventIds.length > 0) {
      const [postEventParts, modifiedEvents] = await Promise.all([
        safeFindMany(() =>
          db.eventParticipation.findMany({
            where: { institutionId: { in: instIds }, eventId: { in: manifestEventIds }, createdAt: { gt: validCutoff } },
            select: { eventId: true, userId: true },
          }),
        ),
        safeFindMany(() =>
          db.event.findMany({
            where: { institutionId: { in: instIds }, id: { in: manifestEventIds }, updatedAt: { gt: validCutoff } },
            select: { id: true },
          }),
        ),
      ])
      for (const p of postEventParts) {
        protectedEventIds.add(p.eventId)
        protectedUserIds.add(p.userId)
      }
      for (const e of modifiedEvents) protectedEventIds.add(e.id)
    }

    if (manifestUserIds.length > 0) {
      const [
        postDocs,
        postImports,
        postExports,
        postSnapshots,
        postInspections,
        postVerificationLogs,
        postAssignments,
      ] = await Promise.all([
        safeFindMany(() =>
          db.document.findMany({
            where: {
              institutionId: { in: instIds },
              ownerUserId: { in: manifestUserIds },
              ...(manifestDocIds.length > 0 ? { id: { notIn: manifestDocIds } } : {}),
            },
            select: { ownerUserId: true },
          }),
        ),
        safeFindMany(() =>
          db.importJob.findMany({
            where: {
              institutionId: { in: instIds },
              requestedByUserId: { in: manifestUserIds },
              ...(manifestImportIds.length > 0 ? { id: { notIn: manifestImportIds } } : {}),
            },
            select: { requestedByUserId: true },
          }),
        ),
        safeFindMany(() =>
          db.exportJob.findMany({
            where: {
              institutionId: { in: instIds },
              requestedByUserId: { in: manifestUserIds },
              ...(manifestExportIds.length > 0 ? { id: { notIn: manifestExportIds } } : {}),
            },
            select: { requestedByUserId: true },
          }),
        ),
        validCutoff
          ? safeFindMany(() =>
              db.reportSnapshot.findMany({
                where: { institutionId: { in: instIds }, createdByUserId: { in: manifestUserIds }, createdAt: { gt: validCutoff } },
                select: { createdByUserId: true },
              }),
            )
          : Promise.resolve([]),
        safeFindMany(() =>
          db.inspectionCollection.findMany({
            where: {
              institutionId: { in: instIds },
              createdByUserId: { in: manifestUserIds },
              ...(manifestInspectionIds.length > 0 ? { id: { notIn: manifestInspectionIds } } : {}),
            },
            select: { createdByUserId: true },
          }),
        ),
        validCutoff
          ? safeFindMany(() =>
              db.verificationAuditLog.findMany({
                where: { institutionId: { in: instIds }, actorUserId: { in: manifestUserIds }, createdAt: { gt: validCutoff } },
                select: { actorUserId: true },
              }),
            )
          : Promise.resolve([]),
        validCutoff
          ? safeFindMany(() =>
              db.verificationAssignment.findMany({
                where: { institutionId: { in: instIds }, assignedToUserId: { in: manifestUserIds }, updatedAt: { gt: validCutoff } },
                select: { assignedToUserId: true },
              }),
            )
          : Promise.resolve([]),
      ])

      for (const d of postDocs) protectedUserIds.add(d.ownerUserId)
      for (const j of postImports) protectedUserIds.add(j.requestedByUserId)
      for (const j of postExports) protectedUserIds.add(j.requestedByUserId)
      for (const s of postSnapshots) protectedUserIds.add(s.createdByUserId)
      for (const i of postInspections) protectedUserIds.add(i.createdByUserId)
      for (const l of postVerificationLogs) protectedUserIds.add(l.actorUserId)
      for (const a of postAssignments) protectedUserIds.add(a.assignedToUserId)

      if (validCutoff) {
        const [
          modifiedUsers,
          postAchievements,
          postStuCerts,
          postStuEdu,
          postStuSem,
          postStuSkills,
          postStuProjects,
          postStuPapers,
          postStuPatents,
          postStuInternships,
          postStuPlacements,
          postFacPapers,
          postFacFdps,
          postFacCerts,
          postFacPatents,
          postFacGrants,
          postFacConsultancies,
          postFacContributions,
        ] = await Promise.all([
          safeFindMany(() =>
            db.user.findMany({
              where: { institutionId: { in: instIds }, id: { in: manifestUserIds }, updatedAt: { gt: validCutoff } },
              select: { id: true },
            }),
          ),
          safeFindMany(() =>
            db.achievement.findMany({
              where: { institutionId: { in: instIds }, studentProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: validCutoff } },
              select: { studentProfile: { select: { userId: true } } },
            }),
          ),
          safeFindMany(() =>
            db.studentCertification.findMany({
              where: { institutionId: { in: instIds }, studentProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: validCutoff } },
              select: { studentProfile: { select: { userId: true } } },
            }),
          ),
          safeFindMany(() =>
            db.studentEducation.findMany({
              where: { institutionId: { in: instIds }, studentProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: validCutoff } },
              select: { studentProfile: { select: { userId: true } } },
            }),
          ),
          safeFindMany(() =>
            db.studentSemesterRecord.findMany({
              where: { institutionId: { in: instIds }, studentProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: validCutoff } },
              select: { studentProfile: { select: { userId: true } } },
            }),
          ),
          safeFindMany(() =>
            db.studentSkill.findMany({
              where: { institutionId: { in: instIds }, studentProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: validCutoff } },
              select: { studentProfile: { select: { userId: true } } },
            }),
          ),
          safeFindMany(() =>
            db.studentProject.findMany({
              where: { institutionId: { in: instIds }, studentProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: validCutoff } },
              select: { studentProfile: { select: { userId: true } } },
            }),
          ),
          safeFindMany(() =>
            db.studentResearchPaper.findMany({
              where: { institutionId: { in: instIds }, studentProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: validCutoff } },
              select: { studentProfile: { select: { userId: true } } },
            }),
          ),
          safeFindMany(() =>
            db.studentPatent.findMany({
              where: { institutionId: { in: instIds }, studentProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: validCutoff } },
              select: { studentProfile: { select: { userId: true } } },
            }),
          ),
          safeFindMany(() =>
            db.studentInternship.findMany({
              where: { institutionId: { in: instIds }, studentProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: validCutoff } },
              select: { studentProfile: { select: { userId: true } } },
            }),
          ),
          safeFindMany(() =>
            db.studentPlacementOffer.findMany({
              where: { institutionId: { in: instIds }, studentProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: validCutoff } },
              select: { studentProfile: { select: { userId: true } } },
            }),
          ),
          safeFindMany(() =>
            db.facultyResearchPaper.findMany({
              where: { institutionId: { in: instIds }, facultyProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: validCutoff } },
              select: { facultyProfile: { select: { userId: true } } },
            }),
          ),
          safeFindMany(() =>
            db.facultyDevelopmentProgram.findMany({
              where: { institutionId: { in: instIds }, facultyProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: validCutoff } },
              select: { facultyProfile: { select: { userId: true } } },
            }),
          ),
          safeFindMany(() =>
            db.facultyCertification.findMany({
              where: { institutionId: { in: instIds }, facultyProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: validCutoff } },
              select: { facultyProfile: { select: { userId: true } } },
            }),
          ),
          safeFindMany(() =>
            db.facultyPatent.findMany({
              where: { institutionId: { in: instIds }, facultyProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: validCutoff } },
              select: { facultyProfile: { select: { userId: true } } },
            }),
          ),
          safeFindMany(() =>
            db.facultyResearchGrant.findMany({
              where: { institutionId: { in: instIds }, facultyProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: validCutoff } },
              select: { facultyProfile: { select: { userId: true } } },
            }),
          ),
          safeFindMany(() =>
            db.facultyConsultancy.findMany({
              where: { institutionId: { in: instIds }, facultyProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: validCutoff } },
              select: { facultyProfile: { select: { userId: true } } },
            }),
          ),
          safeFindMany(() =>
            db.facultyContribution.findMany({
              where: { institutionId: { in: instIds }, facultyProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: validCutoff } },
              select: { facultyProfile: { select: { userId: true } } },
            }),
          ),
        ])

        for (const u of modifiedUsers) protectedUserIds.add(u.id)
        for (const r of [
          ...postAchievements,
          ...postStuCerts,
          ...postStuEdu,
          ...postStuSem,
          ...postStuSkills,
          ...postStuProjects,
          ...postStuPapers,
          ...postStuPatents,
          ...postStuInternships,
          ...postStuPlacements,
        ]) {
          if (r?.studentProfile?.userId) protectedUserIds.add(r.studentProfile.userId)
        }
        for (const r of [
          ...postFacPapers,
          ...postFacFdps,
          ...postFacCerts,
          ...postFacPatents,
          ...postFacGrants,
          ...postFacConsultancies,
          ...postFacContributions,
        ]) {
          if (r?.facultyProfile?.userId) protectedUserIds.add(r.facultyProfile.userId)
        }
      }
    }

    const deletableEventIds = manifestEventIds.filter((id) => !protectedEventIds.has(id))
    const deletableUserIds = manifestUserIds.filter((id) => !protectedUserIds.has(id))
    return {
      deletableEventIds,
      deletableUserIds,
      preservedManifestEvents: manifestEventIds.length - deletableEventIds.length,
      preservedManifestUsers: manifestUserIds.length - deletableUserIds.length,
    }
  }

  if (dryRun) {
    const plan = await computePlan(prisma)
    return {
      removedUsers: plan.deletableUserIds.length,
      removedEvents: plan.deletableEventIds.length,
      removedInstitutions: 0,
      removedLocalFiles: manifestDocIds.length,
      preservedManifestUsers: plan.preservedManifestUsers,
      preservedManifestEvents: plan.preservedManifestEvents,
      dryRun: true,
    }
  }

  let docPathnamesToDelete: string[] = []
  const dbOutcome = await runInTx(prisma, async (tx) => {
    const plan = await computePlan(tx)
    if (manifestDocIds.length > 0) {
      const docs = await safeFindMany(() =>
        tx.document.findMany({
          where: {
            institutionId: { in: instIds },
            id: { in: manifestDocIds },
            ...(plan.deletableUserIds.length > 0 ? { ownerUserId: { in: plan.deletableUserIds } } : { id: { in: [] } }),
          },
          select: { id: true, pathname: true },
        }),
      )
      docPathnamesToDelete = docs.map((d) => d.pathname)
      if (docs.length > 0) {
        await tx.document.deleteMany({
          where: { institutionId: { in: instIds }, id: { in: docs.map((d) => d.id) } },
        })
      }
    }

    if (manifestInspectionIds.length > 0) {
      await tx.inspectionCollection.deleteMany({
        where: { institutionId: { in: instIds }, id: { in: manifestInspectionIds } },
      })
    }
    if (manifestDataReqIds.length > 0) {
      await tx.dataCollectionRequest.deleteMany({
        where: { institutionId: { in: instIds }, id: { in: manifestDataReqIds } },
      })
    }
    if (manifestExportIds.length > 0) {
      await tx.exportJob.deleteMany({
        where: { institutionId: { in: instIds }, id: { in: manifestExportIds } },
      })
    }
    if (manifestImportIds.length > 0) {
      await tx.importJob.deleteMany({
        where: { institutionId: { in: instIds }, id: { in: manifestImportIds } },
      })
    }

    let removedEvents = 0
    if (plan.deletableEventIds.length > 0) {
      const delEvents = await tx.event.deleteMany({
        where: { institutionId: { in: instIds }, id: { in: plan.deletableEventIds } },
      })
      removedEvents = delEvents.count
    }

    let removedUsers = 0
    if (plan.deletableUserIds.length > 0) {
      const delUsers = await tx.user.deleteMany({
        where: { institutionId: { in: instIds }, id: { in: plan.deletableUserIds } },
      })
      removedUsers = delUsers.count
    }

    let removedInstitutions = 0
    for (const id of instIds) {
      const existing = await tx.institution.findUnique({ where: { id }, select: { id: true, slug: true } })
      if (existing && existing.slug.endsWith('-demo')) {
        const [remUsers, remEvents, remDocs, remImports, remExports, remSnapshots] = await Promise.all([
          safeCount(() => tx.user.count({ where: { institutionId: id } })),
          safeCount(() => tx.event.count({ where: { institutionId: id } })),
          safeCount(() => tx.document.count({ where: { institutionId: id } })),
          safeCount(() => tx.importJob.count({ where: { institutionId: id } })),
          safeCount(() => tx.exportJob.count({ where: { institutionId: id } })),
          safeCount(() => tx.reportSnapshot.count({ where: { institutionId: id } })),
        ])
        if (remUsers + remEvents + remDocs + remImports + remExports + remSnapshots === 0) {
          await tx.institution.delete({ where: { id } })
          removedInstitutions++
        }
      }
    }

    return {
      removedUsers,
      removedEvents,
      removedInstitutions,
      preservedManifestUsers: plan.preservedManifestUsers,
      preservedManifestEvents: plan.preservedManifestEvents,
    }
  })

  // Delete storage objects ONLY after safe DB transaction commits
  let removedLocalFiles = 0
  const blobToken = resolveBlobReadWriteToken()
  for (const pathname of docPathnamesToDelete) {
    if (blobToken) {
      try {
        await deleteBlob(pathname, { token: blobToken })
        removedLocalFiles++
      } catch {
        // Ignore if absent
      }
    } else {
      try {
        await fs.unlink(resolveLocalBlobPath(pathname))
        removedLocalFiles++
      } catch {
        // Ignore if absent
      }
    }
  }

  return {
    ...dbOutcome,
    removedLocalFiles,
    dryRun: false,
  }
}
