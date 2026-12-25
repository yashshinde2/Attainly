'use client'

import Link from 'next/link'
import { useActionState, useEffect, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { KeyRound, Plus, RefreshCw, Search, ShieldAlert, X } from 'lucide-react'
import {
  createEventAccessGrantAction,
  renewAccessGrantAction,
  revokeEventAccessGrantAction,
  searchDelegationEventsAction,
  searchDelegationRecipientsAction,
  type DelegatedActionState,
} from '@/app/actions/delegated-access'
import {
  DELEGATED_CAPABILITY_REGISTRY,
  DELEGATED_DEPT_REPORT_CAPABILITIES,
  DELEGATED_DEPT_REPORT_PRESETS,
  DELEGATED_EVENT_CAPABILITIES,
  DELEGATION_TEMPLATES,
  type DelegatedCapabilityKey,
  type DelegatedDeptReportPreset,
  type RecipientRoleCategory,
} from '@/lib/delegation/capabilities'
import { SmartSelect } from '@/components/ui/smart-select'
import { formatInstitutionTimestamp, formatIstDatetimeInput } from '@/lib/date-time'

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
  statusFilter = 'ALL',
  searchQuery = '',
  initialTab = 'grants',
  page = 1,
  totalGrants = 0,
  auditPage = 1,
  totalAuditLogs = 0,
  counts,
  grants,
  auditLogs,
  events,
  eventTotal = 0,
  initialRecipient = null,
  departments,
  academicYears,
}: {
  featureEnabled: boolean
  statusFilter?: 'ALL' | 'ACTIVE' | 'SCHEDULED' | 'EXPIRING_SOON' | 'EXPIRED' | 'REVOKED'
  searchQuery?: string
  initialTab?: 'grants' | 'grant-new' | 'audit'
  page?: number
  totalGrants?: number
  auditPage?: number
  totalAuditLogs?: number
  counts: { active: number; scheduled: number; expiringSoon7d: number; expired: number; revoked: number }
  grants: GrantRow[]
  auditLogs: AuditRow[]
  events: Array<{ id: string; title: string; status: string }>
  eventTotal?: number
  initialRecipient?: RecipientOption | null
  departments: Array<{ id: string; code: string; name: string }>
  academicYears: Array<{ id: string; label: string }>
}) {
  const router = useRouter()
  const [tab, setTab] = useState<'grants' | 'grant-new' | 'audit'>(initialTab)
  const [renewNow, setRenewNow] = useState(true)
  const [createState, createAction, createPending] = useActionState(createEventAccessGrantAction, initialState)
  const [revokeState, revokeAction, revokePending] = useActionState(revokeEventAccessGrantAction, initialState)
  const [renewState, renewAction, renewPending] = useActionState(renewAccessGrantAction, initialState)
  const [revokingGrant, setRevokingGrant] = useState<GrantRow | null>(null)
  const [renewingGrant, setRenewingGrant] = useState<GrantRow | null>(null)
  const [renewModalError, setRenewModalError] = useState<string | null>(null)
  const [revokeModalError, setRevokeModalError] = useState<string | null>(null)
  const [modalFeedback, setModalFeedback] = useState<string | null>(null)

  useEffect(() => {
    if (renewState.status === 'success') {
      setRenewingGrant(null)
      setRenewModalError(null)
      setModalFeedback(renewState.message)
      router.refresh()
    } else if (renewState.status === 'error' && renewingGrant) {
      setRenewModalError(renewState.message)
    }
  }, [renewState]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (revokeState.status === 'success') {
      setRevokingGrant(null)
      setRevokeModalError(null)
      setModalFeedback(revokeState.message)
      router.refresh()
    } else if (revokeState.status === 'error' && revokingGrant) {
      setRevokeModalError(revokeState.message)
    }
  }, [revokeState]) // eslint-disable-line react-hooks/exhaustive-deps

  const [resourceType, setResourceType] = useState<'EVENT' | 'DEPARTMENT_REPORT'>('EVENT')
  const [recipientQuery, setRecipientQuery] = useState('')
  const [recipientResults, setRecipientResults] = useState<RecipientOption[]>([])
  const [selectedRecipient, setSelectedRecipient] = useState<RecipientOption | null>(initialRecipient)
  const [eventQuery, setEventQuery] = useState('')
  const [eventItems, setEventItems] = useState<Array<{ id: string; title: string; status: string }>>(events)
  const [eventTotalCount, setEventTotalCount] = useState(eventTotal || events.length)
  const [eventPageNum, setEventPageNum] = useState(1)
  const [eventSearching, startEventSearch] = useTransition()
  const [selectedEventId, setSelectedEventId] = useState('')
  const [selectedDeptId, setSelectedDeptId] = useState(departments[0]?.id ?? '')
  const [selectedAyId, setSelectedAyId] = useState(academicYears[0]?.id ?? '')
  const [selectedPreset, setSelectedPreset] = useState<DelegatedDeptReportPreset>('PLACEMENTS')
  const [responsibilityName, setResponsibilityName] = useState('')

  const buildHref = (overrides: {
    status?: string
    q?: string
    tab?: 'grants' | 'grant-new' | 'audit'
    page?: number
    auditPage?: number
  }) => {
    const sp = new URLSearchParams()
    const nextStatus = overrides.status ?? statusFilter
    const nextQ = overrides.q !== undefined ? overrides.q : searchQuery
    const nextTab = overrides.tab ?? tab
    const nextPage = overrides.page ?? (nextTab === 'grants' ? page : 1)
    const nextAuditPage = overrides.auditPage ?? auditPage
    if (nextStatus && nextStatus !== 'ALL') sp.set('status', nextStatus)
    if (nextQ.trim()) sp.set('q', nextQ.trim())
    if (nextTab && nextTab !== 'grants') sp.set('tab', nextTab)
    if (nextPage > 1) sp.set('page', String(nextPage))
    if (nextAuditPage > 1) sp.set('auditPage', String(nextAuditPage))
    const qs = sp.toString()
    return qs ? `/admin/access-management?${qs}` : '/admin/access-management'
  }

  const runEventSearch = (targetPage = 1) => {
    startEventSearch(async () => {
      const res = await searchDelegationEventsAction({ q: eventQuery, page: targetPage })
      if (res.status === 'success') {
        setEventItems(res.items)
        setEventTotalCount(res.total)
        setEventPageNum(res.page)
      }
    })
  }
  const [selectedCaps, setSelectedCaps] = useState<DelegatedCapabilityKey[]>(['EVENT_SUMMARY_VIEW'])
  const [searching, startSearch] = useTransition()

  const eventOptions = eventItems.map((e) => ({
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

  const deptOptions = departments.map((d) => ({
    id: d.id,
    code: d.id,
    label: `${d.code} — ${d.name}`,
    domain: 'DIRECTORY' as const,
    aliases: [d.code, d.name],
    sortOrder: 0,
    isActive: true,
    isSystemManaged: false,
    businessValue: d.id,
  }))

  const ayOptions = academicYears.map((a) => ({
    id: a.id,
    code: a.id,
    label: a.label,
    domain: 'DIRECTORY' as const,
    aliases: [a.label],
    sortOrder: 0,
    isActive: true,
    isSystemManaged: false,
    businessValue: a.id,
  }))

  const presetOptions = DELEGATED_DEPT_REPORT_PRESETS.map((p) => ({
    id: p,
    code: p,
    label: p.replace(/_/g, ' '),
    domain: 'REPORT_DEFINITION' as const,
    aliases: [p],
    sortOrder: 0,
    isActive: true,
    isSystemManaged: true,
    businessValue: p,
  }))

  function switchResourceType(next: 'EVENT' | 'DEPARTMENT_REPORT') {
    setResourceType(next)
    if (next === 'EVENT') {
      setSelectedCaps(['EVENT_SUMMARY_VIEW'])
    } else {
      setSelectedCaps(['DEPARTMENT_REPORT_VIEW'])
      if (selectedRecipient?.roleKey === 'STUDENT') {
        setSelectedRecipient(null)
      }
    }
  }

  function runRecipientSearch() {
    if (recipientQuery.trim().length < 2) return
    startSearch(async () => {
      const res = await searchDelegationRecipientsAction(recipientQuery)
      if (res.status === 'success') setRecipientResults(res.items)
    })
  }

  function toggleCap(cap: DelegatedCapabilityKey) {
    setSelectedCaps((prev) => {
      const next = new Set(prev)
      if (next.has(cap)) {
        // Recursively remove this capability and all transitive dependents
        const queue: DelegatedCapabilityKey[] = [cap]
        while (queue.length > 0) {
          const current = queue.shift()!
          if (!next.delete(current)) continue
          for (const candidate of activeCapKeys) {
            if (
              next.has(candidate) &&
              DELEGATED_CAPABILITY_REGISTRY[candidate].requiresCapabilities.includes(current)
            ) {
              queue.push(candidate)
            }
          }
        }
        return [...next]
      }
      // Recursively add this capability and all transitive prerequisites
      const queue: DelegatedCapabilityKey[] = [cap]
      while (queue.length > 0) {
        const current = queue.shift()!
        if (next.has(current)) continue
        next.add(current)
        for (const req of DELEGATED_CAPABILITY_REGISTRY[current].requiresCapabilities) {
          if (!next.has(req)) queue.push(req)
        }
      }
      return [...next]
    })
  }

  const activeCapKeys =
    resourceType === 'EVENT' ? DELEGATED_EVENT_CAPABILITIES : DELEGATED_DEPT_REPORT_CAPABILITIES

  const selectedDeptLabel = departments.find((d) => d.id === selectedDeptId)?.code ?? '—'
  const selectedAyLabel = academicYears.find((a) => a.id === selectedAyId)?.label ?? '—'
  const selectedEventLabel =
    eventItems.find((e) => e.id === selectedEventId)?.title ??
    events.find((e) => e.id === selectedEventId)?.title ??
    '—'
  const canSubmitNew =
    !createPending &&
    Boolean(selectedRecipient) &&
    selectedCaps.length > 0 &&
    (resourceType === 'EVENT'
      ? Boolean(selectedEventId)
      : Boolean(selectedDeptId && selectedAyId && selectedPreset && selectedRecipient?.roleKey === 'FACULTY'))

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
            Grant, renew, and revoke time-bound event and department-report responsibilities without changing permanent roles.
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
          { label: 'Active', value: counts.active, status: 'ACTIVE' },
          { label: 'Scheduled', value: counts.scheduled, status: 'SCHEDULED' },
          { label: 'Expiring (7d)', value: counts.expiringSoon7d, status: 'EXPIRING_SOON' },
          { label: 'Expired', value: counts.expired, status: 'EXPIRED' },
          { label: 'Revoked', value: counts.revoked, status: 'REVOKED' },
        ].map((c) => (
          <Link
            key={c.label}
            href={buildHref({ status: c.status, tab: 'grants', page: 1 })}
            className="rounded-xl border border-border bg-card px-3.5 py-2.5 transition hover:bg-muted/40"
          >
            <div className="text-[11px] font-medium text-muted-foreground">{c.label}</div>
            <div className="mt-0.5 text-xl font-semibold text-foreground">{c.value}</div>
          </Link>
        ))}
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
        <div className="flex items-center gap-2">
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
        {tab === 'grants' && modalFeedback && (
        <div role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs font-medium text-emerald-800 dark:text-emerald-300">
          {modalFeedback}
        </div>
      )}

      {tab === 'grants' && (
          <div className="flex flex-wrap gap-1">
            {(['ALL', 'ACTIVE', 'SCHEDULED', 'EXPIRING_SOON', 'EXPIRED', 'REVOKED'] as const).map((s) => (
              <Link
                key={s}
                href={buildHref({ status: s, tab: 'grants', page: 1 })}
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                  statusFilter === s ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:bg-muted'
                }`}
              >
                {s === 'EXPIRING_SOON' ? 'Expiring (7d)' : s}
              </Link>
            ))}
          </div>
        )}
      </div>

      {tab === 'grants' && modalFeedback && (
        <div role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs font-medium text-emerald-800 dark:text-emerald-300">
          {modalFeedback}
        </div>
      )}

      {tab === 'grants' && (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-[700px] text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-muted-foreground">
              <tr>
                <th className="px-3 py-2.5 font-medium">Recipient</th>
                <th className="px-3 py-2.5 font-medium">Responsibility &amp; Resource</th>
                <th className="px-3 py-2.5 font-medium">Capabilities</th>
                <th className="px-3 py-2.5 font-medium">Window</th>
                <th className="px-3 py-2.5 font-medium">Status</th>
                <th className="px-3 py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {grants.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-muted-foreground">
                    No delegated responsibilities match this view.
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
                      <div>{formatInstitutionTimestamp(g.validFrom, { includeTime: true })}</div>
                      <div>→ {formatInstitutionTimestamp(g.expiresAt, { includeTime: true })}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${STATE_BADGE[g.state]}`}>
                        {g.state}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      {g.state !== 'REVOKED' && (
                        <div className="inline-flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setRenewModalError(null)
                              setModalFeedback(null)
                              setRenewingGrant(g)
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted"
                          >
                            <RefreshCw size={11} /> Renew
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRevokeModalError(null)
                              setModalFeedback(null)
                              setRevokingGrant(g)
                            }}
                            className="rounded-lg border border-destructive/30 px-2.5 py-1 text-[11px] font-medium text-destructive hover:bg-destructive/10"
                          >
                            Revoke
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          {totalGrants > 25 && (
            <div className="flex items-center justify-between border-t border-border px-3 py-2 text-xs text-muted-foreground">
              <span>Page {page} of {Math.max(1, Math.ceil(totalGrants / 25))} ({totalGrants} total)</span>
              <div className="flex gap-1.5">
                {page > 1 && (
                  <Link href={buildHref({ tab: 'grants', page: page - 1 })} className="rounded-lg border border-border px-2.5 py-1 hover:bg-muted">
                    Previous
                  </Link>
                )}
                {page < Math.ceil(totalGrants / 25) && (
                  <Link href={buildHref({ tab: 'grants', page: page + 1 })} className="rounded-lg border border-border px-2.5 py-1 hover:bg-muted">
                    Next
                  </Link>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'grant-new' && (
        <form action={createAction} className="space-y-5 rounded-xl border border-border bg-card p-5">
          <input type="hidden" name="resourceType" value={resourceType} />

          {/* Responsibility Type Toggle */}
          <div className="flex flex-wrap gap-2">
            {[
              { id: 'EVENT' as const, label: 'Event Responsibility' },
              { id: 'DEPARTMENT_REPORT' as const, label: 'Department Report Responsibility' },
            ].map((rt) => (
              <button
                key={rt.id}
                type="button"
                onClick={() => switchResourceType(rt.id)}
                className={`rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
                  resourceType === rt.id
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-background text-foreground hover:bg-muted'
                }`}
              >
                {rt.label}
              </button>
            ))}
          </div>

          {/* Step 1: Select Recipient */}
          <div className="space-y-2">
            <h2 className="text-sm font-semibold text-foreground">
              1. Select Recipient {resourceType === 'DEPARTMENT_REPORT' && <span className="text-xs font-normal text-muted-foreground">(Faculty only)</span>}
            </h2>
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
                placeholder="Search active user by name, ID, or email…"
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
                {recipientResults
                  .filter((r) => resourceType === 'EVENT' || r.roleKey === 'FACULTY')
                  .map((r) => (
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

          {/* Step 2: Target Resource */}
          <div className="grid gap-4 sm:grid-cols-2">
            {resourceType === 'EVENT' ? (
              <div className="space-y-2 sm:col-span-2">
                <label htmlFor="grant-event" className="block text-xs font-medium text-foreground">2. Target Event *</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={eventQuery}
                    onChange={(e) => setEventQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        runEventSearch(1)
                      }
                    }}
                    placeholder="Search events by title or category (includes older events)…"
                    className="min-h-[38px] flex-1 rounded-xl border border-input bg-background px-3 text-xs"
                  />
                  <button
                    type="button"
                    disabled={eventSearching}
                    onClick={() => runEventSearch(1)}
                    className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-border bg-background px-3 text-xs font-medium hover:bg-muted"
                  >
                    <Search size={13} /> {eventSearching ? 'Searching…' : 'Search'}
                  </button>
                </div>
                <SmartSelect
                  id="grant-event"
                  name="eventId"
                  ariaLabel="Target event"
                  value={selectedEventId}
                  onChange={(v) => setSelectedEventId(v)}
                  options={eventOptions}
                  placeholder="Select exact event…"
                  searchPlaceholder="Filter loaded page…"
                  required
                />
                {eventTotalCount > 25 && (
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>Showing page {eventPageNum} of {Math.max(1, Math.ceil(eventTotalCount / 25))} ({eventTotalCount} events)</span>
                    <div className="flex gap-1.5">
                      {eventPageNum > 1 && (
                        <button type="button" onClick={() => runEventSearch(eventPageNum - 1)} className="rounded border border-border px-2 py-0.5 hover:bg-muted">
                          Prev
                        </button>
                      )}
                      {eventPageNum < Math.ceil(eventTotalCount / 25) && (
                        <button type="button" onClick={() => runEventSearch(eventPageNum + 1)} className="rounded border border-border px-2 py-0.5 hover:bg-muted">
                          Next
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <>
                <div>
                  <label htmlFor="grant-dept" className="mb-1 block text-xs font-medium text-foreground">Department *</label>
                  <SmartSelect
                    id="grant-dept"
                    name="departmentId"
                    ariaLabel="Department"
                    value={selectedDeptId}
                    onChange={(v) => setSelectedDeptId(v)}
                    options={deptOptions}
                    placeholder="Select department…"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="grant-ay" className="mb-1 block text-xs font-medium text-foreground">Academic Year *</label>
                  <SmartSelect
                    id="grant-ay"
                    name="academicYearId"
                    ariaLabel="Academic year"
                    value={selectedAyId}
                    onChange={(v) => setSelectedAyId(v)}
                    options={ayOptions}
                    placeholder="Select academic year…"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="grant-preset" className="mb-1 block text-xs font-medium text-foreground">Report Preset *</label>
                  <SmartSelect
                    id="grant-preset"
                    name="reportPreset"
                    ariaLabel="Report preset"
                    value={selectedPreset}
                    onChange={(v) => { if (v) setSelectedPreset(v as DelegatedDeptReportPreset) }}
                    options={presetOptions}
                    placeholder="Select report…"
                    required
                  />
                </div>
              </>
            )}
            <div>
              <label htmlFor="grant-name" className="mb-1 block text-xs font-medium text-foreground">Responsibility Name *</label>
              <input
                id="grant-name"
                name="responsibilityName"
                value={responsibilityName}
                onChange={(e) => setResponsibilityName(e.target.value)}
                required
                placeholder={resourceType === 'EVENT' ? 'e.g. Hackathon Attendance Desk' : 'e.g. Placement Statistics Viewer'}
                className="min-h-[40px] w-full rounded-xl border border-input bg-background px-3 text-sm"
              />
            </div>
          </div>

          {/* Step 3: Templates & Capabilities */}
          <div className="space-y-2">
            <h2 className="text-sm font-semibold text-foreground">3. Capabilities</h2>
            <div className="flex flex-wrap gap-1.5">
              {DELEGATION_TEMPLATES.filter((t) =>
                t.resourceType === resourceType &&
                (!selectedRecipient || t.eligibleRecipientRoles.includes(selectedRecipient.roleKey)),
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setSelectedCaps([...t.capabilities])
                    if (t.defaultReportPreset) setSelectedPreset(t.defaultReportPreset)
                    if (!responsibilityName.trim()) setResponsibilityName(t.label)
                  }}
                  className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-medium hover:bg-muted"
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {activeCapKeys.map((key) => {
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
              <label htmlFor="grant-from" className="mb-1 block text-xs font-medium text-foreground">Valid From (IST · Asia/Kolkata) *</label>
              <input id="grant-from" name="validFrom" type="datetime-local" required className="min-h-[40px] w-full rounded-xl border border-input bg-background px-3 text-sm" />
            </div>
            <div>
              <label htmlFor="grant-expires" className="mb-1 block text-xs font-medium text-foreground">Expires At (IST · Asia/Kolkata) *</label>
              <input id="grant-expires" name="expiresAt" type="datetime-local" required className="min-h-[40px] w-full rounded-xl border border-input bg-background px-3 text-sm" />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="grant-reason" className="mb-1 block text-xs font-medium text-foreground">Reason for Assignment *</label>
              <textarea id="grant-reason" name="reason" required minLength={4} rows={2} className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm" placeholder="Document why this limited delegation is needed…" />
            </div>
          </div>

          {/* Human-readable Permission Review */}
          <div className="rounded-xl border border-border/80 bg-muted/30 p-4 text-xs space-y-2" data-testid="grant-permission-preview">
            <div className="font-semibold text-foreground">Permission Review (Before Confirming)</div>
            <div className="grid gap-1.5 sm:grid-cols-2">
              <p className="text-muted-foreground">
                Recipient:{' '}
                <strong className="text-foreground">
                  {selectedRecipient
                    ? `${selectedRecipient.name} (${selectedRecipient.roleKey}${selectedRecipient.departmentCode ? ` · ${selectedRecipient.departmentCode}` : ''})`
                    : 'Not selected'}
                </strong>
              </p>
              <p className="text-muted-foreground">
                Scope:{' '}
                <strong className="text-foreground">
                  {resourceType === 'EVENT'
                    ? selectedEventLabel
                    : `${selectedDeptLabel} · AY ${selectedAyLabel} · ${selectedPreset.replace(/_/g, ' ')}`}
                </strong>
              </p>
            </div>
            <div className="grid gap-2 pt-1 sm:grid-cols-2">
              <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-2.5">
                <div className="font-semibold text-emerald-800 dark:text-emerald-300">Will be able to</div>
                {selectedCaps.length > 0 ? (
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                    {selectedCaps.map((c) => (
                      <li key={c}>{DELEGATED_CAPABILITY_REGISTRY[c].label}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 text-muted-foreground">No capabilities selected.</p>
                )}
              </div>
              <div className="rounded-lg border border-border bg-background/70 p-2.5">
                <div className="font-semibold text-foreground">Will NOT be able to</div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                  <li>Change permanent RBAC role or institution settings</li>
                  <li>Verify or approve institutional records</li>
                  {resourceType === 'EVENT' ? (
                    <>
                      <li>Mark or alter their own event attendance</li>
                      <li>Edit confirmed, winner, or issued certificate records</li>
                      <li>Access other events outside this selection</li>
                    </>
                  ) : (
                    <>
                      <li>View other departments, academic years, or report presets</li>
                      <li>Modify institutional data (read-only delegated view)</li>
                    </>
                  )}
                </ul>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={!canSubmitNew}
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
                    <td className="px-3 py-2.5 text-muted-foreground">{formatInstitutionTimestamp(log.createdAt, { includeTime: true })}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          {totalAuditLogs > 25 && (
            <div className="flex items-center justify-between border-t border-border px-3 py-2 text-xs text-muted-foreground">
              <span>Page {auditPage} of {Math.max(1, Math.ceil(totalAuditLogs / 25))} ({totalAuditLogs} entries)</span>
              <div className="flex gap-1.5">
                {auditPage > 1 && (
                  <Link href={buildHref({ tab: 'audit', auditPage: auditPage - 1 })} className="rounded-lg border border-border px-2.5 py-1 hover:bg-muted">
                    Previous
                  </Link>
                )}
                {auditPage < Math.ceil(totalAuditLogs / 25) && (
                  <Link href={buildHref({ tab: 'audit', auditPage: auditPage + 1 })} className="rounded-lg border border-border px-2.5 py-1 hover:bg-muted">
                    Next
                  </Link>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Renew Access modal */}
      {renewingGrant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true">
          <form
            action={renewAction}
            className="w-full max-w-md space-y-3 rounded-2xl border border-border bg-popover p-5 text-popover-foreground shadow-xl"
          >
            <h3 className="text-base font-semibold">Renew delegated access</h3>
            <p className="text-xs text-muted-foreground">
              Atomically replace <strong>{renewingGrant.responsibilityName}</strong> for{' '}
              <strong>{renewingGrant.recipientName}</strong> with the exact same capabilities.
            </p>
            <input type="hidden" name="grantId" value={renewingGrant.id} />
            <input type="hidden" name="expectedVersion" value={renewingGrant.version} />
            <input type="hidden" name="renewNow" value={renewNow ? 'true' : 'false'} />
            <label className="flex items-center gap-2 text-xs text-foreground">
              <input type="checkbox" checked={renewNow} onChange={(e) => setRenewNow(e.target.checked)} />
              Renew Now (server derives immediate activation instant)
            </label>
            <div className="grid gap-2 sm:grid-cols-2">
              {!renewNow && (
                <div>
                  <label className="mb-1 block text-[11px] font-medium">Valid From (IST) *</label>
                  <input name="validFrom" type="datetime-local" required defaultValue={formatIstDatetimeInput(new Date())} className="min-h-[38px] w-full rounded-xl border border-input bg-background px-2.5 text-xs" />
                </div>
              )}
              <div className={renewNow ? 'sm:col-span-2' : ''}>
                <label className="mb-1 block text-[11px] font-medium">New Expiry (IST · Asia/Kolkata) *</label>
                <input name="expiresAt" type="datetime-local" required className="min-h-[38px] w-full rounded-xl border border-input bg-background px-2.5 text-xs" />
              </div>
            </div>
            <textarea
              name="renewalReason"
              required
              minLength={4}
              rows={2}
              placeholder="Reason for renewal…"
              className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRenewingGrant(null)} className="rounded-xl border border-border px-3 py-1.5 text-xs font-medium">
                Cancel
              </button>
              <button type="submit" disabled={renewPending} className="rounded-xl bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground">
                {renewPending ? 'Renewing…' : 'Confirm Renewal'}
              </button>
            </div>
            {renewModalError && (
              <p role="alert" className="text-xs font-medium text-destructive">{renewModalError}</p>
            )}
          </form>
        </div>
      )}

      {/* Revoke confirmation dialog */}
      {revokingGrant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true">
          <form
            action={revokeAction}
            className="w-full max-w-md space-y-3 rounded-2xl border border-border bg-popover p-5 text-popover-foreground shadow-xl"
          >
            <h3 className="text-base font-semibold">Revoke delegated access?</h3>
            <p className="text-xs text-muted-foreground">
              Immediately revoking <strong>{revokingGrant.responsibilityName}</strong> for{' '}
              <strong>{revokingGrant.recipientName}</strong> denies all subsequent operations without requiring re-login.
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
            {revokeModalError && (
              <p role="alert" className="text-xs font-medium text-destructive">{revokeModalError}</p>
            )}
          </form>
        </div>
      )}
    </div>
  )
}
