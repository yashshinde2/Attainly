'use client'

import { useActionState, useState } from 'react'
import { AlertTriangle, CheckCircle2, ShieldCheck } from 'lucide-react'
import {
  assignMissingDepartmentAction,
  type DataIntegrityActionState,
} from '@/app/actions/data-integrity'
import type {
  DataIntegrityAuditResult,
  MissingDepartmentProfile,
} from '@/lib/server/services/data-integrity'

const initialState: DataIntegrityActionState = { status: 'idle', message: '' }

function MissingDepartmentRow({
  profile,
  departments,
}: {
  profile: MissingDepartmentProfile
  departments: Array<{ id: string; code: string; name: string }>
}) {
  const [state, action, pending] = useActionState(assignMissingDepartmentAction, initialState)
  const [deptId, setDeptId] = useState('')
  const [reason, setReason] = useState('')
  const [confirming, setConfirming] = useState(false)

  const selectedDept = departments.find((d) => d.id === deptId)

  if (state.status === 'success') {
    return (
      <tr className="bg-emerald-500/5">
        <td colSpan={4} className="px-3 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <CheckCircle2 size={13} /> {profile.name}: {state.message}
          </span>
        </td>
      </tr>
    )
  }

  return (
    <tr className="align-top hover:bg-muted/20">
      <td className="px-3 py-2.5">
        <div className="font-medium text-foreground">{profile.name}</div>
        <div className="text-[11px] text-muted-foreground">{profile.email}</div>
      </td>
      <td className="px-3 py-2.5">
        <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-semibold text-secondary-foreground">
          {profile.profileType}
        </span>
        {profile.identifier && (
          <div className="mt-0.5 text-[11px] text-muted-foreground">{profile.identifier}</div>
        )}
      </td>
      <td className="px-3 py-2.5" colSpan={2}>
        <form action={action} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="profileType" value={profile.profileType} />
          <input type="hidden" name="profileId" value={profile.profileId} />
          <select
            name="departmentId"
            aria-label={`Select department for ${profile.name}`}
            value={deptId}
            onChange={(e) => {
              setDeptId(e.target.value)
              setConfirming(false)
            }}
            required
            className="min-h-[36px] rounded-lg border border-input bg-background px-2.5 text-xs"
          >
            <option value="">Select department…</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.code} — {d.name}
              </option>
            ))}
          </select>
          <input
            type="text"
            name="reason"
            aria-label={`Reason for assigning department to ${profile.name}`}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value)
              setConfirming(false)
            }}
            required
            minLength={4}
            placeholder="Reason / source record…"
            className="min-h-[36px] min-w-[180px] flex-1 rounded-lg border border-input bg-background px-2.5 text-xs"
          />
          {!confirming ? (
            <button
              type="button"
              disabled={!deptId || reason.trim().length < 4}
              onClick={() => setConfirming(true)}
              className="min-h-[36px] rounded-lg border border-border bg-background px-3 text-xs font-semibold hover:bg-muted disabled:opacity-50"
            >
              Review &amp; Assign
            </button>
          ) : (
            <div className="inline-flex items-center gap-1.5">
              <button
                type="submit"
                disabled={pending}
                className="min-h-[36px] rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
              >
                {pending ? 'Saving…' : `Confirm ${selectedDept?.code ?? ''}`}
              </button>
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="min-h-[36px] rounded-lg border border-border px-2.5 text-xs hover:bg-muted"
              >
                Cancel
              </button>
            </div>
          )}
        </form>
        {state.status === 'error' && (
          <p className="mt-1 text-[11px] text-destructive">{state.message}</p>
        )}
      </td>
    </tr>
  )
}

export function DataIntegrityPanel({
  audit,
  departments,
}: {
  audit: DataIntegrityAuditResult
  departments: Array<{ id: string; code: string; name: string }>
}) {
  const checkRows: Array<{ label: string; count: number | null }> = [
    { label: 'Students missing department', count: audit.checks.studentsMissingDepartment },
    { label: 'Faculty missing department', count: audit.checks.facultyMissingDepartment },
    { label: 'Duplicate normalized emails', count: audit.checks.duplicateNormalizedEmails },
    { label: 'Cancelled registrations with confirmedAt', count: audit.checks.cancelledRegistrationsWithConfirmedAt },
    { label: 'Confirmed registrations without attendance', count: audit.checks.confirmedRegistrationsWithoutAttendance },
    { label: 'Duplicate publication contributors', count: audit.checks.duplicatePublicationContributors },
    { label: 'Invalid access grant windows', count: audit.checks.invalidAccessGrantWindows },
    { label: 'Self-replaced access grants', count: audit.checks.selfReplacedAccessGrants },
  ]

  return (
    <section className="space-y-4 rounded-[20px] border border-border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {audit.healthy ? (
            <ShieldCheck size={18} className="text-emerald-600" />
          ) : (
            <AlertTriangle size={18} className="text-amber-600" />
          )}
          <div>
            <h2 className="text-sm font-semibold text-foreground">Institutional Data Integrity Checks</h2>
            <p className="text-xs text-muted-foreground">
              Read-only consistency scan for your institution. Profiles missing a department require explicit confirmation before assignment.
            </p>
          </div>
        </div>
        <span
          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
            audit.healthy
              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
          }`}
        >
          {audit.healthy ? 'All checks clean' : 'Review recommended'}
        </span>
      </div>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {checkRows.map((item) => (
          <div
            key={item.label}
            className="flex items-center justify-between rounded-xl border border-border bg-muted/20 px-3 py-2 text-xs"
          >
            <span className="text-muted-foreground">{item.label}</span>
            {item.count === null ? (
              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                Unavailable
              </span>
            ) : (
              <strong className={item.count > 0 ? 'text-amber-700 dark:text-amber-300' : 'text-foreground'}>
                {item.count}
              </strong>
            )}
          </div>
        ))}
      </div>

      {audit.delegationSchemaNote && (
        <p className="rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          {audit.delegationSchemaNote}
        </p>
      )}

      {audit.missingDepartmentProfiles.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-border">
          <div className="border-b border-border bg-muted/30 px-3 py-2 text-xs font-semibold text-foreground">
            Profiles Missing Department Assignment ({audit.missingDepartmentProfiles.length} shown)
          </div>
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead className="border-b border-border bg-muted/20 text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">User</th>
                <th className="px-3 py-2 font-medium">Type &amp; ID</th>
                <th className="px-3 py-2 font-medium" colSpan={2}>Assign Department (Explicit Confirmation &amp; Audit)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {audit.missingDepartmentProfiles.map((p) => (
                <MissingDepartmentRow
                  key={`${p.profileType}-${p.profileId}`}
                  profile={p}
                  departments={departments}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
