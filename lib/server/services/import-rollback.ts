import 'server-only'
import { prisma } from '@/lib/server/db'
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
function getDelegate(targetModel: string): any | null {
  switch (targetModel) {
    case 'StudentProfile':
      return prisma.studentProfile
    case 'FacultyProfile':
      return prisma.facultyProfile
    case 'StudentEducation':
      return prisma.studentEducation
    case 'StudentSemesterRecord':
      return prisma.studentSemesterRecord
    case 'ACHIEVEMENT':
      return prisma.achievement
    case 'CERTIFICATION':
      return prisma.studentCertification
    case 'StudentProject':
      return prisma.studentProject
    case 'INTERNSHIP':
      return prisma.studentInternship
    case 'PLACEMENT_OFFER':
      return prisma.studentPlacementOffer
    case 'GRADUATE_OUTCOME':
      return prisma.studentGraduateOutcome
    case 'FacultyEducation':
      return prisma.facultyEducation
    case 'FacultyExperience':
      return prisma.facultyExperience
    case 'FACULTY_FDP':
      return prisma.facultyDevelopmentProgram
    case 'CANONICAL_PUBLICATION':
      return prisma.canonicalPublication
    case 'PATENT':
      return prisma.studentPatent
    case 'FACULTY_PATENT':
      return prisma.facultyPatent
    case 'FACULTY_CONSULTANCY':
      return prisma.facultyConsultancy
    case 'FACULTY_CONTRIBUTION':
      return prisma.facultyContribution
    case 'FacultyTeachingLoad':
      return prisma.facultyTeachingLoad
    default:
      return null
  }
}

export async function snapshotTargetRecord(
  institutionId: string,
  targetModel: string,
  targetRecordId: string,
): Promise<Record<string, unknown> | null> {
  const delegate = getDelegate(targetModel)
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
): Promise<string | null> {
  if (targetModel === 'StudentProfile') {
    const [ach, sem, cert, offer, evt] = await Promise.all([
      prisma.achievement.count({ where: { institutionId, studentProfileId: targetRecordId } }),
      prisma.studentSemesterRecord.count({ where: { institutionId, studentProfileId: targetRecordId } }),
      prisma.studentCertification.count({ where: { institutionId, studentProfileId: targetRecordId } }),
      prisma.studentPlacementOffer.count({ where: { institutionId, studentProfileId: targetRecordId } }),
      prisma.studentLifecycleEvent.count({ where: { institutionId, studentProfileId: targetRecordId } }),
    ])
    const total = ach + sem + cert + offer + evt
    if (total > 0) {
      return `Student profile has ${total} dependent academic/activity/lifecycle record(s).`
    }
  } else if (targetModel === 'FacultyProfile') {
    const [fdp, grant, pat, cons, evt] = await Promise.all([
      prisma.facultyDevelopmentProgram.count({ where: { institutionId, facultyProfileId: targetRecordId } }),
      prisma.facultyResearchGrant.count({ where: { institutionId, facultyProfileId: targetRecordId } }),
      prisma.facultyPatent.count({ where: { institutionId, facultyProfileId: targetRecordId } }),
      prisma.facultyConsultancy.count({ where: { institutionId, facultyProfileId: targetRecordId } }),
      prisma.facultyLifecycleEvent.count({ where: { institutionId, facultyProfileId: targetRecordId } }),
    ])
    const total = fdp + grant + pat + cons + evt
    if (total > 0) {
      return `Faculty profile has ${total} dependent development/research/lifecycle record(s).`
    }
  } else if (targetModel === 'CANONICAL_PUBLICATION') {
    const authors = await prisma.publicationContributor.count({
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

    if (currentUpdatedAt > rowExecutedAt + 2000) {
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
  const { institutionId } = input.principal
  const preview = await previewImportRollback(input)

  const rowRecords = await prisma.importJobRow.findMany({
    where: {
      institutionId,
      importJobId: input.jobId,
      id: { in: preview.rows.map((r) => r.rowId) },
    },
    select: { id: true, beforeSnapshotJson: true },
  })
  const snapshotByRowId = new Map(rowRecords.map((r) => [r.id, r.beforeSnapshotJson]))

  let deletedCount = 0
  let restoredCount = 0
  const rolledBackRowIds: string[] = []
  const skippedOrConflicted: RollbackPreviewItem[] = []

  for (const item of preview.rows) {
    if (item.action === 'CONFLICT' || item.action === 'SKIPPED') {
      skippedOrConflicted.push(item)
      await prisma.importJobRow.update({
        where: { institutionId_id: { institutionId, id: item.rowId } },
        data: { errorMessage: `Rollback ${item.action.toLowerCase()}: ${item.reason}` },
      })
      continue
    }

    if (!item.targetModel || !item.targetRecordId) continue
    const delegate = getDelegate(item.targetModel)
    if (!delegate) continue

    if (item.action === 'WILL_DELETE') {
      await delegate.deleteMany({
        where: { institutionId, id: item.targetRecordId },
      })
      deletedCount += 1
      rolledBackRowIds.push(item.rowId)
    } else if (item.action === 'WILL_RESTORE') {
      const before = snapshotByRowId.get(item.rowId)
      if (before && typeof before === 'object' && !Array.isArray(before)) {
        const restoreData = sanitizeRestoreData(before as Record<string, unknown>)
        await delegate.update({
          where: { institutionId_id: { institutionId, id: item.targetRecordId } },
          data: restoreData,
        })
        restoredCount += 1
        rolledBackRowIds.push(item.rowId)
      }
    }
  }

  if (rolledBackRowIds.length > 0) {
    await prisma.importJobRow.updateMany({
      where: { institutionId, importJobId: input.jobId, id: { in: rolledBackRowIds } },
      data: { status: 'ROLLED_BACK' },
    })
  }

  invalidateInstitutionOverviewCache(institutionId)

  const updatedJob = await prisma.importJob.update({
    where: { institutionId_id: { institutionId, id: input.jobId } },
    data: { status: 'ROLLED_BACK', rolledBackAt: new Date() },
  })

  return {
    job: updatedJob,
    rolledBackCount: deletedCount + restoredCount,
    deletedCount,
    restoredCount,
    skippedOrConflictedCount: skippedOrConflicted.length,
    conflicts: skippedOrConflicted,
  }
}
