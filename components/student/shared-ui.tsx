'use client'

import { useState, useTransition, type ReactNode } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  FileUp,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-react'
import type { StudentActionState } from '@/app/actions/student'
import {
  DocumentPreviewDrawer,
  VerificationBadge as SharedVerificationBadge,
} from '@/components/shared/attainly-ui'
import {
  SmartMultiDocumentField,
  SmartSingleDocumentField,
  type EvidenceUploadSnapshot,
  type SmartUploadActionHandle,
} from '@/components/shared/smart-evidence-uploader'

export const studentFieldClass =
  'mt-1.5 box-border min-h-12 w-full rounded-[11px] border border-[var(--input)] bg-[var(--surface)] px-3 py-2.5 text-base leading-normal text-[var(--ink)] outline-none transition placeholder:text-[var(--subtle)] focus-visible:border-[var(--focus)] focus-visible:ring-2 focus-visible:ring-[var(--focus)]/25 disabled:cursor-not-allowed disabled:opacity-70'

export const studentLabelClass =
  'block text-[15px] font-semibold leading-snug text-[var(--ink)]'

export const ACCREDITATION_CRITERIA = [
  { code: 'NAAC-1.3.2', label: 'NAAC 1.3.2: Value-Added Courses & Experiential Learning' },
  { code: 'NAAC-3.4.3', label: 'NAAC 3.4.3: Research Publications in UGC/Scopus Journals' },
  { code: 'NAAC-3.4.4', label: 'NAAC 3.4.4: Patents Published and Awarded' },
  { code: 'NAAC-5.2.1', label: 'NAAC 5.2.1: Placement & Internships of Students' },
  { code: 'NAAC-5.3.1', label: 'NAAC 5.3.1: Awards / Medals in Sports & Cultural Activities' },
  { code: 'NBA-PO-PSO', label: 'NBA PO/PSO: Program Outcomes & Attainment' },
]

export function ActionMessage({ state }: { state: StudentActionState }) {
  if (!state.message) return null
  const isError = state.status === 'error'
  return (
    <div
      role={isError ? 'alert' : 'status'}
      className={`mt-3 flex items-center gap-2.5 rounded-xl px-4 py-3 text-sm font-medium ${
        isError
          ? 'bg-[var(--status-rejected-bg)] text-[var(--status-rejected)]'
          : 'bg-[var(--status-verified-bg)] text-[var(--status-verified)]'
      }`}
    >
      {isError ? <AlertCircle size={16} className="shrink-0" /> : <CheckCircle2 size={16} className="shrink-0" />}
      <span>{state.message}</span>
    </div>
  )
}

export function VerificationBadge({
  status,
  rejectionReason,
  verifiedAt,
}: {
  status?: 'PENDING' | 'VERIFIED' | 'REJECTED' | string
  rejectionReason?: string | null
  verifiedAt?: Date | string | null
}) {
  if (!status) return <SharedVerificationBadge status="PENDING" />
  if (status === 'VERIFIED') {
    return (
      <span
        title={verifiedAt ? `Verified on ${new Date(verifiedAt).toLocaleDateString('en-GB', { timeZone: 'UTC' })}` : 'Verified'}
        className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-verified-bg)] px-3 py-1 text-[13px] font-semibold text-[var(--status-verified)]"
      >
        <CheckCircle2 size={13} aria-hidden="true" /> Verified
      </span>
    )
  }
  if (status === 'REJECTED') {
    return (
      <span
        title={rejectionReason ?? 'Needs changes'}
        className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-rejected-bg)] px-3 py-1 text-[13px] font-semibold text-[var(--status-rejected)]"
      >
        <AlertCircle size={13} aria-hidden="true" /> Needs changes
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-pending-bg)] px-3 py-1 text-[13px] font-semibold text-[var(--status-pending)]">
      <Clock size={13} aria-hidden="true" /> Pending review
    </span>
  )
}

export function ReviewerFeedbackBanner({
  status,
  rejectionReason,
}: {
  status?: string
  rejectionReason?: string | null
}) {
  if (status !== 'REJECTED' || !rejectionReason) return null
  return (
    <div
      role="alert"
      className="mt-2.5 flex items-start gap-2 rounded-lg border border-destructive/25 bg-[var(--status-rejected-bg)] px-3 py-2 text-xs text-[var(--status-rejected)]"
    >
      <AlertCircle size={14} className="mt-0.5 shrink-0" />
      <div>
        <strong>Reviewer feedback:</strong> {rejectionReason}
      </div>
    </div>
  )
}

export function DocumentPreviewLink({
  fileUrl,
  label = 'Preview document',
}: {
  fileUrl?: string | null
  label?: string
}) {
  const [open, setOpen] = useState(false)
  if (!fileUrl) return null
  const href = fileUrl.startsWith('http')
    ? fileUrl
    : `/api/documents?pathname=${encodeURIComponent(fileUrl)}&disposition=inline`
  const lower = fileUrl.toLowerCase()
  const mimeType = lower.endsWith('.png')
    ? 'image/png'
    : lower.endsWith('.jpg') || lower.endsWith('.jpeg')
      ? 'image/jpeg'
      : 'application/pdf'

  return (
    <>
      <span className="inline-flex items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
        >
          <Eye size={13} aria-hidden="true" /> {label}
        </button>
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          title="Open in new tab"
          aria-label={`Open ${label} in new tab`}
          className="text-muted-foreground hover:text-foreground"
        >
          <ExternalLink size={12} aria-hidden="true" />
        </a>
      </span>
      <DocumentPreviewDrawer
        open={open}
        title={label}
        documentUrl={href}
        mimeType={mimeType}
        onClose={() => setOpen(false)}
      />
    </>
  )
}

export function SingleDocumentUploadField(props: {
  id: string
  name: string
  label?: string
  defaultValue?: string
  buttonLabel?: string
  hideChrome?: boolean
  actionRef?: { current: SmartUploadActionHandle | null }
  onFileSelected?: (file: File) => void
  onFileCleared?: () => void
  onStatusChange?: (snapshot: EvidenceUploadSnapshot) => void
  onExistingDocumentSelected?: (doc: {
    id: string
    pathname: string
    originalFilename: string
    mimeType: string
    sizeBytes: number
  }) => void
}) {
  return <SmartSingleDocumentField {...props} />
}

export function MultiDocumentUploadField(props: {
  id: string
  name?: string
  label?: string
  defaultUrls?: string[]
}) {
  return <SmartMultiDocumentField {...props} />
}

export function ConfirmDeleteForm({
  id,
  action,
  onDelete,
  itemLabel = 'record',
}: {
  id: string
  action?: (formData: FormData) => void | Promise<void>
  onDelete?: (formData: FormData) => Promise<{ status: string; message?: string }>
  itemLabel?: string
}) {
  const [confirming, setConfirming] = useState(false)
  const [isPending, startTransition] = useTransition()
  const [deleteError, setDeleteError] = useState<string | null>(null)

  if (!confirming) {
    return (
      <div className="inline-flex flex-col items-end gap-1">
        <button
          type="button"
          onClick={() => {
            setDeleteError(null)
            setConfirming(true)
          }}
          className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-destructive transition hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Trash2 size={12} aria-hidden="true" /> Delete
        </button>
        {deleteError && (
          <span role="alert" className="text-[11px] text-destructive">
            {deleteError}
          </span>
        )}
      </div>
    )
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (isPending) return
        setDeleteError(null)
        const fd = new FormData(e.currentTarget)
        startTransition(async () => {
          try {
            if (onDelete) {
              const res = await onDelete(fd)
              if (res?.status === 'error') {
                setDeleteError(res.message || 'Unable to delete record.')
                setConfirming(false)
                return
              }
            } else if (action) {
              await action(fd)
            }
            setConfirming(false)
          } catch (err) {
            setDeleteError(err instanceof Error ? err.message : 'Unable to delete record.')
            setConfirming(false)
          }
        })
      }}
      className="inline-flex items-center gap-1.5"
    >
      <input type="hidden" name="id" value={id} />
      <button
        type="submit"
        disabled={isPending}
        aria-label={`Confirm delete ${itemLabel}`}
        className="inline-flex items-center gap-1 rounded-lg bg-destructive px-2.5 py-1 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-60"
      >
        {isPending && <Loader2 size={11} className="animate-spin" aria-hidden="true" />}
        {isPending ? 'Deleting…' : 'Confirm'}
      </button>
      <button
        type="button"
        disabled={isPending}
        onClick={() => setConfirming(false)}
        className="rounded-lg border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-muted disabled:opacity-50"
      >
        Cancel
      </button>
    </form>
  )
}

export function StudentSectionHeader({
  title,
  description,
  badge,
  action,
}: {
  title: string
  description: string
  badge?: string
  action?: ReactNode
}) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-[clamp(28px,3vw,36px)] font-bold leading-tight tracking-[-0.03em] text-[var(--ink)]">{title}</h1>
          {badge && (
            <span className="rounded-full bg-[var(--pale)] px-3 py-1 text-[13px] font-semibold text-[var(--focus)]">
              {badge}
            </span>
          )}
        </div>
        <p className="mt-1.5 text-[15px] text-[var(--subtle)]">{description}</p>
      </div>
      {action && <div className="flex items-center gap-2.5">{action}</div>}
    </div>
  )
}

/**
 * Collapsible form container so add forms do not permanently clutter the top of every list,
 * while remaining 1-click accessible on both desktop and mobile.
 */
export function CollapsibleFormCard({
  title,
  buttonLabel,
  defaultOpen = false,
  children,
}: {
  title: string
  buttonLabel: string
  defaultOpen?: boolean
  children: ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div className="mb-6 rounded-[20px] border border-[var(--stroke)] bg-[var(--surface)] shadow-[0_3px_6px_rgba(19,34,73,0.03)]">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6">
        <span className="text-[18px] font-semibold tracking-[-0.02em] text-[var(--ink)]">{title}</span>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[var(--ink)] px-4 text-[15px] font-semibold text-[var(--surface)] transition hover:bg-[#394edb] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
        >
          {open ? <X size={16} /> : <Plus size={16} />}
          {open ? 'Close' : buttonLabel}
        </button>
      </div>
      {open && <div className="border-t border-[var(--stroke)] p-5 sm:p-6">{children}</div>}
    </div>
  )
}
