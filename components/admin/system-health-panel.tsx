'use client'

import { useActionState } from 'react'
import { Activity, AlertTriangle, CheckCircle2, Database, RefreshCw, ShieldAlert } from 'lucide-react'
import {
  retryFailedExportJobAction,
  type SystemHealthActionState,
} from '@/app/actions/system-health'
import type {
  AdminSystemHealthResult,
  HealthSeverity,
  RecentJobFailure,
} from '@/lib/server/services/system-health'
import { formatInstitutionTimestamp } from '@/lib/date-time'

const initialState: SystemHealthActionState = { status: 'idle', message: '' }

const SEVERITY_BADGE: Record<HealthSeverity, string> = {
  healthy: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  warning: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
  critical: 'bg-destructive/15 text-destructive',
}

function FailureRow({ job }: { job: RecentJobFailure }) {
  const [state, action, pending] = useActionState(retryFailedExportJobAction, initialState)

  return (
    <tr className="hover:bg-muted/20">
      <td className="px-3 py-2.5">
        <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-semibold text-secondary-foreground">
          {job.queue}
        </span>
        <div className="mt-0.5 font-medium text-foreground">{job.jobType.replace(/_/g, ' ')}</div>
      </td>
      <td className="px-3 py-2.5 text-muted-foreground">
        <div>{job.summary}</div>
        <div className="mt-0.5 text-[11px]">
          Attempt {job.attemptCount}/{job.maxAttempts} · {formatInstitutionTimestamp(job.updatedAt, { includeTime: true })}
        </div>
        {state.status !== 'idle' && (
          <div className={`mt-1 text-[11px] font-medium ${state.status === 'error' ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-300'}`}>
            {state.message}
          </div>
        )}
      </td>
      <td className="px-3 py-2.5 text-right">
        {job.queue === 'EXPORT' && job.canRetry && state.status !== 'success' ? (
          <form action={action}>
            <input type="hidden" name="jobId" value={job.id} />
            <button
              type="submit"
              disabled={pending}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-[11px] font-semibold hover:bg-muted disabled:opacity-50"
            >
              <RefreshCw size={11} /> {pending ? 'Queuing…' : 'Retry'}
            </button>
          </form>
        ) : (
          <span className="text-[11px] text-muted-foreground">
            {state.status === 'success' ? 'Queued' : job.attemptCount >= job.maxAttempts ? 'Retry limit reached' : 'Review in center'}
          </span>
        )}
      </td>
    </tr>
  )
}

export function SystemHealthPanel({ health }: { health: AdminSystemHealthResult }) {
  return (
    <section className="space-y-4 rounded-[20px] border border-border bg-card p-5" aria-label="System Health Center">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {health.overallSeverity === 'critical' ? (
            <ShieldAlert size={18} className="text-destructive" />
          ) : health.overallSeverity === 'warning' ? (
            <AlertTriangle size={18} className="text-amber-600" />
          ) : (
            <CheckCircle2 size={18} className="text-emerald-600" />
          )}
          <div>
            <h2 className="text-sm font-semibold text-foreground">System Health Center</h2>
            <p className="text-xs text-muted-foreground">
              Administrator-only operational snapshot (no secrets, connection strings, or personal records).
            </p>
          </div>
        </div>
        <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase ${SEVERITY_BADGE[health.overallSeverity]}`}>
          {health.overallSeverity}
        </span>
      </div>

      {/* Core Metric Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-border bg-muted/20 p-3 text-xs">
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <Database size={13} /> Database Connectivity
          </div>
          <div className="mt-1 text-base font-semibold text-foreground capitalize">
            {health.database.status}
          </div>
          <div className="text-[11px] text-muted-foreground">Ping: {health.database.latencyMs} ms</div>
        </div>

        <div className="rounded-xl border border-border bg-muted/20 p-3 text-xs">
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <Activity size={13} /> Export Queue
          </div>
          <div className="mt-1 text-base font-semibold text-foreground">
            {health.exportQueue.queued} queued · {health.exportQueue.processing} active
          </div>
          <div className="text-[11px] text-muted-foreground">
            {health.exportQueue.failed} failed · {health.exportQueue.staleLeases} stale lease(s)
          </div>
        </div>

        <div className="rounded-xl border border-border bg-muted/20 p-3 text-xs">
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <Activity size={13} /> Import Queue
          </div>
          <div className="mt-1 text-base font-semibold text-foreground">
            {health.importQueue.queued} queued · {health.importQueue.processing} active
          </div>
          <div className="text-[11px] text-muted-foreground">
            {health.importQueue.failed + health.importQueue.partiallyFailed} failed/partial · {health.importQueue.staleLeases} stale
          </div>
        </div>

        <div className="rounded-xl border border-border bg-muted/20 p-3 text-xs">
          <div className="text-muted-foreground">Last Completed Job</div>
          <div className="mt-1 text-sm font-semibold text-foreground">
            {health.exportQueue.lastCompletedAt
              ? formatInstitutionTimestamp(health.exportQueue.lastCompletedAt, { includeTime: true })
              : 'No completed exports'}
          </div>
          <div className="text-[11px] text-muted-foreground">
            Data integrity issues: {health.dataQuality.totalIssues}
          </div>
        </div>
      </div>

      {/* Guidance */}
      <div className="space-y-1.5">
        {health.guidance.map((g, i) => (
          <div
            key={i}
            className={`rounded-lg px-3 py-2 text-xs ${
              g.severity === 'critical'
                ? 'bg-destructive/10 text-destructive'
                : g.severity === 'warning'
                  ? 'bg-amber-500/10 text-amber-900 dark:text-amber-200'
                  : 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
            }`}
          >
            {g.message}
          </div>
        ))}
      </div>

      {/* Recent Failures */}
      {health.recentFailures.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-border">
          <div className="border-b border-border bg-muted/30 px-3 py-2 text-xs font-semibold text-foreground">
            Recent Operational Failures (Redacted)
          </div>
          <table className="w-full min-w-[600px] text-left text-xs">
            <tbody className="divide-y divide-border">
              {health.recentFailures.map((job) => (
                <FailureRow key={`${job.queue}-${job.id}`} job={job} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
