import 'server-only'
import { prisma } from '@/lib/server/db'
import { ClientError } from '../api-error'
import { requirePermission, type AuthenticatedPrincipal } from '../authorization'
import { resolveDepartmentScope } from './admin-command'
import { runDataIntegrityAudit } from './data-integrity'

export type HealthSeverity = 'healthy' | 'warning' | 'critical'

export interface QueueHealthSummary {
  queued: number
  processing: number
  completed: number
  failed: number
  partiallyFailed: number
  cancelled: number
  staleLeases: number
  lastCompletedAt: string | null
  lastHeartbeatAt: string | null
}

export interface RecentJobFailure {
  id: string
  queue: 'EXPORT' | 'IMPORT'
  jobType: string
  status: string
  attemptCount: number
  maxAttempts: number
  canRetry: boolean
  updatedAt: string
  summary: string
}

export interface AdminSystemHealthResult {
  generatedAtIso: string
  overallSeverity: HealthSeverity
  queuesAvailable: boolean
  database: {
    status: 'connected' | 'unreachable'
    latencyMs: number
  }
  exportQueue: QueueHealthSummary
  importQueue: QueueHealthSummary
  dataQuality: {
    totalIssues: number
    healthy: boolean
    delegationChecksAvailable: boolean
    studentsMissingDepartment: number
    facultyMissingDepartment: number
    duplicateNormalizedEmails: number
    invalidAccessGrantWindows: number | null
  }
  recentFailures: RecentJobFailure[]
  guidance: Array<{ severity: HealthSeverity; message: string }>
}

/**
 * Strips URLs, credential-like patterns, emails, and long stack traces from job errors
 * before displaying them in the admin System Health Center.
 */
export function redactOperationalErrorMessage(raw: string | null | undefined): string {
  if (!raw || !raw.trim()) return 'Job failed without a recorded summary.'
  const firstLine = raw.trim().split(/\r?\n/)[0] ?? ''
  const redacted = firstLine
    .replace(/postgres(ql)?:\/\/\S+/gi, '[redacted-db-url]')
    .replace(/https?:\/\/\S+/gi, '[redacted-url]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
    .replace(/(password|secret|token|key|bearer)\s*[:=]\s*\S+/gi, '$1=[redacted]')
  return redacted.length > 180 ? `${redacted.slice(0, 177)}…` : redacted
}

export async function getAdminSystemHealth(
  principal: AuthenticatedPrincipal,
  precomputedIntegrity?: Awaited<ReturnType<typeof runDataIntegrityAudit>>,
): Promise<AdminSystemHealthResult> {
  requirePermission(principal, 'user:manage')
  const allowedDepts = await resolveDepartmentScope(principal)
  if (allowedDepts !== null) {
    throw new ClientError(
      'Institution-wide administrator access is required to view system health.',
      403,
    )
  }

  const { institutionId } = principal
  const t0 = performance.now()
  let dbStatus: 'connected' | 'unreachable' = 'connected'
  let dbLatencyMs = 0

  try {
    await prisma.$queryRaw`SELECT 1`
    dbLatencyMs = Math.round((performance.now() - t0) * 100) / 100
  } catch {
    dbStatus = 'unreachable'
    dbLatencyMs = Math.round((performance.now() - t0) * 100) / 100
    const emptyQueue: QueueHealthSummary = {
      queued: 0,
      processing: 0,
      completed: 0,
      failed: 0,
      partiallyFailed: 0,
      cancelled: 0,
      staleLeases: 0,
      lastCompletedAt: null,
      lastHeartbeatAt: null,
    }
    return {
      generatedAtIso: new Date().toISOString(),
      overallSeverity: 'critical',
      queuesAvailable: false,
      database: { status: 'unreachable', latencyMs: dbLatencyMs },
      exportQueue: emptyQueue,
      importQueue: emptyQueue,
      dataQuality: {
        totalIssues: 0,
        healthy: false,
        delegationChecksAvailable: false,
        studentsMissingDepartment: 0,
        facultyMissingDepartment: 0,
        duplicateNormalizedEmails: 0,
        invalidAccessGrantWindows: null,
      },
      recentFailures: [],
      guidance: [
        {
          severity: 'critical',
          message:
            'Database connectivity check failed. Queue and integrity metrics are unavailable until connectivity is restored.',
        },
      ],
    }
  }

  const [exportRows, importRows, failedExports, failedImports, integrity] = await Promise.all([
    prisma.$queryRaw<
      Array<{
        queued: number
        processing: number
        completed: number
        failed: number
        cancelled: number
        stale_leases: number
        last_completed_at: Date | null
        last_heartbeat_at: Date | null
      }>
    >`
      SELECT
        COUNT(*) FILTER (WHERE status = 'QUEUED')::int AS queued,
        COUNT(*) FILTER (WHERE status = 'PROCESSING')::int AS processing,
        COUNT(*) FILTER (WHERE status = 'COMPLETED')::int AS completed,
        COUNT(*) FILTER (WHERE status = 'FAILED')::int AS failed,
        COUNT(*) FILTER (WHERE status = 'CANCELLED')::int AS cancelled,
        COUNT(*) FILTER (WHERE status = 'PROCESSING' AND "leaseExpiresAt" IS NOT NULL AND "leaseExpiresAt" < NOW())::int AS stale_leases,
        MAX("completedAt") AS last_completed_at,
        MAX("heartbeatAt") AS last_heartbeat_at
      FROM "ExportJob"
      WHERE institution_id = ${institutionId}
    `,
    prisma.$queryRaw<
      Array<{
        queued: number
        processing: number
        completed: number
        failed: number
        partially_failed: number
        cancelled: number
        stale_leases: number
        last_completed_at: Date | null
        last_heartbeat_at: Date | null
      }>
    >`
      SELECT
        COUNT(*) FILTER (WHERE status = 'QUEUED')::int AS queued,
        COUNT(*) FILTER (WHERE status = 'PROCESSING')::int AS processing,
        COUNT(*) FILTER (WHERE status = 'COMPLETED')::int AS completed,
        COUNT(*) FILTER (WHERE status = 'FAILED')::int AS failed,
        COUNT(*) FILTER (WHERE status = 'PARTIALLY_FAILED')::int AS partially_failed,
        COUNT(*) FILTER (WHERE status = 'CANCELLED')::int AS cancelled,
        COUNT(*) FILTER (WHERE status = 'PROCESSING' AND "leaseExpiresAt" IS NOT NULL AND "leaseExpiresAt" < NOW())::int AS stale_leases,
        MAX("completedAt") AS last_completed_at,
        MAX("heartbeatAt") AS last_heartbeat_at
      FROM "ImportJob"
      WHERE institution_id = ${institutionId}
    `,
    prisma.exportJob.findMany({
      where: { institutionId, status: 'FAILED' },
      orderBy: { updatedAt: 'desc' },
      take: 5,
      select: {
        id: true,
        jobType: true,
        status: true,
        attemptCount: true,
        maxAttempts: true,
        updatedAt: true,
        errorMessage: true,
      },
    }),
    prisma.importJob.findMany({
      where: { institutionId, status: { in: ['FAILED', 'PARTIALLY_FAILED'] } },
      orderBy: { updatedAt: 'desc' },
      take: 5,
      select: {
        id: true,
        importType: true,
        status: true,
        attemptCount: true,
        maxAttempts: true,
        updatedAt: true,
        errorMessage: true,
      },
    }),
    precomputedIntegrity ? Promise.resolve(precomputedIntegrity) : runDataIntegrityAudit(principal),
  ])

  const exp = exportRows[0]
  const imp = importRows[0]

  const exportQueue: QueueHealthSummary = {
    queued: exp?.queued ?? 0,
    processing: exp?.processing ?? 0,
    completed: exp?.completed ?? 0,
    failed: exp?.failed ?? 0,
    partiallyFailed: 0,
    cancelled: exp?.cancelled ?? 0,
    staleLeases: exp?.stale_leases ?? 0,
    lastCompletedAt: exp?.last_completed_at ? new Date(exp.last_completed_at).toISOString() : null,
    lastHeartbeatAt: exp?.last_heartbeat_at ? new Date(exp.last_heartbeat_at).toISOString() : null,
  }

  const importQueue: QueueHealthSummary = {
    queued: imp?.queued ?? 0,
    processing: imp?.processing ?? 0,
    completed: imp?.completed ?? 0,
    failed: imp?.failed ?? 0,
    partiallyFailed: imp?.partially_failed ?? 0,
    cancelled: imp?.cancelled ?? 0,
    staleLeases: imp?.stale_leases ?? 0,
    lastCompletedAt: imp?.last_completed_at ? new Date(imp.last_completed_at).toISOString() : null,
    lastHeartbeatAt: imp?.last_heartbeat_at ? new Date(imp.last_heartbeat_at).toISOString() : null,
  }

  const totalDataQualityIssues = Object.values(integrity.checks).reduce<number>(
    (sum, n) => sum + (n ?? 0),
    0,
  )

  const recentFailures: RecentJobFailure[] = [
    ...failedExports.map((j) => ({
      id: j.id,
      queue: 'EXPORT' as const,
      jobType: j.jobType,
      status: j.status,
      attemptCount: j.attemptCount,
      maxAttempts: j.maxAttempts,
      canRetry: j.attemptCount < j.maxAttempts,
      updatedAt: j.updatedAt.toISOString(),
      summary: redactOperationalErrorMessage(j.errorMessage),
    })),
    ...failedImports.map((j) => ({
      id: j.id,
      queue: 'IMPORT' as const,
      jobType: j.importType,
      status: j.status,
      attemptCount: j.attemptCount,
      maxAttempts: j.maxAttempts,
      canRetry: false,
      updatedAt: j.updatedAt.toISOString(),
      summary: redactOperationalErrorMessage(j.errorMessage),
    })),
  ]
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
    .slice(0, 8)

  const guidance: Array<{ severity: HealthSeverity; message: string }> = []
  if (exportQueue.staleLeases > 0 || importQueue.staleLeases > 0) {
    guidance.push({
      severity: 'critical',
      message: `${exportQueue.staleLeases + importQueue.staleLeases} background job(s) have expired worker leases. Trigger or inspect the background worker to reclaim stalled jobs.`,
    })
  }
  if (exportQueue.failed > 0) {
    guidance.push({
      severity: 'warning',
      message: `${exportQueue.failed} export job(s) failed. Eligible jobs below their retry limit can be safely re-queued.`,
    })
  }
  if (importQueue.failed > 0 || importQueue.partiallyFailed > 0) {
    guidance.push({
      severity: 'warning',
      message: `${importQueue.failed + importQueue.partiallyFailed} import job(s) need review in the Import Center.`,
    })
  }
  if (totalDataQualityIssues > 0) {
    guidance.push({
      severity: 'warning',
      message: `${totalDataQualityIssues} data integrity issue(s) detected. Review the Institutional Data Integrity panel below.`,
    })
  }
  if (guidance.length === 0) {
    guidance.push({
      severity: 'healthy',
      message: 'All database, background job, and data integrity indicators are healthy.',
    })
  }

  const overallSeverity: HealthSeverity = guidance.some((g) => g.severity === 'critical')
    ? 'critical'
    : guidance.some((g) => g.severity === 'warning')
      ? 'warning'
      : 'healthy'

  return {
    generatedAtIso: new Date().toISOString(),
    overallSeverity,
    queuesAvailable: true,
    database: {
      status: dbStatus,
      latencyMs: dbLatencyMs,
    },
    exportQueue,
    importQueue,
    dataQuality: {
      totalIssues: totalDataQualityIssues,
      healthy: integrity.healthy,
      delegationChecksAvailable: integrity.delegationChecksAvailable,
      studentsMissingDepartment: integrity.checks.studentsMissingDepartment,
      facultyMissingDepartment: integrity.checks.facultyMissingDepartment,
      duplicateNormalizedEmails: integrity.checks.duplicateNormalizedEmails,
      invalidAccessGrantWindows: integrity.checks.invalidAccessGrantWindows,
    },
    recentFailures,
    guidance,
  }
}

/**
 * Safely re-queues a FAILED export job within the caller's institution
 * when attemptCount < maxAttempts. Refuses to alter completed/running/exhausted jobs.
 */
export async function requeueFailedExportJob(input: {
  principal: AuthenticatedPrincipal
  jobId: string
}): Promise<{ jobId: string; status: 'QUEUED' }> {
  requirePermission(input.principal, 'user:manage')
  const allowedDepts = await resolveDepartmentScope(input.principal)
  if (allowedDepts !== null) {
    throw new ClientError(
      'Institution-wide administrator access is required to retry export jobs.',
      403,
    )
  }

  const { institutionId } = input.principal
  const job = await prisma.exportJob.findFirst({
    where: { institutionId, id: input.jobId },
    select: { id: true, status: true, attemptCount: true, maxAttempts: true },
  })
  if (!job) {
    throw new ClientError('Export job not found in this institution.', 404)
  }
  if (job.status !== 'FAILED') {
    throw new ClientError('Only failed export jobs can be re-queued.', 409)
  }
  if (job.attemptCount >= job.maxAttempts) {
    throw new ClientError('This export job has reached its maximum retry limit.', 409)
  }

  const updated = await prisma.exportJob.updateMany({
    where: {
      institutionId,
      id: job.id,
      status: 'FAILED',
      attemptCount: job.attemptCount,
    },
    data: {
      status: 'QUEUED',
      workerId: null,
      leaseExpiresAt: null,
      heartbeatAt: null,
      errorMessage: null,
    },
  })
  if (updated.count !== 1) {
    throw new ClientError('Export job state changed concurrently. Refresh and try again.', 409)
  }
  return { jobId: job.id, status: 'QUEUED' }
}
