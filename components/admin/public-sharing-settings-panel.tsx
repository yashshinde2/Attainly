'use client'

import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Lock, Search, ShieldAlert, ShieldCheck, ShieldOff } from 'lucide-react'
import {
  PUBLIC_SHARING_CATEGORY_META,
  type PublicSharingPolicy,
  type PublicSharingPolicyCategory,
} from '@/lib/public-verification/policy'
import type {
  GovernanceAuditEntryDTO,
  GovernanceRecordRowDTO,
  GovernanceSummaryDTO,
} from '@/lib/server/public-verification/policy-service'

export function PublicSharingSettingsPanel() {
  const [policy, setPolicy] = useState<PublicSharingPolicy | null>(null)
  const [summary, setSummary] = useState<GovernanceSummaryDTO | null>(null)
  const [records, setRecords] = useState<GovernanceRecordRowDTO[]>([])
  const [auditHistory, setAuditHistory] = useState<GovernanceAuditEntryDTO[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'DISABLED' | 'REVOKED' | 'EXPIRED' | 'ADMIN_REVOKED'>('ALL')
  const [typeFilter, setTypeFilter] = useState('ALL')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [revokeTarget, setRevokeTarget] = useState<GovernanceRecordRowDTO | null>(null)
  const [revokeReason, setRevokeReason] = useState('')
  const [restoreTarget, setRestoreTarget] = useState<GovernanceRecordRowDTO | null>(null)
  const [restoreReason, setRestoreReason] = useState('')

  const loadRecords = useCallback(async (nextPage: number, st: string, rt: string, q: string) => {
    const params = new URLSearchParams({
      page: String(nextPage),
      pageSize: '10',
      status: st,
    })
    if (rt && rt !== 'ALL') params.set('recordType', rt)
    if (q.trim()) params.set('search', q.trim())
    const res = await fetch(`/api/admin/public-sharing/records?${params.toString()}`, { cache: 'no-store' })
    const json = (await res.json()) as {
      items?: GovernanceRecordRowDTO[]
      total?: number
      summary?: GovernanceSummaryDTO
      auditHistory?: GovernanceAuditEntryDTO[]
      error?: string
    }
    if (!res.ok) throw new Error(json.error || 'Unable to load public links.')
    setRecords(json.items ?? [])
    setTotal(json.total ?? 0)
    if (json.summary) setSummary(json.summary)
    if (json.auditHistory) setAuditHistory(json.auditHistory)
  }, [])

  useEffect(() => {
    let active = true
    async function init() {
      setLoading(true)
      setError(null)
      try {
        const res = await fetch('/api/admin/public-sharing/policy', { cache: 'no-store' })
        const json = (await res.json()) as {
          policy?: PublicSharingPolicy
          summary?: GovernanceSummaryDTO
          error?: string
        }
        if (!res.ok || !json.policy) throw new Error(json.error || 'Unable to load sharing policy.')
        if (!active) return
        setPolicy(json.policy)
        setSummary(json.summary ?? null)
        await loadRecords(1, 'ALL', 'ALL', '')
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : 'Unable to load sharing governance.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void init()
    return () => { active = false }
  }, [loadRecords])

  async function savePolicy(patch: Record<string, unknown>, confirmMsg?: string) {
    if (!policy || saving) return
    if (confirmMsg && !window.confirm(confirmMsg)) return
    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch('/api/admin/public-sharing/policy', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      const json = (await res.json()) as { policy?: PublicSharingPolicy; error?: string }
      if (!res.ok || !json.policy) throw new Error(json.error || 'Unable to update policy.')
      setPolicy(json.policy)
      setNotice('Public sharing policy saved.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save policy.')
    } finally {
      setSaving(false)
    }
  }

  async function submitAdminRevoke() {
    if (!revokeTarget || revokeReason.trim().length < 5) {
      setError('Please enter a revocation reason (at least 5 characters).')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/admin/public-sharing/${encodeURIComponent(revokeTarget.id)}/revoke`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: revokeReason.trim() }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || 'Unable to revoke link.')
      setRevokeTarget(null)
      setRevokeReason('')
      setNotice('Public link permanently revoked. Owner cannot bypass without admin clearance.')
      await loadRecords(page, statusFilter, typeFilter, search)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to revoke link.')
    } finally {
      setSaving(false)
    }
  }

  async function submitAdminRestore() {
    if (!restoreTarget || restoreReason.trim().length < 5) {
      setError('Please enter a restoration reason (at least 5 characters).')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/admin/public-sharing/${encodeURIComponent(restoreTarget.id)}/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: restoreReason.trim() }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || 'Unable to restore sharing eligibility.')
      setRestoreTarget(null)
      setRestoreReason('')
      setNotice('Administrative restriction cleared. Old URL stays revoked; owner must give fresh consent for a new link.')
      await loadRecords(page, statusFilter, typeFilter, search)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to restore sharing eligibility.')
    } finally {
      setSaving(false)
    }
  }

  function toggleCategory(key: PublicSharingPolicyCategory, next: boolean, label: string) {
    const affected = summary?.byCategory[key] ?? 0
    const confirmMsg =
      !next && affected > 0
        ? `Disable "${label}"? ${affected} currently active public link${affected === 1 ? '' : 's'} will stop resolving immediately.`
        : undefined
    void savePolicy({ categories: { [key]: next } }, confirmMsg)
  }

  const groups: Array<'Student' | 'Faculty' | 'Events'> = ['Student', 'Faculty', 'Events']

  return (
    <section
      id="public-sharing-governance"
      aria-labelledby="public-sharing-heading"
      className="mt-8 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
        <div>
          <h2 id="public-sharing-heading" className="text-lg font-bold tracking-tight text-foreground">
            Public Sharing &amp; Privacy
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Centralized institutional controls for public credential verification links and event publicity.
            Individual privacy choices are always respected.
          </p>
        </div>
        {policy?.emergencySuspended && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-red-500/15 px-3 py-1 text-xs font-semibold text-red-700 dark:text-red-300">
            <ShieldAlert size={14} /> Public sharing suspended
          </span>
        )}
      </div>

      {error && (
        <p role="alert" className="mt-4 rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive">
          {error}
        </p>
      )}
      {notice && !error && (
        <p role="status" className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-sm text-emerald-800 dark:text-emerald-200">
          {notice}
        </p>
      )}

      {loading || !policy ? (
        <p className="py-8 text-center text-sm text-muted-foreground">Loading public sharing governance…</p>
      ) : (
        <div className="mt-5 space-y-6">
          {/* Summary Strip */}
          {summary && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {[
                { label: 'Effectively live', val: summary.effectivelyActive },
                { label: 'Technically active', val: summary.totalActive },
                { label: 'Paused links', val: summary.totalPaused },
                { label: 'Admin revoked', val: summary.totalAdminRevoked },
                { label: 'Expired links', val: summary.totalExpired },
              ].map((s) => (
                <div key={s.label} className="rounded-xl border border-border bg-muted/20 p-3.5">
                  <p className="text-2xl font-bold text-foreground">{s.val}</p>
                  <p className="text-xs text-muted-foreground">{s.label}</p>
                </div>
              ))}
            </div>
          )}

          {/* Emergency Suspension */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-red-500/25 bg-red-500/5 p-4">
            <div className="space-y-0.5">
              <p className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                <AlertTriangle size={15} className="text-red-600" /> Emergency suspension
              </p>
              <p className="text-xs text-muted-foreground">
                Immediately suspend all public credential pages, event pages, and Open Graph previews across this institution.
              </p>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                const next = !policy.emergencySuspended
                const affected = summary?.totalActive ?? 0
                void savePolicy(
                  { emergencySuspended: next },
                  next
                    ? `Suspend ALL public sharing immediately? ${affected} active public link${affected === 1 ? '' : 's'} will become unavailable.`
                    : 'Resume institutional public sharing? Previously revoked links will remain permanently revoked.',
                )
              }}
              className={`min-h-[40px] rounded-xl px-4 text-sm font-semibold transition disabled:opacity-50 ${
                policy.emergencySuspended
                  ? 'bg-[#132249] text-white hover:opacity-95'
                  : 'border border-red-500/40 bg-background text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/30'
              }`}
            >
              {policy.emergencySuspended ? 'Resume sharing' : 'Suspend all sharing'}
            </button>
          </div>

          {/* Category Controls */}
          <div className="grid gap-5 lg:grid-cols-3">
            {groups.map((grp) => (
              <div key={grp} className="space-y-3 rounded-xl border border-border p-4">
                <h3 className="text-sm font-semibold text-foreground">{grp}</h3>
                <div className="space-y-3">
                  {PUBLIC_SHARING_CATEGORY_META.filter((m) => m.group === grp).map((item) => {
                    const activeCount = summary?.byCategory[item.key] ?? 0
                    const checked = policy.categories[item.key]
                    return (
                      <label key={item.key} className="flex cursor-pointer items-start justify-between gap-3 text-sm">
                        <span className="min-w-0">
                          <span className="block font-medium text-foreground">{item.label}</span>
                          <span className="block text-xs text-muted-foreground">
                            {item.description}
                            {activeCount > 0 ? ` (${activeCount} active)` : ''}
                          </span>
                        </span>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={saving}
                          onChange={(e) => toggleCategory(item.key, e.target.checked, item.label)}
                          className="mt-1 h-4 w-4 shrink-0 accent-[#132249]"
                        />
                      </label>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>

          {/* Visibility & Expiration Policy */}
          <div className="grid gap-4 rounded-xl border border-border p-4 sm:grid-cols-2">
            <div className="space-y-2.5">
              <h3 className="text-sm font-semibold text-foreground">Branding visibility defaults</h3>
              <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                <input
                  type="checkbox"
                  checked={policy.showInstitutionName}
                  disabled={saving}
                  onChange={(e) => void savePolicy({ showInstitutionName: e.target.checked })}
                  className="h-4 w-4 accent-[#132249]"
                />
                <span>Allow institution name on public pages</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                <input
                  type="checkbox"
                  checked={policy.showInstitutionLogo}
                  disabled={saving}
                  onChange={(e) => void savePolicy({ showInstitutionLogo: e.target.checked })}
                  className="h-4 w-4 accent-[#132249]"
                />
                <span>Allow institution logo on public pages</span>
              </label>
            </div>
            <div className="space-y-2">
              <label htmlFor="default-link-expiry" className="block text-sm font-semibold text-foreground">
                Default public link expiration
              </label>
              <select
                id="default-link-expiry"
                value={policy.defaultLinkExpirationDays ?? ''}
                disabled={saving}
                onChange={(e) => {
                  const val = e.target.value ? Number(e.target.value) : null
                  void savePolicy({ defaultLinkExpirationDays: val })
                }}
                className="min-h-[40px] w-full rounded-xl border border-border bg-background px-3 text-sm"
              >
                <option value="">No automatic expiration</option>
                <option value="30">30 days</option>
                <option value="90">90 days</option>
                <option value="365">1 year (365 days)</option>
              </select>
              <p className="text-xs text-muted-foreground">
                Applies to newly created public links only. Separate from actual certificate expiration dates.
              </p>
            </div>
          </div>

          {/* Sprint 8.5B Publicity Controls (default OFF for privacy) */}
          <div className="rounded-xl border border-border bg-muted/20 p-4">
            <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <Lock size={12} /> Event Publicity &amp; Recognition Controls
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              {[
                {
                  key: 'approvedEventPhotos' as const,
                  label: 'Approved event photographs',
                  desc: 'Allow individually approved posters and photos on public event pages.',
                },
                {
                  key: 'winnerNameDisclosure' as const,
                  label: 'Winner name disclosure',
                  desc: 'Allow consented winner names and teams (default aggregate counts only).',
                },
                {
                  key: 'externalRegistrationUrls' as const,
                  label: 'External registration URLs',
                  desc: 'Allow approved HTTPS external registration links on upcoming events.',
                },
              ].map((ctrl) => (
                <label key={ctrl.key} className="flex cursor-pointer items-start justify-between gap-2.5 rounded-lg border border-border bg-background p-3 text-xs">
                  <span>
                    <span className="block font-semibold text-foreground">{ctrl.label}</span>
                    <span className="mt-0.5 block text-muted-foreground">{ctrl.desc}</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={policy.futureControls[ctrl.key]}
                    disabled={saving}
                    onChange={(e) =>
                      void savePolicy({
                        futureControls: { [ctrl.key]: e.target.checked },
                      })
                    }
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[#132249]"
                  />
                </label>
              ))}
            </div>
          </div>

          {/* Management Table */}
          <div className="space-y-3 border-t border-border pt-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-foreground">Active &amp; historical public links ({total})</h3>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        setPage(1)
                        void loadRecords(1, statusFilter, typeFilter, search)
                      }
                    }}
                    placeholder="Search ref…"
                    aria-label="Search public links"
                    className="min-h-[36px] rounded-lg border border-border bg-background pl-8 pr-3 text-xs"
                  />
                </div>
                <select
                  aria-label="Filter by status"
                  value={statusFilter}
                  onChange={(e) => {
                    const s = e.target.value as typeof statusFilter
                    setStatusFilter(s)
                    setPage(1)
                    void loadRecords(1, s, typeFilter, search)
                  }}
                  className="min-h-[36px] rounded-lg border border-border bg-background px-2.5 text-xs"
                >
                  <option value="ALL">All statuses</option>
                  <option value="ACTIVE">Active</option>
                  <option value="DISABLED">Paused</option>
                  <option value="ADMIN_REVOKED">Admin Revoked</option>
                  <option value="REVOKED">All Revoked</option>
                  <option value="EXPIRED">Expired</option>
                </select>
                <select
                  aria-label="Filter by category"
                  value={typeFilter}
                  onChange={(e) => {
                    const rt = e.target.value
                    setTypeFilter(rt)
                    setPage(1)
                    void loadRecords(1, statusFilter, rt, search)
                  }}
                  className="min-h-[36px] rounded-lg border border-border bg-background px-2.5 text-xs"
                >
                  <option value="ALL">All categories</option>
                  <option value="STUDENT_ACHIEVEMENT">Student Achievement</option>
                  <option value="STUDENT_CERTIFICATION">Student Certification</option>
                  <option value="FACULTY_RESEARCH_PAPER">Faculty Publication</option>
                  <option value="FACULTY_PATENT">Faculty Patent</option>
                  <option value="FACULTY_FDP">Faculty FDP</option>
                  <option value="FACULTY_CERTIFICATION">Faculty Certification</option>
                  <option value="ADMIN_EVENT_ANNOUNCEMENT">Event Announcement</option>
                  <option value="ADMIN_EVENT_HIGHLIGHTS">Event Highlights</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2.5 font-semibold">Ref</th>
                    <th className="px-3 py-2.5 font-semibold">Category</th>
                    <th className="px-3 py-2.5 font-semibold">Owner</th>
                    <th className="px-3 py-2.5 font-semibold">Token</th>
                    <th className="px-3 py-2.5 font-semibold">Effective Status</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {records.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                        No public links match these filters.
                      </td>
                    </tr>
                  ) : (
                    records.map((r) => (
                      <tr key={r.id}>
                        <td className="px-3 py-2.5 font-mono font-medium">{r.verificationRef}</td>
                        <td className="px-3 py-2.5">{r.recordType.toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}</td>
                        <td className="px-3 py-2.5">{r.ownerName}</td>
                        <td className="px-3 py-2.5 font-mono text-muted-foreground">{r.tokenMasked}</td>
                        <td className="px-3 py-2.5">
                          <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            r.effectiveStatus === 'ACTIVE'
                              ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                              : r.effectiveStatus === 'ADMIN_REVOKED' || r.effectiveStatus === 'REVOKED'
                                ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                                : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                          }`}>
                            {r.effectiveStatus === 'ACTIVE' ? <ShieldCheck size={11} /> : <ShieldOff size={11} />}
                            {r.effectiveStatus.replace(/_/g, ' ')}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          {r.status !== 'REVOKED' ? (
                            <button
                              type="button"
                              onClick={() => { setRevokeTarget(r); setRevokeReason('') }}
                              className="rounded-lg border border-red-500/30 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/30"
                            >
                              Revoke
                            </button>
                          ) : r.adminRevoked ? (
                            <button
                              type="button"
                              onClick={() => { setRestoreTarget(r); setRestoreReason('') }}
                              className="rounded-lg border border-border px-2.5 py-1 text-[11px] font-semibold text-foreground hover:bg-muted"
                            >
                              Restore eligibility
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {auditHistory.length > 0 && (
              <details className="rounded-xl border border-border p-3.5 text-xs">
                <summary className="cursor-pointer font-semibold text-foreground">
                  Recent governance audit history ({auditHistory.length})
                </summary>
                <ul className="mt-3 divide-y divide-border">
                  {auditHistory.map((a, i) => (
                    <li key={`${a.verificationRef}-${i}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <div>
                        <span className="font-mono font-semibold">{a.verificationRef}</span>{' '}
                        <span className="text-muted-foreground">· {a.action.replace(/_/g, ' ')}</span>
                        {a.note && <span className="block text-[11px] text-muted-foreground">{a.note}</span>}
                      </div>
                      <span className="text-[11px] text-muted-foreground">
                        {new Date(a.timestamp).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        </div>
      )}

      {/* Administrative Revocation Modal */}
      {revokeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-border bg-background p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-foreground">Administrative Revocation</h3>
            <p className="text-sm text-muted-foreground">
              Permanently revoke <strong className="font-mono text-foreground">{revokeTarget.verificationRef}</strong>.
              The academic record remains intact, and the owner will not be able to generate a replacement link without administrator clearance.
            </p>
            <textarea
              rows={3}
              value={revokeReason}
              onChange={(e) => setRevokeReason(e.target.value)}
              placeholder="Enter administrative revocation reason (min 5 characters)…"
              aria-label="Administrative revocation reason"
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setRevokeTarget(null)}
                className="min-h-[38px] rounded-xl border border-border px-4 text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving || revokeReason.trim().length < 5}
                onClick={() => void submitAdminRevoke()}
                className="min-h-[38px] rounded-xl bg-red-600 px-4 text-sm font-semibold text-white disabled:opacity-50"
              >
                {saving ? 'Revoking…' : 'Confirm Revoke'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Administrative Restoration Modal */}
      {restoreTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-border bg-background p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-foreground">Restore Sharing Eligibility</h3>
            <p className="text-sm text-muted-foreground">
              Clear the administrative restriction for <strong className="font-mono text-foreground">{restoreTarget.verificationRef}</strong>.
              The previously revoked URL stays permanently revoked and nothing is published automatically. The owner must provide fresh consent to generate a new link.
            </p>
            <textarea
              rows={3}
              value={restoreReason}
              onChange={(e) => setRestoreReason(e.target.value)}
              placeholder="Enter restoration reason (min 5 characters)…"
              aria-label="Administrative restoration reason"
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button type="button" disabled={saving} onClick={() => setRestoreTarget(null)} className="min-h-[38px] rounded-xl border border-border px-4 text-sm font-medium">
                Cancel
              </button>
              <button type="button" disabled={saving || restoreReason.trim().length < 5} onClick={() => void submitAdminRestore()} className="min-h-[38px] rounded-xl bg-[#132249] px-4 text-sm font-semibold text-white disabled:opacity-50">
                {saving ? 'Restoring…' : 'Confirm Restore'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
