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
    try {
      return await prisma.$transaction((tx) => fn(tx as unknown as DbLike), {
        isolationLevel: 'Serializable',
      })
    } catch (err) {
      // Fallback for drivers/mocks that accept $transaction(fn) without options
      if (err instanceof TypeError) {
        return prisma.$transaction((tx) => fn(tx as unknown as DbLike))
      }
      throw err
    }
  }
  return fn(prisma)
}

/**
 * R02 / AUD-11: Fail-closed, manifest-owned, cascade-safe cleanup.
 * - Any safety-query error aborts cleanup immediately (never swallows errors).
 * - Checks every dependent Student/Faculty/User/Event/Institution model for post-seed rows or edits.
 * - Uses immutable `baselineTimestamp ?? generatedAt` so reseeds cannot advance the ownership cutoff.
 * - Deletes storage objects only after DB transaction commits.
 */
export async function cleanupDypsemDemoDataset(
  prisma: PrismaClient,
  options?: {
    manifestPath?: string
    dryRun?: boolean
    forceDisposableTenant?: boolean
    expectedTargetFingerprint?: string
  },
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

  if (options?.expectedTargetFingerprint) {
    if (!manifest.targetFingerprint) {
      throw new Error('Cleanup aborted: unbound manifest lacks targetFingerprint.')
    }
    if (manifest.targetFingerprint !== options.expectedTargetFingerprint) {
      throw new Error('Cleanup aborted: manifest targetFingerprint does not match connected target database.')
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

  const baselineIso = manifest.baselineTimestamp ?? manifest.generatedAt
  const manifestCutoff = baselineIso ? new Date(baselineIso) : null
  if (!manifestCutoff || Number.isNaN(manifestCutoff.getTime())) {
    throw new Error('Cleanup aborted: manifest is missing a valid baselineTimestamp/generatedAt.')
  }

  const computePlan = async (db: DbLike) => {
    const protectedEventIds = new Set<string>()
    const protectedUserIds = new Set<string>()

    if (manifestEventIds.length > 0) {
      const [postEventParts, modifiedEvents] = await Promise.all([
        db.eventParticipation.findMany({
          where: { institutionId: { in: instIds }, eventId: { in: manifestEventIds }, createdAt: { gt: manifestCutoff } },
          select: { eventId: true, userId: true },
        }),
        db.event.findMany({
          where: { institutionId: { in: instIds }, id: { in: manifestEventIds }, updatedAt: { gt: manifestCutoff } },
          select: { id: true },
        }),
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
        postSavedReports,
        postInspections,
        postVerificationLogs,
        postAssignments,
        modifiedUsers,
        modifiedStuProfiles,
        modifiedFacProfiles,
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
        postStuOutcomes,
        postFacEdu,
        postFacExp,
        postFacLoad,
        postFacPapers,
        postFacFdps,
        postFacCerts,
        postFacPatents,
        postFacGrants,
        postFacConsultancies,
        postFacContributions,
      ] = await Promise.all([
        db.document.findMany({
          where: {
            institutionId: { in: instIds },
            ownerUserId: { in: manifestUserIds },
            ...(manifestDocIds.length > 0 ? { id: { notIn: manifestDocIds } } : {}),
          },
          select: { ownerUserId: true },
        }),
        db.importJob.findMany({
          where: {
            institutionId: { in: instIds },
            requestedByUserId: { in: manifestUserIds },
            ...(manifestImportIds.length > 0 ? { id: { notIn: manifestImportIds } } : {}),
          },
          select: { requestedByUserId: true },
        }),
        db.exportJob.findMany({
          where: {
            institutionId: { in: instIds },
            requestedByUserId: { in: manifestUserIds },
            ...(manifestExportIds.length > 0 ? { id: { notIn: manifestExportIds } } : {}),
          },
          select: { requestedByUserId: true },
        }),
        db.reportSnapshot.findMany({
          where: { institutionId: { in: instIds }, createdByUserId: { in: manifestUserIds }, createdAt: { gt: manifestCutoff } },
          select: { createdByUserId: true },
        }),
        db.savedReport.findMany({
          where: { institutionId: { in: instIds }, createdByUserId: { in: manifestUserIds }, createdAt: { gt: manifestCutoff } },
          select: { createdByUserId: true },
        }),
        db.inspectionCollection.findMany({
          where: {
            institutionId: { in: instIds },
            createdByUserId: { in: manifestUserIds },
            ...(manifestInspectionIds.length > 0 ? { id: { notIn: manifestInspectionIds } } : {}),
          },
          select: { createdByUserId: true },
        }),
        db.verificationAuditLog.findMany({
          where: { institutionId: { in: instIds }, actorUserId: { in: manifestUserIds }, createdAt: { gt: manifestCutoff } },
          select: { actorUserId: true },
        }),
        db.verificationAssignment.findMany({
          where: { institutionId: { in: instIds }, assignedToUserId: { in: manifestUserIds }, updatedAt: { gt: manifestCutoff } },
          select: { assignedToUserId: true },
        }),
        db.user.findMany({
          where: { institutionId: { in: instIds }, id: { in: manifestUserIds }, updatedAt: { gt: manifestCutoff } },
          select: { id: true },
        }),
        db.studentProfile.findMany({
          where: { institutionId: { in: instIds }, userId: { in: manifestUserIds }, updatedAt: { gt: manifestCutoff } },
          select: { userId: true },
        }),
        db.facultyProfile.findMany({
          where: { institutionId: { in: instIds }, userId: { in: manifestUserIds }, updatedAt: { gt: manifestCutoff } },
          select: { userId: true },
        }),
        db.achievement.findMany({
          where: { institutionId: { in: instIds }, studentProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: manifestCutoff } },
          select: { studentProfile: { select: { userId: true } } },
        }),
        db.studentCertification.findMany({
          where: { institutionId: { in: instIds }, studentProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: manifestCutoff } },
          select: { studentProfile: { select: { userId: true } } },
        }),
        db.studentEducation.findMany({
          where: { institutionId: { in: instIds }, studentProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: manifestCutoff } },
          select: { studentProfile: { select: { userId: true } } },
        }),
        db.studentSemesterRecord.findMany({
          where: { institutionId: { in: instIds }, studentProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: manifestCutoff } },
          select: { studentProfile: { select: { userId: true } } },
        }),
        db.studentSkill.findMany({
          where: { institutionId: { in: instIds }, studentProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: manifestCutoff } },
          select: { studentProfile: { select: { userId: true } } },
        }),
        db.studentProject.findMany({
          where: { institutionId: { in: instIds }, studentProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: manifestCutoff } },
          select: { studentProfile: { select: { userId: true } } },
        }),
        db.studentResearchPaper.findMany({
          where: { institutionId: { in: instIds }, studentProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: manifestCutoff } },
          select: { studentProfile: { select: { userId: true } } },
        }),
        db.studentPatent.findMany({
          where: { institutionId: { in: instIds }, studentProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: manifestCutoff } },
          select: { studentProfile: { select: { userId: true } } },
        }),
        db.studentInternship.findMany({
          where: { institutionId: { in: instIds }, studentProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: manifestCutoff } },
          select: { studentProfile: { select: { userId: true } } },
        }),
        db.studentPlacementOffer.findMany({
          where: { institutionId: { in: instIds }, studentProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: manifestCutoff } },
          select: { studentProfile: { select: { userId: true } } },
        }),
        db.studentGraduateOutcome.findMany({
          where: { institutionId: { in: instIds }, studentProfile: { userId: { in: manifestUserIds } }, updatedAt: { gt: manifestCutoff } },
          select: { studentProfile: { select: { userId: true } } },
        }),
        db.facultyEducation.findMany({
          where: { institutionId: { in: instIds }, facultyProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: manifestCutoff } },
          select: { facultyProfile: { select: { userId: true } } },
        }),
        db.facultyExperience.findMany({
          where: { institutionId: { in: instIds }, facultyProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: manifestCutoff } },
          select: { facultyProfile: { select: { userId: true } } },
        }),
        db.facultyTeachingLoad.findMany({
          where: { institutionId: { in: instIds }, facultyProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: manifestCutoff } },
          select: { facultyProfile: { select: { userId: true } } },
        }),
        db.facultyResearchPaper.findMany({
          where: { institutionId: { in: instIds }, facultyProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: manifestCutoff } },
          select: { facultyProfile: { select: { userId: true } } },
        }),
        db.facultyDevelopmentProgram.findMany({
          where: { institutionId: { in: instIds }, facultyProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: manifestCutoff } },
          select: { facultyProfile: { select: { userId: true } } },
        }),
        db.facultyCertification.findMany({
          where: { institutionId: { in: instIds }, facultyProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: manifestCutoff } },
          select: { facultyProfile: { select: { userId: true } } },
        }),
        db.facultyPatent.findMany({
          where: { institutionId: { in: instIds }, facultyProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: manifestCutoff } },
          select: { facultyProfile: { select: { userId: true } } },
        }),
        db.facultyResearchGrant.findMany({
          where: { institutionId: { in: instIds }, facultyProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: manifestCutoff } },
          select: { facultyProfile: { select: { userId: true } } },
        }),
        db.facultyConsultancy.findMany({
          where: { institutionId: { in: instIds }, facultyProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: manifestCutoff } },
          select: { facultyProfile: { select: { userId: true } } },
        }),
        db.facultyContribution.findMany({
          where: { institutionId: { in: instIds }, facultyProfile: { userId: { in: manifestUserIds } }, createdAt: { gt: manifestCutoff } },
          select: { facultyProfile: { select: { userId: true } } },
        }),
      ])

      for (const d of postDocs) protectedUserIds.add(d.ownerUserId)
      for (const j of postImports) protectedUserIds.add(j.requestedByUserId)
      for (const j of postExports) protectedUserIds.add(j.requestedByUserId)
      for (const s of postSnapshots) protectedUserIds.add(s.createdByUserId)
      for (const sr of postSavedReports) protectedUserIds.add(sr.createdByUserId)
      for (const i of postInspections) protectedUserIds.add(i.createdByUserId)
      for (const l of postVerificationLogs) protectedUserIds.add(l.actorUserId)
      for (const a of postAssignments) protectedUserIds.add(a.assignedToUserId)
      for (const u of modifiedUsers) protectedUserIds.add(u.id)
      for (const sp of modifiedStuProfiles) protectedUserIds.add(sp.userId)
      for (const fp of modifiedFacProfiles) protectedUserIds.add(fp.userId)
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
        ...postStuOutcomes,
      ]) {
        if (r?.studentProfile?.userId) protectedUserIds.add(r.studentProfile.userId)
      }
      for (const r of [
        ...postFacEdu,
        ...postFacExp,
        ...postFacLoad,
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
    if (manifestDocIds.length > 0 && plan.deletableUserIds.length > 0) {
      const docs = await tx.document.findMany({
        where: {
          institutionId: { in: instIds },
          id: { in: manifestDocIds },
          ownerUserId: { in: plan.deletableUserIds },
        },
        select: { id: true, pathname: true },
      })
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
        const [remUsers, remEvents, remDocs, remImports, remExports, remSnapshots, remSaved] = await Promise.all([
          tx.user.count({ where: { institutionId: id } }),
          tx.event.count({ where: { institutionId: id } }),
          tx.document.count({ where: { institutionId: id } }),
          tx.importJob.count({ where: { institutionId: id } }),
          tx.exportJob.count({ where: { institutionId: id } }),
          tx.reportSnapshot.count({ where: { institutionId: id } }),
          tx.savedReport.count({ where: { institutionId: id } }),
        ])
        if (remUsers + remEvents + remDocs + remImports + remExports + remSnapshots + remSaved === 0) {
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

  // Delete storage objects ONLY after DB transaction commits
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
