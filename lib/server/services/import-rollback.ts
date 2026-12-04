import 'server-only'
import { prisma } from '@/lib/server/db'
import { ClientError } from '@/lib/server/api-error'
import type { AuthenticatedPrincipal } from '@/lib/server/authorization'
import { invalidateInstitutionOverviewCache } from '@/lib/server/overview-cache'

export interface RollbackPreviewItem {
  rowId: string
  rowNumber: number
  originalStatus: string
  targetModel: string | null
  targetRecordId: string | null
  action: 'WILL_DELETE' | 'WILL_RESTORE' | 'CONFLICT' | 'SKIPPED'
  reason: string
}

export interface RollbackPreviewResult {
  jobId: string
  willDeleteCount: number
  willRestoreCount: number
  conflictCount: number
  skippedCount: number
  rows: RollbackPreviewItem[]
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getDelegate(targetModel: string, db: typeof prisma = prisma): any | null {
  switch (targetModel) {
    case 'StudentProfile':
      return db.studentProfile
    case 'FacultyProfile':
      return db.facultyProfile
    case 'StudentEducation':
      return db.studentEducation
    case 'StudentSemesterRecord':
      return db.studentSemesterRecord
    case 'ACHIEVEMENT':
      return db.achievement
    case 'CERTIFICATION':
      return db.studentCertification
    case 'StudentProject':
      return db.studentProject
    case 'INTERNSHIP':
      return db.studentInternship
    case 'PLACEMENT_OFFER':
      return db.studentPlacementOffer
    case 'GRADUATE_OUTCOME':
      return db.studentGraduateOutcome
    case 'FacultyEducation':
      return db.facultyEducation
    case 'FacultyExperience':
      return db.facultyExperience
    case 'FACULTY_FDP':
      return db.facultyDevelopmentProgram
    case 'CANONICAL_PUBLICATION':
      return db.canonicalPublication
    case 'PATENT':
      return db.studentPatent
    case 'FACULTY_PATENT':
      return db.facultyPatent
    case 'FACULTY_CONSULTANCY':
      return db.facultyConsultancy
    case 'FACULTY_CONTRIBUTION':
      return db.facultyContribution
    case 'FacultyTeachingLoad':
      return db.facultyTeachingLoad
    default:
      return null
  }
}

export async function snapshotTargetRecord(
  institutionId: string,
  targetModel: string,
  targetRecordId: string,
  db: typeof prisma = prisma,
): Promise<Record<string, unknown> | null> {
  const delegate = getDelegate(targetModel, db)
  if (!delegate) return null
  try {
    const rec = await delegate.findFirst({
      where: { institutionId, id: targetRecordId },
    })
    return rec ? (JSON.parse(JSON.stringify(rec)) as Record<string, unknown>) : null
  } catch {
    return null
  }
}

async function hasDependentReferences(
  institutionId: string,
  targetModel: string,
  targetRecordId: string,
  db: typeof prisma = prisma,
): Promise<string | null> {
  if (targetModel === 'StudentProfile') {
    const counts = await Promise.all([
      db.achievement.count({ where: { institutionId, studentProfileId: targetRecordId } }),
      db.studentSemesterRecord.count({ where: { institutionId, studentProfileId: targetRecordId } }),
      db.studentEducation.count({ where: { institutionId, studentProfileId: targetRecordId } }),
      db.studentSkill.count({ where: { institutionId, studentProfileId: targetRecordId } }),
      db.studentProject.count({ where: { institutionId, studentProfileId: targetRecordId } }),
      db.studentCertification.count({ where: { institutionId, studentProfileId: targetRecordId } }),
      db.studentResearchPaper.count({ where: { institutionId, studentProfileId: targetRecordId } }),
      db.studentPatent.count({ where: { institutionId, studentProfileId: targetRecordId } }),
      db.studentInternship.count({ where: { institutionId, studentProfileId: targetRecordId } }),
      db.studentPlacementOffer.count({ where: { institutionId, studentProfileId: targetRecordId } }),
      db.studentGraduateOutcome.count({ where: { institutionId, studentProfileId: targetRecordId } }),
      db.studentLifecycleEvent.count({ where: { institutionId, studentProfileId: targetRecordId } }),
    ])
    const total = counts.reduce((a, b) => a + b, 0)
    if (total > 0) {
      return `Student profile has ${total} dependent academic/activity/lifecycle record(s).`
    }
  } else if (targetModel === 'FacultyProfile') {
    const counts = await Promise.all([
      db.facultyEducation.count({ where: { institutionId, facultyProfileId: targetRecordId } }),
      db.facultyExperience.count({ where: { institutionId, facultyProfileId: targetRecordId } }),
      db.facultyTeachingLoad.count({ where: { institutionId, facultyProfileId: targetRecordId } }),
      db.facultyResearchPaper.count({ where: { institutionId, facultyProfileId: targetRecordId } }),
      db.facultyDevelopmentProgram.count({ where: { institutionId, facultyProfileId: targetRecordId } }),
      db.facultyCertification.count({ where: { institutionId, facultyProfileId: targetRecordId } }),
      db.facultyPatent.count({ where: { institutionId, facultyProfileId: targetRecordId } }),
      db.facultyResearchGrant.count({ where: { institutionId, facultyProfileId: targetRecordId } }),
      db.facultyConsultancy.count({ where: { institutionId, facultyProfileId: targetRecordId } }),
      db.facultyContribution.count({ where: { institutionId, facultyProfileId: targetRecordId } }),
      db.facultyLifecycleEvent.count({ where: { institutionId, facultyProfileId: targetRecordId } }),
    ])
    const total = counts.reduce((a, b) => a + b, 0)
    if (total > 0) {
      return `Faculty profile has ${total} dependent development/research/lifecycle record(s).`
    }
  } else if (targetModel === 'CANONICAL_PUBLICATION') {
    const authors = await db.publicationContributor.count({
      where: { institutionId, canonicalPublicationId: targetRecordId },
    })
    if (authors > 1) {
      return `Canonical publication is linked to ${authors} co-authors.`
    }
  }
  return null
}

function sanitizeRestoreData(before: Record<string, unknown>): Record<string, unknown> {
  const blocked = new Set(['id', 'institutionId', 'createdAt', 'updatedAt'])
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(before)) {
    if (blocked.has(k)) continue
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(v)) {
      const dt = new Date(v)
      out[k] = Number.isNaN(dt.getTime()) ? v : dt
    } else {
      out[k] = v
    }
  }
  return out
}

export async function previewImportRollback(input: {
  principal: AuthenticatedPrincipal
  jobId: string
}): Promise<RollbackPreviewResult> {
  const { institutionId } = input.principal
  const job = await prisma.importJob.findUnique({
    where: { institutionId_id: { institutionId, id: input.jobId } },
  })
  if (!job) throw new Error('Import job not found.')
  if (job.status !== 'COMPLETED' && job.status !== 'PARTIALLY_FAILED') {
    throw new Error(`Cannot preview rollback for job in status ${job.status}.`)
  }

  const rows = await prisma.importJobRow.findMany({
    where: {
      institutionId,
      importJobId: job.id,
      status: { in: ['CREATED', 'UPDATED'] },
    },
    orderBy: { rowNumber: 'asc' },
    select: {
      id: true,
      rowNumber: true,
      status: true,
      targetModel: true,
      targetRecordId: true,
      beforeSnapshotJson: true,
      updatedAt: true,
    },
  })

  const items: RollbackPreviewItem[] = []
  let willDeleteCount = 0
  let willRestoreCount = 0
  let conflictCount = 0
  let skippedCount = 0

  for (const r of rows) {
    if (!r.targetModel || !r.targetRecordId) {
      skippedCount += 1
      items.push({
        rowId: r.id,
        rowNumber: r.rowNumber,
        originalStatus: r.status,
        targetModel: r.targetModel,
        targetRecordId: r.targetRecordId,
        action: 'SKIPPED',
        reason: 'Missing target record reference.',
      })
      continue
    }

    const current = await snapshotTargetRecord(institutionId, r.targetModel, r.targetRecordId)
    if (!current) {
      skippedCount += 1
      items.push({
        rowId: r.id,
        rowNumber: r.rowNumber,
        originalStatus: r.status,
        targetModel: r.targetModel,
        targetRecordId: r.targetRecordId,
        action: 'SKIPPED',
        reason: 'Target record no longer exists.',
      })
      continue
    }

    const currentUpdatedAt =
      current.updatedAt instanceof Date
        ? current.updatedAt.getTime()
        : typeof current.updatedAt === 'string'
          ? new Date(current.updatedAt).getTime()
          : 0
    const rowExecutedAt = r.updatedAt.getTime()
    const currentVersion = typeof current.version === 'number' ? current.version : 1

    if (currentUpdatedAt > rowExecutedAt) {
      conflictCount += 1
      items.push({
        rowId: r.id,
        rowNumber: r.rowNumber,
        originalStatus: r.status,
        targetModel: r.targetModel,
        targetRecordId: r.targetRecordId,
        action: 'CONFLICT',
        reason: 'Record was subsequently modified after import.',
      })
      continue
    }

    if (r.status === 'CREATED') {
      const blockIdentityDelete =
        process.env.NODE_ENV === 'production' ||
        process.env.ATTAINLY_ENV === 'production' ||
        process.env.ATTAINLY_ALLOW_DESTRUCTIVE_IDENTITY_ROLLBACK === 'false'
      if (blockIdentityDelete && (r.targetModel === 'StudentProfile' || r.targetModel === 'FacultyProfile')) {
        conflictCount += 1
        items.push({
          rowId: r.id,
          rowNumber: r.rowNumber,
          originalStatus: r.status,
          targetModel: r.targetModel,
          targetRecordId: r.targetRecordId,
          action: 'CONFLICT',
          reason: 'Destructive identity rollback is disabled server-side in controlled/production mode.',
        })
        continue
      }
      if (currentVersion > 1) {
        conflictCount += 1
        items.push({
          rowId: r.id,
          rowNumber: r.rowNumber,
          originalStatus: r.status,
          targetModel: r.targetModel,
          targetRecordId: r.targetRecordId,
          action: 'CONFLICT',
          reason: `Record version incremented to v${currentVersion} after import.`,
        })
        continue
      }
      const depReason = await hasDependentReferences(institutionId, r.targetModel, r.targetRecordId)
      if (depReason) {
        conflictCount += 1
        items.push({
          rowId: r.id,
          rowNumber: r.rowNumber,
          originalStatus: r.status,
          targetModel: r.targetModel,
          targetRecordId: r.targetRecordId,
          action: 'CONFLICT',
          reason: depReason,
        })
        continue
      }
      willDeleteCount += 1
      items.push({
        rowId: r.id,
        rowNumber: r.rowNumber,
        originalStatus: r.status,
        targetModel: r.targetModel,
        targetRecordId: r.targetRecordId,
        action: 'WILL_DELETE',
        reason: 'Created by this import; safe to delete.',
      })
    } else {
      if (!r.beforeSnapshotJson || typeof r.beforeSnapshotJson !== 'object') {
        skippedCount += 1
        items.push({
          rowId: r.id,
          rowNumber: r.rowNumber,
          originalStatus: r.status,
          targetModel: r.targetModel,
          targetRecordId: r.targetRecordId,
          action: 'SKIPPED',
          reason: 'No before-update snapshot recorded for this row.',
        })
        continue
      }
      willRestoreCount += 1
      items.push({
        rowId: r.id,
        rowNumber: r.rowNumber,
        originalStatus: r.status,
        targetModel: r.targetModel,
        targetRecordId: r.targetRecordId,
        action: 'WILL_RESTORE',
        reason: 'Will restore pre-import field values.',
      })
    }
  }

  return {
    jobId: job.id,
    willDeleteCount,
    willRestoreCount,
    conflictCount,
    skippedCount,
    rows: items,
  }
}

export async function executeConflictAwareRollback(input: {
  principal: AuthenticatedPrincipal
  jobId: string
}) {
  const isProdOrLive =
    process.env.NODE_ENV === 'production' ||
    process.env.ATTAINLY_ENV === 'production' ||
    process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED === 'true'
  if (isProdOrLive && process.env.ATTAINLY_ALLOW_CONTROLLED_ROLLBACK !== 'true') {
    throw new ClientError('Import rollback mutations are disabled server-side in controlled live demo.', 403)
  }

  const { institutionId } = input.principal
  const preview = await previewImportRollback(input)

  const result = await prisma.$transaction(async (tx) => {
    const txDb = tx as unknown as typeof prisma
    const rowRecords = await tx.importJobRow.findMany({
      where: {
        institutionId,
        importJobId: input.jobId,
        id: { in: preview.rows.map((r) => r.rowId) },
      },
      select: { id: true, beforeSnapshotJson: true, updatedAt: true },
    })
    const rowById = new Map(rowRecords.map((r) => [r.id, r]))

    let deletedCount = 0
    let restoredCount = 0
    const rolledBackRowIds: string[] = []
    const skippedOrConflicted: RollbackPreviewItem[] = []

    for (const item of preview.rows) {
      if (item.action === 'CONFLICT' || item.action === 'SKIPPED') {
        skippedOrConflicted.push(item)
        await tx.importJobRow.update({
          where: { institutionId_id: { institutionId, id: item.rowId } },
          data: { errorMessage: `Rollback ${item.action.toLowerCase()}: ${item.reason}` },
        })
        continue
      }

      if (!item.targetModel || !item.targetRecordId) continue
      const delegate = getDelegate(item.targetModel, txDb)
      if (!delegate) continue

      const rowRec = rowById.get(item.rowId)
      const fresh = await snapshotTargetRecord(institutionId, item.targetModel, item.targetRecordId, txDb)
      if (!fresh) {
        skippedOrConflicted.push({ ...item, action: 'SKIPPED', reason: 'Target record deleted before rollback.' })
        continue
      }
      const freshUpdatedAt =
        fresh.updatedAt instanceof Date
          ? fresh.updatedAt.getTime()
          : typeof fresh.updatedAt === 'string'
            ? new Date(fresh.updatedAt).getTime()
            : 0
      if (rowRec && freshUpdatedAt > rowRec.updatedAt.getTime()) {
        const conflictItem: RollbackPreviewItem = {
          ...item,
          action: 'CONFLICT',
          reason: 'Record was modified between rollback preview and execution.',
        }
        skippedOrConflicted.push(conflictItem)
        await tx.importJobRow.update({
          where: { institutionId_id: { institutionId, id: item.rowId } },
          data: { errorMessage: `Rollback conflict: ${conflictItem.reason}` },
        })
        continue
      }

      if (item.action === 'WILL_DELETE') {
        const blockIdentityDelete =
          process.env.NODE_ENV === 'production' ||
          process.env.ATTAINLY_ENV === 'production' ||
          process.env.ATTAINLY_ALLOW_DESTRUCTIVE_IDENTITY_ROLLBACK === 'false'
        if (blockIdentityDelete && (item.targetModel === 'StudentProfile' || item.targetModel === 'FacultyProfile')) {
          const conflictItem: RollbackPreviewItem = {
            ...item,
            action: 'CONFLICT',
            reason: 'Destructive identity rollback is disabled server-side in controlled/production mode.',
          }
          skippedOrConflicted.push(conflictItem)
          continue
        }
        const freshVersion = typeof fresh.version === 'number' ? fresh.version : 1
        if (freshVersion > 1) {
          skippedOrConflicted.push({
            ...item,
            action: 'CONFLICT',
            reason: `Record version incremented to v${freshVersion} between preview and execution.`,
          })
          continue
        }
        const depReason = await hasDependentReferences(institutionId, item.targetModel, item.targetRecordId, txDb)
        if (depReason) {
          skippedOrConflicted.push({
            ...item,
            action: 'CONFLICT',
            reason: depReason,
          })
          continue
        }
        const deleteWhere: Record<string, unknown> = { institutionId, id: item.targetRecordId }
        if (fresh.updatedAt) {
          deleteWhere.updatedAt =
            fresh.updatedAt instanceof Date ? fresh.updatedAt : new Date(String(fresh.updatedAt))
        }
        const deleted = await delegate.deleteMany({ where: deleteWhere })
        if (deleted.count === 0) {
          skippedOrConflicted.push({
            ...item,
            action: 'CONFLICT',
            reason: 'Concurrent modification detected during atomic conditional delete.',
          })
          continue
        }
        deletedCount += 1
        rolledBackRowIds.push(item.rowId)
      } else if (item.action === 'WILL_RESTORE') {
        const before = rowRec?.beforeSnapshotJson
        if (before && typeof before === 'object' && !Array.isArray(before)) {
          const restoreData = sanitizeRestoreData(before as Record<string, unknown>)
          const condWhere: Record<string, unknown> = { institutionId, id: item.targetRecordId }
          if (fresh.updatedAt) {
            condWhere.updatedAt =
              fresh.updatedAt instanceof Date ? fresh.updatedAt : new Date(String(fresh.updatedAt))
          }
          const updated = await delegate.updateMany({
            where: condWhere,
            data: restoreData,
          })
          if (updated.count === 0) {
            skippedOrConflicted.push({
              ...item,
              action: 'CONFLICT',
              reason: 'Concurrent modification detected during atomic conditional rollback.',
            })
            continue
          }
          restoredCount += 1
          rolledBackRowIds.push(item.rowId)
        }
      }
    }

    if (rolledBackRowIds.length > 0) {
      await tx.importJobRow.updateMany({
        where: { institutionId, importJobId: input.jobId, id: { in: rolledBackRowIds } },
        data: { status: 'ROLLED_BACK' },
      })
    }

    const updatedJob = await tx.importJob.update({
      where: { institutionId_id: { institutionId, id: input.jobId } },
      data: {
        status: 'ROLLED_BACK',
        rolledBackAt: new Date(),
        ...(skippedOrConflicted.length > 0
          ? { errorMessage: `Partial rollback: ${skippedOrConflicted.length} row(s) skipped/conflicted and preserved.` }
          : {}),
      },
    })

    return {
      job: updatedJob,
      rolledBackCount: deletedCount + restoredCount,
      deletedCount,
      restoredCount,
      skippedOrConflictedCount: skippedOrConflicted.length,
      conflicts: skippedOrConflicted,
    }
  })

  invalidateInstitutionOverviewCache(institutionId)
  return result
}
