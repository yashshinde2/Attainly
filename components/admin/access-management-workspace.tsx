'use client'

import { useActionState, useState, useTransition } from 'react'
import { KeyRound, Plus, Search, ShieldAlert, X } from 'lucide-react'
import {
  createEventAccessGrantAction,
  revokeEventAccessGrantAction,
  searchDelegationRecipientsAction,
  type DelegatedActionState,
} from '@/app/actions/delegated-access'
import {
  DELEGATED_CAPABILITY_REGISTRY,
  DELEGATED_EVENT_CAPABILITIES,
  DELEGATION_TEMPLATES,
  type DelegatedCapabilityKey,
  type RecipientRoleCategory,
} from '@/lib/delegation/capabilities'
import { SmartSelect } from '@/components/ui/smart-select'

interface GrantRow {
  id: string
  responsibilityName: string
  reason: string
  eventId: string | null
  eventTitle: string
  recipientId: string
  recipientName: string
  recipientRole: string
  recipientDepartment: string | null
  grantedByName: string
  capabilities: string[]
  validFrom: Date
  expiresAt: Date
  revokedAt: Date | null
  revocationReason: string | null
  version: number
  state: 'SCHEDULED' | 'ACTIVE' | 'EXPIRED' | 'REVOKED'
}

interface AuditRow {
  id: string
  grantId: string
  actorUserId: string
  recipientUserId: string
  eventId: string | null
  action: string
  capability: string | null
  reason: string | null
  createdAt: Date
}

interface RecipientOption {
  id: string
  name: string
  roleKey: RecipientRoleCategory
  departmentCode: string | null
  identifier: string | null
}

const initialState: DelegatedActionState = { status: 'idle', message: '' }

const STATE_BADGE: Record<GrantRow['state'], string> = {
  ACTIVE: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  SCHEDULED: 'bg-blue-500/15 text-blue-700 dark:text-blue-300',
  EXPIRED: 'bg-muted text-muted-foreground',
  REVOKED: 'bg-destructive/15 text-destructive',
}

export function AccessManagementWorkspace({
  featureEnabled,
  counts,
  grants,
  auditLogs,
  events,
}: {
  featureEnabled: boolean
  counts: { active: number; scheduled: number; expiringSoon7d: number; expired: number; revoked: number }
  grants: GrantRow[]
  auditLogs: AuditRow[]
  events: Array<{ id: string; title: string; status: string }>
}) {
  const [tab, setTab] = useState<'grants' | 'grant-new' | 'audit'>('grants')
  const [createState, createAction, createPending] = useActionState(createEventAccessGrantAction, initialState)
  const [revokeState, revokeAction, revokePending] = useActionState(revokeEventAccessGrantAction, initialState)
  const [revokingGrant, setRevokingGrant] = useState<GrantRow | null>(null)

  const [recipientQuery, setRecipientQuery] = useState('')
  const [recipientResults, setRecipientResults] = useState<RecipientOption[]>([])
  const [selectedRecipient, setSelectedRecipient] = useState<RecipientOption | null>(null)
  const [selectedEventId, setSelectedEventId] = useState('')
  const [selectedCaps, setSelectedCaps] = useState<DelegatedCapabilityKey[]>(['EVENT_SUMMARY_VIEW'])
  const [searching, startSearch] = useTransition()

  const eventOptions = events.map((e) => ({
    id: e.id,
    code: e.id,
    label: e.title,
    domain: 'DIRECTORY' as const,
    aliases: [e.title, e.status],
    sortOrder: 0,
    isActive: true,
    isSystemManaged: false,
    businessValue: e.id,
  }))

  function runRecipientSearch() {
    if (recipientQuery.trim().length < 2) return
    startSearch(async () => {
      const res = await searchDelegationRecipientsAction(recipientQuery)
      if (res.status === 'success') setRecipientResults(res.items)
    })
  }

  function applyTemplate(templateCaps: readonly DelegatedCapabilityKey[]) {
    setSelectedCaps([...templateCaps])
  }

  function toggleCap(cap: DelegatedCapabilityKey) {
    setSelectedCaps((prev) => {
      if (prev.includes(cap)) {
        // Also remove any capability depending on this prerequisite
        return prev.filter(
          (k) => k !== cap && !DELEGATED_CAPABILITY_REGISTRY[k].requiresCapabilities.includes(cap),
        )
      }
      const next = new Set(prev)
      next.add(cap)
      for (const req of DELEGATED_CAPABILITY_REGISTRY[cap].requiresCapabilities) {
        next.add(req)
      }
      return [...next]
    })
  }

  if (!featureEnabled) {
    return (
      <div className="rounded-[20px] border border-border bg-card p-6 shadow-sm">
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 shrink-0 text-muted-foreground" size={20} />
          <div>
            <h1 className="text-lg font-semibold text-foreground">Access Management</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Individual delegated access is currently disabled in this environment
              (<code className="rounded bg-muted px-1 py-0.5 text-xs">ATTAINLY_DELEGATED_ACCESS_ENABLED</code> is not set).
              No existing role permissions are affected.
            </p>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Access Management</h1>
          <p className="text-sm text-muted-foreground">
            Grant, monitor, and revoke time-bound event-scoped responsibilities without changing permanent roles.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setTab('grant-new')}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground hover:opacity-90"
        >
          <Plus size={15} /> Grant Access
        </button>
      </div>

      {/* Distinct grant counts */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[
          { label: 'Active', value: counts.active },
          { label: 'Scheduled', value: counts.scheduled },
          { label: 'Expiring (7d)', value: counts.expiringSoon7d },
          { label: 'Expired', value: counts.expired },
          { label: 'Revoked', value: counts.revoked },
        ].map((c) => (
          <div key={c.label} className="rounded-xl border border-border bg-card px-3.5 py-2.5">
            <div className="text-[11px] font-medium text-muted-foreground">{c.label}</div>
            <div className="mt-0.5 text-xl font-semibold text-foreground">{c.value}</div>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-border pb-2">
        {[
          { id: 'grants' as const, label: 'Responsibilities' },
          { id: 'grant-new' as const, label: 'Grant Access' },
          { id: 'audit' as const, label: 'Audit History' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              tab === t.id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'grants' && (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-muted-foreground">
              <tr>
                <th className="px-3 py-2.5 font-medium">Recipient</th>
                <th className="px-3 py-2.5 font-medium">Responsibility &amp; Event</th>
                <th className="px-3 py-2.5 font-medium">Capabilities</th>
                <th className="px-3 py-2.5 font-medium">Window</th>
                <th className="px-3 py-2.5 font-medium">Status</th>
                <th className="px-3 py-2.5 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {grants.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-muted-foreground">
                    No delegated responsibilities recorded yet.
                  </td>
                </tr>
              ) : (
                grants.map((g) => (
                  <tr key={g.id} className="hover:bg-muted/30">
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-foreground">{g.recipientName}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {g.recipientRole}{g.recipientDepartment ? ` · ${g.recipientDepartment}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-foreground">{g.responsibilityName}</div>
                      <div className="text-[11px] text-muted-foreground">{g.eventTitle}</div>
                    </td>
                    <td className="px-3 py-2.5 text-[11px] text-muted-foreground">
                      {g.capabilities.length} capability{g.capabilities.length === 1 ? '' : 'ies'}
                    </td>
                    <td className="px-3 py-2.5 text-[11px] text-muted-foreground">
                      {new Date(g.validFrom).toISOString().slice(0, 10)} → {new Date(g.expiresAt).toISOString().slice(0, 10)}
                    </td>
                    <td className="px-3 py-2.5">
                      <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${STATE_BADGE[g.state]}`}>
                        {g.state}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      {g.state !== 'REVOKED' && (
                        <button
                          type="button"
                          onClick={() => setRevokingGrant(g)}
                          className="rounded-lg border border-destructive/30 px-2.5 py-1 text-[11px] font-medium text-destructive hover:bg-destructive/10"
                        >
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'grant-new' && (
        <form action={createAction} className="space-y-5 rounded-xl border border-border bg-card p-5">
          {/* Step 1: Select Recipient */}
          <div className="space-y-2">
            <h2 className="text-sm font-semibold text-foreground">1. Select Recipient</h2>
            <div className="flex gap-2">
              <input
                type="text"
                value={recipientQuery}
                onChange={(e) => setRecipientQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    runRecipientSearch()
                  }
                }}
                placeholder="Search active faculty or student by name, ID, or email…"
                className="min-h-[40px] flex-1 rounded-xl border border-input bg-background px-3 text-sm"
              />
              <button
                type="button"
                disabled={searching}
                onClick={runRecipientSearch}
                className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-border bg-background px-3 text-sm font-medium hover:bg-muted"
              >
                <Search size={14} /> {searching ? 'Searching…' : 'Search'}
              </button>
            </div>
            {selectedRecipient && (
              <div className="flex items-center justify-between rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs">
                <span>
                  <strong>{selectedRecipient.name}</strong> · {selectedRecipient.roleKey}
                  {selectedRecipient.departmentCode ? ` · ${selectedRecipient.departmentCode}` : ''}
                </span>
                <button type="button" onClick={() => setSelectedRecipient(null)} aria-label="Clear recipient">
                  <X size={14} />
                </button>
              </div>
            )}
            <input type="hidden" name="recipientUserId" value={selectedRecipient?.id ?? ''} />
            {recipientResults.length > 0 && !selectedRecipient && (
              <div className="max-h-44 overflow-y-auto rounded-xl border border-border bg-popover py-1">
                {recipientResults.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => {
                      setSelectedRecipient(r)
                      setSelectedCaps((prev) =>
                        prev.filter((c) => DELEGATED_CAPABILITY_REGISTRY[c].eligibleRecipientRoles.includes(r.roleKey)),
                      )
                    }}
                    className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-muted"
                  >
                    <span className="font-medium text-foreground">{r.name}</span>
                    <span className="text-muted-foreground">
                      {r.roleKey}{r.departmentCode ? ` · ${r.departmentCode}` : ''}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Step 2: Resource & Responsibility Template */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="grant-event" className="mb-1 block text-xs font-medium text-foreground">2. Target Event *</label>
              <SmartSelect
                id="grant-event"
                name="eventId"
                ariaLabel="Target event"
                value={selectedEventId}
                onChange={(v) => setSelectedEventId(v)}
                options={eventOptions}
                placeholder="Select exact event…"
                searchPlaceholder="Search events…"
                required
              />
            </div>
            <div>
              <label htmlFor="grant-name" className="mb-1 block text-xs font-medium text-foreground">Responsibility Name *</label>
              <input
                id="grant-name"
                name="responsibilityName"
                required
                placeholder="e.g. Hackathon Attendance Desk"
                className="min-h-[40px] w-full rounded-xl border border-input bg-background px-3 text-sm"
              />
            </div>
          </div>

          {/* Step 3: Templates & Explicit Capabilities */}
          <div className="space-y-2">
            <h2 className="text-sm font-semibold text-foreground">3. Capabilities</h2>
            <div className="flex flex-wrap gap-1.5">
              {DELEGATION_TEMPLATES.filter((t) =>
                !selectedRecipient || t.eligibleRecipientRoles.includes(selectedRecipient.roleKey),
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => applyTemplate(t.capabilities)}
                  className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-medium hover:bg-muted"
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {DELEGATED_EVENT_CAPABILITIES.map((key) => {
                const spec = DELEGATED_CAPABILITY_REGISTRY[key]
                const eligible = !selectedRecipient || spec.eligibleRecipientRoles.includes(selectedRecipient.roleKey)
                const checked = selectedCaps.includes(key)
                return (
                  <label
                    key={key}
                    className={`flex items-start gap-2 rounded-lg border border-border p-2.5 text-xs ${
                      eligible ? 'cursor-pointer hover:bg-muted/40' : 'cursor-not-allowed opacity-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      name="capabilities"
                      value={key}
                      checked={checked && eligible}
                      disabled={!eligible}
                      onChange={() => toggleCap(key)}
                      className="mt-0.5"
                    />
                    <span>
                      <strong className="block text-foreground">{spec.label}</strong>
                      <span className="text-muted-foreground">{spec.description}</span>
                    </span>
                  </label>
                )
              })}
            </div>
          </div>

          {/* Step 4: Validity & Reason */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="grant-from" className="mb-1 block text-xs font-medium text-foreground">Valid From *</label>
              <input id="grant-from" name="validFrom" type="datetime-local" required className="min-h-[40px] w-full rounded-xl border border-input bg-background px-3 text-sm" />
            </div>
            <div>
              <label htmlFor="grant-expires" className="mb-1 block text-xs font-medium text-foreground">Expires At *</label>
              <input id="grant-expires" name="expiresAt" type="datetime-local" required className="min-h-[40px] w-full rounded-xl border border-input bg-background px-3 text-sm" />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="grant-reason" className="mb-1 block text-xs font-medium text-foreground">Reason for Assignment *</label>
              <textarea id="grant-reason" name="reason" required minLength={4} rows={2} className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm" placeholder="Document why this limited delegation is needed…" />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={createPending || !selectedRecipient || !selectedEventId || selectedCaps.length === 0}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
            >
              <KeyRound size={14} /> {createPending ? 'Granting…' : 'Confirm & Grant Access'}
            </button>
            {createState.status !== 'idle' && (
              <span role="status" className={`text-xs font-medium ${createState.status === 'error' ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-400'}`}>
                {createState.message}
              </span>
            )}
          </div>
        </form>
      )}

      {tab === 'audit' && (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-[600px] text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-muted-foreground">
              <tr>
                <th className="px-3 py-2.5 font-medium">Action</th>
                <th className="px-3 py-2.5 font-medium">Capability</th>
                <th className="px-3 py-2.5 font-medium">Reason</th>
                <th className="px-3 py-2.5 font-medium">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {auditLogs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-3 py-8 text-center text-muted-foreground">
                    No audit entries yet.
                  </td>
                </tr>
              ) : (
                auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-3 py-2.5 font-medium text-foreground">{log.action.replace(/_/g, ' ')}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">{log.capability ?? '—'}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">{log.reason ?? '—'}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">{new Date(log.createdAt).toISOString().replace('T', ' ').slice(0, 16)} UTC</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Revoke confirmation dialog */}
      {revokingGrant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true">
          <form
            action={async (fd) => {
              await revokeAction(fd)
              setRevokingGrant(null)
            }}
            className="w-full max-w-md space-y-3 rounded-2xl border border-border bg-popover p-5 text-popover-foreground shadow-xl"
          >
            <h3 className="text-base font-semibold">Revoke delegated access?</h3>
            <p className="text-xs text-muted-foreground">
              Immediately revoking <strong>{revokingGrant.responsibilityName}</strong> for{' '}
              <strong>{revokingGrant.recipientName}</strong> denies all subsequent event operations without requiring re-login.
            </p>
            <input type="hidden" name="grantId" value={revokingGrant.id} />
            <input type="hidden" name="expectedVersion" value={revokingGrant.version} />
            <textarea
              name="revocationReason"
              required
              minLength={3}
              rows={2}
              placeholder="Reason for revocation…"
              className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRevokingGrant(null)} className="rounded-xl border border-border px-3 py-1.5 text-xs font-medium">
                Cancel
              </button>
              <button type="submit" disabled={revokePending} className="rounded-xl bg-destructive px-3 py-1.5 text-xs font-semibold text-destructive-foreground">
                {revokePending ? 'Revoking…' : 'Confirm Revoke'}
              </button>
            </div>
            {revokeState.status === 'error' && (
              <p className="text-xs text-destructive">{revokeState.message}</p>
            )}
          </form>
        </div>
      )}
    </div>
  )
}
