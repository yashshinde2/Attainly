'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useActionState, useEffect, useState } from 'react'
import { CheckSquare, Clock, ExternalLink, Eye, History, Sparkles, UserCheck } from 'lucide-react'
import {
  assignVerificationReviewerAction,
  setVerificationStatusAction,
  type VerificationActionState,
} from '@/app/actions/verification'
import { DocumentPreviewDrawer } from '@/components/shared/attainly-ui'
import { AchievementEvidenceViewerModal } from '@/components/admin/achievement-evidence-viewer'
import { formatInstitutionTimestamp } from '@/lib/date-time'
import { VERIFICATION_ENTITY_GROUPS, VERIFICATION_ENTITY_OPTIONS } from '@/lib/classifications/catalog'
import { SmartSelect } from '@/components/ui/smart-select'
import type { VerificationCenterItem } from '@/lib/server/services/verification'

const initialState: VerificationActionState = { status: 'idle', message: '' }

function VerificationRow({
  item,
  reviewers,
  selected,
  onToggleSelect,
}: {
  item: VerificationCenterItem
  reviewers: Array<{ id: string; name: string }>
  selected: boolean
  onToggleSelect: (checked: boolean) => void
}) {
  const [approveState, approveAction, approvePending] = useActionState(setVerificationStatusAction, initialState)
  const [rejectState, rejectAction, rejectPending] = useActionState(setVerificationStatusAction, initialState)
  const [assignState, assignAction, assignPending] = useActionState(assignVerificationReviewerAction, initialState)
  const [showReject, setShowReject] = useState(false)
  const [reason, setReason] = useState('')
  const [previewOpen, setPreviewOpen] = useState(false)
  const [evidenceModalOpen, setEvidenceModalOpen] = useState(false)

  const previewHref = item.fileUrl
    ? item.fileUrl.startsWith('http')
      ? item.fileUrl
      : `/api/documents?pathname=${encodeURIComponent(item.fileUrl)}&disposition=inline`
    : null
  const previewMime = item.fileUrl?.toLowerCase().endsWith('.png')
    ? 'image/png'
    : item.fileUrl?.toLowerCase().match(/\.(jpg|jpeg)$/)
      ? 'image/jpeg'
      : 'application/pdf'

  return (
    <div className="flex flex-col gap-3 rounded-[20px] border border-border bg-card p-5 shadow-[0_3px_6px_rgba(19,34,73,0.03)]">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="checkbox"
              checked={selected}
              onChange={(e) => onToggleSelect(e.target.checked)}
              aria-label={`Select ${item.title}`}
              className="size-4 rounded border-input"
            />
            <span className="rounded-full bg-secondary px-3 py-0.5 text-[13px] font-semibold text-secondary-foreground">
              {item.itemType.replace(/_/g, ' ')}
            </span>
            {item.isOverdue && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-pending-bg)] px-3 py-0.5 text-[13px] font-semibold text-[var(--status-pending)]">
                <Clock size={12} /> Overdue (&gt;7d)
              </span>
            )}
            <h3 className="text-base font-semibold text-foreground">{item.title}</h3>
          </div>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Submitted by <strong className="text-foreground">{item.studentName}</strong> ({item.studentEmail})
            {item.enrollmentNumber && ` · ${item.enrollmentNumber}`}
            {' · '}
            {formatInstitutionTimestamp(item.submittedAt)}
          </p>
          {item.details && <p className="mt-1 text-sm text-foreground/85">{item.details}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-4">
            {previewHref && (
              <span className="inline-flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewOpen(true)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  <Eye size={13} /> Preview Evidence
                </button>
                <a
                  href={previewHref}
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Open evidence in new tab"
                  className="text-muted-foreground hover:text-foreground"
                >
                  <ExternalLink size={12} />
                </a>
              </span>
            )}
            {item.itemType === 'ACHIEVEMENT' && (
              <button
                type="button"
                onClick={() => setEvidenceModalOpen(true)}
                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
              >
                <Eye size={13} /> Inspect Evidence &amp; History
              </button>
            )}
            {item.assignedReviewerName && (
              <span className="inline-flex items-center gap-1 text-xs text-[var(--status-verified)]">
                <UserCheck size={13} /> Assigned to: {item.assignedReviewerName}
              </span>
            )}
          </div>
        </div>

        <DocumentPreviewDrawer
          open={previewOpen}
          title={`${item.title} — Evidence`}
          documentUrl={previewHref}
          mimeType={previewMime}
          onClose={() => setPreviewOpen(false)}
        />
        {evidenceModalOpen && item.itemType === 'ACHIEVEMENT' && (
          <AchievementEvidenceViewerModal
            achievementId={item.id}
            onClose={() => setEvidenceModalOpen(false)}
          />
        )}

        <div className="flex flex-col items-end gap-2">
          <div className="flex items-center gap-2">
            <form action={approveAction}>
              <input type="hidden" name="itemId" value={item.id} />
              <input type="hidden" name="itemType" value={item.itemType} />
              <input type="hidden" name="status" value="VERIFIED" />
              <input type="hidden" name="expectedVersion" value={item.version} />
              <button
                type="submit"
                disabled={approvePending || rejectPending}
                className="min-h-[44px] rounded-[11px] bg-[#0e6b63] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#0b5851] disabled:opacity-60"
              >
                {approvePending ? 'Saving…' : 'Approve'}
              </button>
            </form>
            <button
              type="button"
              onClick={() => setShowReject((v) => !v)}
              className="min-h-[44px] rounded-[11px] border border-destructive/40 bg-destructive/10 px-4 py-2 text-sm font-semibold text-destructive transition hover:bg-destructive/20"
            >
              {showReject ? 'Cancel' : 'Request Correction / Reject'}
            </button>
          </div>

          <form action={assignAction} className="flex items-center gap-1.5">
            <input type="hidden" name="itemId" value={item.id} />
            <input type="hidden" name="itemType" value={item.itemType} />
            <select
              name="assignedToUserId"
              aria-label={`Assign reviewer for ${item.title}`}
              defaultValue={item.assignedToUserId ?? ''}
              className="min-h-[44px] rounded-[10px] border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="">Assign reviewer…</option>
              {reviewers.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
            <button
              type="submit"
              disabled={assignPending}
              className="min-h-[44px] rounded-[10px] border border-border px-3.5 py-2 text-sm font-medium hover:bg-muted"
            >
              Assign
            </button>
          </form>
        </div>
      </div>

      {showReject && (
        <form action={rejectAction} className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <input type="hidden" name="itemId" value={item.id} />
          <input type="hidden" name="itemType" value={item.itemType} />
          <input type="hidden" name="status" value="REJECTED" />
          <input type="hidden" name="expectedVersion" value={item.version} />
          <input
            type="text"
            name="rejectionReason"
            aria-label="Correction feedback or rejection reason"
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Correction feedback / rejection reason (required)"
            className="min-h-[44px] w-full min-w-0 rounded-[10px] border border-input bg-background px-3.5 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-w-[240px] sm:flex-1"
          />
          <button
            type="submit"
            disabled={rejectPending || !reason.trim()}
            className="min-h-[44px] w-full rounded-[10px] bg-destructive px-4 py-2 text-sm font-semibold text-destructive-foreground disabled:opacity-60 sm:w-auto"
          >
            {rejectPending ? 'Submitting…' : 'Send Feedback & Reject'}
          </button>
        </form>
      )}

      {approveState.status === 'error' && <p className="text-xs text-destructive">{approveState.message}</p>}
      {rejectState.status === 'error' && <p className="text-xs text-destructive">{rejectState.message}</p>}
      {assignState.status === 'error' && <p className="text-xs text-destructive">{assignState.message}</p>}
    </div>
  )
}

export function AdminVerificationCenterClient({
  items,
  totalCount,
  page,
  pageSize,
  reviewers,
  history,
  filters,
  quickViewCounts,
}: {
  items: VerificationCenterItem[]
  totalCount: number
  page: number
  pageSize: number
  reviewers: Array<{ id: string; name: string }>
  history: Array<{
    id: string
    itemType: string
    itemId: string
    action: string
    actorName: string
    assignedToName: string | null
    comment: string | null
    createdAt: Date
  }>
  filters: Record<string, string>
  quickViewCounts?: {
    allPending: number
    unassigned?: number
    assignedToMe: number
    overdue: number
    missingEvidence?: number
  }
}) {
  const router = useRouter()
  const [selectedKeys, setSelectedKeys] = useState<string[]>([])
  const [bulkReason, setBulkReason] = useState('')
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulkFeedback, setBulkFeedback] = useState<string | null>(null)
  const [selectedItemType, setSelectedItemType] = useState(filters.itemType ?? '')
  useEffect(() => {
    setSelectedItemType(filters.itemType ?? '')
  }, [filters.itemType])

  const filterKey = `${page}|${filters.itemType ?? ''}|${filters.departmentId ?? ''}|${filters.academicYear ?? ''}|${filters.overdueOnly ?? ''}|${filters.assignedToMe ?? ''}|${filters.unassignedOnly ?? ''}|${filters.missingEvidenceOnly ?? ''}`
  useEffect(() => {
    setSelectedKeys([])
  }, [filterKey])

  useEffect(() => {
    const validKeys = new Set(items.map((i) => `${i.itemType}::${i.id}`))
    setSelectedKeys((prev) => {
      const next = prev.filter((k) => validKeys.has(k))
      return next.length === prev.length ? prev : next
    })
  }, [items])

  const keyOf = (i: VerificationCenterItem) => `${i.itemType}::${i.id}`
  const selectedItems = items.filter((i) => selectedKeys.includes(keyOf(i)))
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize))
  const rangeStart = totalCount === 0 || items.length === 0 ? 0 : (page - 1) * pageSize + 1
  const rangeEnd = totalCount === 0 || items.length === 0 ? 0 : (page - 1) * pageSize + items.length

  const buildPageHref = (targetPage: number) => {
    const sp = new URLSearchParams()
    if (filters.itemType) sp.set('itemType', filters.itemType)
    if (filters.departmentId) sp.set('departmentId', filters.departmentId)
    if (filters.academicYear) sp.set('academicYear', filters.academicYear)
    if (filters.overdueOnly) sp.set('overdueOnly', filters.overdueOnly)
    if (filters.assignedToMe) sp.set('assignedToMe', filters.assignedToMe)
    if (filters.unassignedOnly) sp.set('unassignedOnly', filters.unassignedOnly)
    if (filters.missingEvidenceOnly) sp.set('missingEvidenceOnly', filters.missingEvidenceOnly)
    if (targetPage > 1) sp.set('page', String(targetPage))
    const qs = sp.toString()
    return qs ? `/admin/verifications?${qs}` : '/admin/verifications'
  }

  const runBulkDecision = async (decision: 'VERIFIED' | 'REJECTED') => {
    if (selectedItems.length === 0) return
    setBulkBusy(true)
    setBulkFeedback(null)
    try {
      const res = await fetch('/api/admin/verifications/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'decide',
          decision,
          rejectionReason: decision === 'REJECTED' ? bulkReason : null,
          items: selectedItems.map((i) => ({
            itemType: i.itemType,
            itemId: i.id,
            expectedVersion: i.version,
          })),
        }),
      })
      const json = (await res.json()) as {
        error?: string
        succeededCount?: number
        failedCount?: number
        results?: Array<{ itemType: string; itemId: string; status: 'SUCCEEDED' | 'FAILED'; error?: string }>
      }
      if (!res.ok) throw new Error(json.error || 'Bulk action failed.')
      const failedResults = (json.results ?? []).filter((r) => r.status === 'FAILED')
      if (failedResults.length > 0) {
        const failedSet = new Set(failedResults.map((r) => `${r.itemType}::${r.itemId}`))
        setSelectedKeys((prev) => prev.filter((k) => failedSet.has(k)))
        const firstErr = failedResults[0]?.error ? ` (${failedResults[0].error})` : ''
        setBulkFeedback(
          `Bulk ${decision}: ${json.succeededCount ?? 0} succeeded, ${failedResults.length} failed${firstErr}. Failed items remain selected for retry.`,
        )
      } else {
        setBulkFeedback(`Bulk ${decision}: ${json.succeededCount ?? 0} succeeded, 0 failed.`)
        setSelectedKeys([])
        setBulkReason('')
      }
      router.refresh()
    } catch (err) {
      setBulkFeedback(err instanceof Error ? err.message : 'Bulk action failed.')
    } finally {
      setBulkBusy(false)
    }
  }

  const runAutoAssign = async () => {
    setBulkBusy(true)
    setBulkFeedback(null)
    try {
      const res = await fetch('/api/admin/verifications/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'auto_assign' }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Auto-assign failed.')
      setBulkFeedback(
        `Applied assignment rules to ${json.assignedCount} unassigned item(s) across your authorized pending queue.`,
      )
      router.refresh()
    } catch (err) {
      setBulkFeedback(err instanceof Error ? err.message : 'Auto-assign failed.')
    } finally {
      setBulkBusy(false)
    }
  }

  return (
    <div className="mt-6 flex flex-col gap-6">
      <section className="rounded-2xl border border-border bg-card p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-semibold">Centralized Verification Center</h1>
            <p className="text-sm text-muted-foreground">
              {totalCount === 0
                ? '0 pending claims'
                : `Showing ${rangeStart}–${rangeEnd} of ${totalCount} pending ${totalCount === 1 ? 'claim' : 'claims'}`}{' '}
              &bull; Self-verification is blocked
            </p>
          </div>
          <button
            type="button"
            disabled={bulkBusy}
            onClick={runAutoAssign}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-3 py-1.5 text-xs font-semibold hover:bg-muted"
          >
            <Sparkles size={13} /> Apply Assignment Rules
          </button>
        </div>

        {items.length > 0 && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/30 p-3 text-xs">
            <label className="inline-flex min-h-[44px] items-center gap-2.5 text-sm font-semibold">
              <input
                type="checkbox"
                checked={items.length > 0 && selectedKeys.length === items.length}
                onChange={(e) => setSelectedKeys(e.target.checked ? items.map(keyOf) : [])}
                className="size-4 accent-indigo-600"
              />
              <span>Select this page ({selectedKeys.length} selected)</span>
            </label>
            {selectedKeys.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => runBulkDecision('VERIFIED')}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700"
                >
                  <CheckSquare size={13} /> Bulk Approve ({selectedKeys.length})
                </button>
                <input
                  value={bulkReason}
                  onChange={(e) => setBulkReason(e.target.value)}
                  placeholder="Bulk correction reason..."
                  className="rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  disabled={bulkBusy || !bulkReason.trim()}
                  onClick={() => runBulkDecision('REJECTED')}
                  className="rounded-lg bg-destructive px-3 py-1.5 font-semibold text-white disabled:opacity-50"
                >
                  Bulk Request Correction
                </button>
              </div>
            )}
          </div>
        )}
        {bulkFeedback && (
          <p role="status" className="mb-3 rounded-lg bg-primary/10 px-3 py-2 text-xs font-medium text-primary">
            {bulkFeedback}
          </p>
        )}

        {quickViewCounts && (() => {
          const buildViewHref = (view: 'all' | 'unassigned' | 'assigned' | 'overdue' | 'missing-evidence') => {
            const sp = new URLSearchParams()
            if (filters.departmentId) sp.set('departmentId', filters.departmentId)
            if (filters.academicYear) sp.set('academicYear', filters.academicYear)
            if (filters.itemType) sp.set('itemType', filters.itemType)
            if (view === 'unassigned') sp.set('unassignedOnly', '1')
            if (view === 'assigned') sp.set('assignedToMe', '1')
            if (view === 'overdue') sp.set('overdueOnly', '1')
            if (view === 'missing-evidence') sp.set('missingEvidenceOnly', '1')
            const qs = sp.toString()
            return qs ? `/admin/verifications?${qs}` : '/admin/verifications'
          }
          const isUnassigned = filters.unassignedOnly === '1'
          const isAssigned = filters.assignedToMe === '1'
          const isOverdue = filters.overdueOnly === '1'
          const isMissingEvidence = filters.missingEvidenceOnly === '1'
          const isAll = !isUnassigned && !isAssigned && !isOverdue && !isMissingEvidence
          const pillCls = (active: boolean) =>
            `inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
              active
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-background text-foreground hover:bg-muted'
            }`
          return (
            <nav aria-label="Verification quick views" className="mb-3 flex items-center gap-2 overflow-x-auto pb-1">
              <Link href={buildViewHref('all')} className={pillCls(isAll)}>
                <span>All Pending</span>
                <span className="rounded-full bg-black/10 px-1.5 py-0.5 text-[10px] dark:bg-white/15">
                  {quickViewCounts.allPending}
                </span>
              </Link>
              {typeof quickViewCounts.unassigned === 'number' && (
                <Link href={buildViewHref('unassigned')} className={pillCls(isUnassigned)}>
                  <span>Unassigned</span>
                  <span className="rounded-full bg-black/10 px-1.5 py-0.5 text-[10px] dark:bg-white/15">
                    {quickViewCounts.unassigned}
                  </span>
                </Link>
              )}
              <Link href={buildViewHref('assigned')} className={pillCls(isAssigned)}>
                <span>Assigned to Me</span>
                <span className="rounded-full bg-black/10 px-1.5 py-0.5 text-[10px] dark:bg-white/15">
                  {quickViewCounts.assignedToMe}
                </span>
              </Link>
              <Link href={buildViewHref('overdue')} className={pillCls(isOverdue)}>
                <span>Overdue (&gt;7d)</span>
                <span className="rounded-full bg-black/10 px-1.5 py-0.5 text-[10px] dark:bg-white/15">
                  {quickViewCounts.overdue}
                </span>
              </Link>
              {typeof quickViewCounts.missingEvidence === 'number' && (
                <Link href={buildViewHref('missing-evidence')} className={pillCls(isMissingEvidence)}>
                  <span>Missing Evidence</span>
                  <span className="rounded-full bg-black/10 px-1.5 py-0.5 text-[10px] dark:bg-white/15">
                    {quickViewCounts.missingEvidence}
                  </span>
                </Link>
              )}
            </nav>
          )
        })()}

        <form action="/admin/verifications" method="GET" className="mb-5 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-muted/20 p-3.5 text-sm">
          {filters.departmentId && <input type="hidden" name="departmentId" value={filters.departmentId} />}
          {filters.academicYear && <input type="hidden" name="academicYear" value={filters.academicYear} />}
          <div className="min-w-[230px]">
            <SmartSelect
              name="itemType"
              ariaLabel="Filter by record type"
              value={selectedItemType}
              onChange={(nextVal) => setSelectedItemType(nextVal)}
              options={VERIFICATION_ENTITY_OPTIONS}
              groups={VERIFICATION_ENTITY_GROUPS}
              allOptionLabel="All Record Types"
              placeholder="All Record Types"
              searchPlaceholder="Search record type (e.g. patent, FDP)…"
              allowClear
            />
          </div>
          <label className="inline-flex items-center gap-1.5">
            <input type="checkbox" name="overdueOnly" value="1" defaultChecked={filters.overdueOnly === '1'} className="accent-indigo-600" />
            Overdue (&gt;7 days)
          </label>
          <label className="inline-flex items-center gap-1.5">
            <input type="checkbox" name="assignedToMe" value="1" defaultChecked={filters.assignedToMe === '1'} className="accent-indigo-600" />
            Assigned to me
          </label>
          <button type="submit" className="rounded-xl bg-primary px-3.5 py-2 font-semibold text-white">Filter</button>
          <Link href="/admin/verifications" className="rounded-xl border border-border px-3 py-2">Reset</Link>
        </form>

        {items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
            No pending verification items match the selected filters.
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {items.map((item) => {
              const k = keyOf(item)
              return (
                <VerificationRow
                  key={`${item.itemType}-${item.id}`}
                  item={item}
                  reviewers={reviewers}
                  selected={selectedKeys.includes(k)}
                  onToggleSelect={(checked) =>
                    setSelectedKeys((prev) => (checked ? [...prev, k] : prev.filter((x) => x !== k)))
                  }
                />
              )
            })}
          </div>
        )}

        {totalPages > 1 && (
          <nav aria-label="Verification pagination" className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-sm">
            <span className="text-muted-foreground">
              Page {page} of {totalPages} ({totalCount} total)
            </span>
            <div className="flex items-center gap-2">
              {page > 1 ? (
                <Link
                  href={buildPageHref(page - 1)}
                  className="inline-flex min-h-[40px] items-center rounded-xl border border-border px-3.5 font-medium hover:bg-muted"
                >
                  Previous
                </Link>
              ) : (
                <span className="inline-flex min-h-[40px] items-center rounded-xl border border-border/50 px-3.5 text-muted-foreground/50">
                  Previous
                </span>
              )}
              {page < totalPages ? (
                <Link
                  href={buildPageHref(page + 1)}
                  className="inline-flex min-h-[40px] items-center rounded-xl border border-border px-3.5 font-medium hover:bg-muted"
                >
                  Next
                </Link>
              ) : (
                <span className="inline-flex min-h-[40px] items-center rounded-xl border border-border/50 px-3.5 text-muted-foreground/50">
                  Next
                </span>
              )}
            </div>
          </nav>
        )}
      </section>

      {/* Verification Audit History */}
      <section className="rounded-2xl border border-border bg-card p-5">
        <div className="mb-3 flex items-center gap-2">
          <History size={16} className="text-indigo-600" />
          <h3 className="text-sm font-semibold">Recent Verification History</h3>
        </div>
        {history.length === 0 ? (
          <p className="text-xs text-muted-foreground">No verification audit entries recorded yet.</p>
        ) : (
          <div className="divide-y divide-border text-xs">
            {history.map((h) => (
              <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div>
                  <span className="font-semibold text-foreground">{h.actorName}</span>{' '}
                  <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-semibold">{h.action}</span>{' '}
                  <span className="text-muted-foreground">{h.itemType.replace(/_/g, ' ')}</span>
                  {h.assignedToName && <span> &rarr; {h.assignedToName}</span>}
                  {h.comment && <span className="ml-2 italic text-muted-foreground">&ldquo;{h.comment}&rdquo;</span>}
                </div>
                <span className="text-muted-foreground">{new Date(h.createdAt).toLocaleString('en-GB', { timeZone: 'UTC' })}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
