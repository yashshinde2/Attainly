import { NextResponse, type NextRequest } from 'next/server'
import { isAuthorizedCronRequest } from '@/lib/server/cron-auth'
import { apiErrorResponse } from '@/lib/server/api-error'
import { prisma } from '@/lib/server/db'
import {
  buildMaintenanceHeaders,
  isMaintenanceModeEnabled,
  MAINTENANCE_FULL_MESSAGE,
  MAINTENANCE_RETRY_AFTER_SECONDS,
} from '@/lib/maintenance-mode'
import { runDurableRemindersForInstitution } from '@/lib/server/services/admin-action-center'
import {
  claimNextQueuedExportJob,
  cleanupExpiredExportOutputs,
  processExportJob,
} from '@/lib/server/services/export-jobs'
import { claimNextQueuedImportJob, processImportJob } from '@/lib/server/services/import-center'

export const maxDuration = 60

const SESSION_RETENTION_MS = 7 * 24 * 60 * 60 * 1000
const MAX_JOBS_PER_SWEEP = 5

async function handleMaintenance(request: NextRequest) {
  if (isMaintenanceModeEnabled()) {
    return NextResponse.json(
      {
        error: MAINTENANCE_FULL_MESSAGE,
        maintenance: true,
        retryAfterSeconds: MAINTENANCE_RETRY_AFTER_SECONDS,
      },
      { status: 503, headers: buildMaintenanceHeaders() },
    )
  }

  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const now = new Date()
    const cutoff = new Date(now.getTime() - SESSION_RETENTION_MS)

    // 1. Stuck export job sweep + expired export cleanup
    const expiredExportOutputsCleaned = await cleanupExpiredExportOutputs().catch(() => 0)
    let exportJobsProcessed = 0
    for (let i = 0; i < MAX_JOBS_PER_SWEEP; i++) {
      const claimed = await claimNextQueuedExportJob()
      if (!claimed) break
      await processExportJob({ institutionId: claimed.institutionId, id: claimed.id })
      exportJobsProcessed += 1
    }

    // 2. Stuck import job sweep
    let importJobsProcessed = 0
    for (let i = 0; i < MAX_JOBS_PER_SWEEP; i++) {
      const claimed = await claimNextQueuedImportJob()
      if (!claimed) break
      await processImportJob({ institutionId: claimed.institutionId, id: claimed.id })
      importJobsProcessed += 1
    }

    // 3. Durable reminders for all institutions
    const institutions = await prisma.institution.findMany({ select: { id: true } })
    let remindersDispatched = 0
    for (const inst of institutions) {
      const res = await runDurableRemindersForInstitution(inst.id)
      remindersDispatched += res.remindersDispatched
    }

    // 4. Prune expired or revoked AuthSession rows older than 7 days
    const prunedSessions = await prisma.authSession.deleteMany({
      where: {
        OR: [
          { expiresAt: { lt: cutoff } },
          { AND: [{ revokedAt: { not: null } }, { revokedAt: { lt: cutoff } }] },
        ],
      },
    })

    // 5. Prune RateLimitBucket rows past resetAt
    const prunedRateLimits = await prisma.rateLimitBucket.deleteMany({
      where: { resetAt: { lt: now } },
    })

    return NextResponse.json(
      {
        ok: true,
        expiredExportOutputsCleaned,
        exportJobsProcessed,
        importJobsProcessed,
        institutionsChecked: institutions.length,
        remindersDispatched,
        prunedAuthSessions: prunedSessions.count,
        prunedRateLimitBuckets: prunedRateLimits.count,
        timestamp: now.toISOString(),
      },
      { status: 200 },
    )
  } catch (error) {
    return apiErrorResponse(error, 'Maintenance run failed.')
  }
}

export async function GET(request: NextRequest) {
  return handleMaintenance(request)
}

export async function POST(request: NextRequest) {
  return handleMaintenance(request)
}
