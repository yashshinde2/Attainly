'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Check, CheckCircle2, Info, PenLine } from 'lucide-react'
import type {
  CertificationExtractionCandidates,
  ExtractedFieldState,
  ExtractionRegion,
} from '@/lib/document-extraction/types'

function RegionCropPreview({
  imageUrl,
  region,
}: {
  imageUrl: string
  region: ExtractionRegion
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let active = true
    const img = new Image()
    img.onload = () => {
      if (!active || !canvasRef.current) return
      const pad = 12
      const sx = Math.max(0, Math.floor(region.x - pad))
      const sy = Math.max(0, Math.floor(region.y - pad))
      const sw = Math.max(1, Math.min(img.naturalWidth - sx, Math.ceil(region.width + pad * 2)))
      const sh = Math.max(1, Math.min(img.naturalHeight - sy, Math.ceil(region.height + pad * 2)))
      const targetW = Math.min(360, sw)
      const targetH = Math.max(24, Math.round((sh / sw) * targetW))
      const c = canvasRef.current
      c.width = targetW
      c.height = targetH
      const ctx = c.getContext('2d')
      if (!ctx) return
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, targetW, targetH)
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH)
      setReady(true)
    }
    img.src = imageUrl
    return () => {
      active = false
    }
  }, [imageUrl, region])

  return (
    <div className={ready ? 'mt-1.5 overflow-hidden rounded border border-[var(--stroke)] bg-white p-1' : 'hidden'}>
      <p className="mb-1 text-[10px] font-medium text-[var(--subtle)]">Original image region</p>
      <canvas ref={canvasRef} className="max-h-14 w-auto max-w-full" />
    </div>
  )
}

export type CertificationFieldKey =
  | 'name'
  | 'issuer'
  | 'credentialId'
  | 'credentialUrl'
  | 'issuedAt'
  | 'expiresAt'
  | 'duration'
  | 'skillsEarned'

export interface AppliedCertificationValues {
  name?: string
  issuer?: string
  credentialId?: string
  credentialUrl?: string
  issuedAt?: string
  expiresAt?: string
  duration?: string
  skillsEarned?: string
}

const FIELD_META: ReadonlyArray<{
  key: CertificationFieldKey
  label: string
}> = [
  { key: 'name', label: 'Certificate Name' },
  { key: 'issuer', label: 'Issuing Organization' },
  { key: 'credentialId', label: 'Credential ID' },
  { key: 'credentialUrl', label: 'Verification URL' },
  { key: 'issuedAt', label: 'Issue Date' },
  { key: 'expiresAt', label: 'Expiry Date' },
  { key: 'duration', label: 'Duration' },
  { key: 'skillsEarned', label: 'Skills Earned' },
]

function StateBadge({ state }: { state: ExtractedFieldState }) {
  if (state === 'extracted') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-verified-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--status-verified)]">
        <CheckCircle2 size={11} aria-hidden="true" /> Extracted
      </span>
    )
  }
  if (state === 'needs-review') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-pending-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--status-pending)]">
        <AlertTriangle size={11} aria-hidden="true" /> Needs review
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-[var(--subtle)]">
      <PenLine size={11} aria-hidden="true" /> Enter manually
    </span>
  )
}

function formatCandidateValue(
  candidates: CertificationExtractionCandidates,
  key: CertificationFieldKey,
): string {
  if (key === 'skillsEarned') {
    return candidates.skillsEarned?.value?.join(', ') ?? ''
  }
  return candidates[key]?.value ?? ''
}

export interface ExtractionReviewProps {
  candidates: CertificationExtractionCandidates
  methodLabel: string
  existingValues: AppliedCertificationValues
  expectedStudentName?: string | null
  sourcePreviewUrl?: string | null
  sourceIsImage?: boolean
  onApply: (values: AppliedCertificationValues) => void
  onDismiss: () => void
}

export function ExtractionReview({
  candidates,
  methodLabel,
  existingValues,
  expectedStudentName,
  sourcePreviewUrl,
  sourceIsImage = false,
  onApply,
  onDismiss,
}: ExtractionReviewProps) {
  const [edited, setEdited] = useState<AppliedCertificationValues>({})
  const [selected, setSelected] = useState<Record<CertificationFieldKey, boolean>>({
    name: false,
    issuer: false,
    credentialId: false,
    credentialUrl: false,
    issuedAt: false,
    expiresAt: false,
    duration: false,
    skillsEarned: false,
  })
  const [confirmOverwrite, setConfirmOverwrite] = useState(false)

  useEffect(() => {
    const nextEdited: AppliedCertificationValues = {}
    const nextSelected: Record<CertificationFieldKey, boolean> = {
      name: false,
      issuer: false,
      credentialId: false,
      credentialUrl: false,
      issuedAt: false,
      expiresAt: false,
      duration: false,
      skillsEarned: false,
    }

    for (const { key } of FIELD_META) {
      const value = formatCandidateValue(candidates, key)
      nextEdited[key] = value
      const candidate = candidates[key]
      if (candidate && value.trim().length > 0 && candidate.state === 'extracted') {
        nextSelected[key] = true
      }
    }

    setEdited(nextEdited)
    setSelected(nextSelected)
    setConfirmOverwrite(false)
  }, [candidates])

  const selectedWithValues = useMemo(
    () =>
      FIELD_META.filter(({ key }) => selected[key] && (edited[key] ?? '').trim().length > 0).map(
        ({ key, label }) => ({ key, label, value: (edited[key] ?? '').trim() }),
      ),
    [selected, edited],
  )

  const overwriteTargets = useMemo(
    () =>
      selectedWithValues.filter(({ key, value }) => {
        const cur = (existingValues[key] ?? '').trim()
        return cur.length > 0 && cur !== value
      }),
    [selectedWithValues, existingValues],
  )

  const recipientMismatchWarning = useMemo(() => {
    const extracted = candidates.recipientName?.value?.trim()
    const expected = expectedStudentName?.trim()
    if (!extracted || !expected) return null
    const exTokens = extracted.toLowerCase().split(/\s+/).filter((t) => t.length > 2)
    const expLower = expected.toLowerCase()
    const hasMatch = exTokens.some((token) => expLower.includes(token))
    if (hasMatch) return null
    return `Certificate recipient appears to be "${extracted}", which differs from your account name (${expected}). Verify this certificate belongs to you. Your account identity will not be changed.`
  }, [candidates.recipientName, expectedStudentName])

  const handleApplyClick = () => {
    if (selectedWithValues.length === 0) return
    if (overwriteTargets.length > 0 && !confirmOverwrite) {
      setConfirmOverwrite(true)
      return
    }
    const payload: AppliedCertificationValues = {}
    for (const item of selectedWithValues) {
      payload[item.key] = item.value
    }
    onApply(payload)
    setConfirmOverwrite(false)
  }

  return (
    <div className="min-w-0 max-w-full overflow-hidden rounded-xl border border-[var(--focus)]/30 bg-[var(--pale)]/35 p-3 sm:p-4">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-[var(--ink)]">
            Review extracted certificate details
          </h3>
          <p className="mt-0.5 break-words text-xs text-[var(--subtle)]">
            Source: {methodLabel} · Review suggestions below before applying them to the form. Accreditation criterion is never auto-filled.
          </p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="shrink-0 text-xs font-medium text-[var(--subtle)] hover:text-[var(--ink)]"
        >
          Hide review
        </button>
      </div>

      {recipientMismatchWarning && (
        <div
          role="alert"
          className="mt-3 flex min-w-0 items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{recipientMismatchWarning}</span>
        </div>
      )}

      {candidates.warnings.length > 0 && (
        <div className="mt-3 min-w-0 space-y-1 rounded-lg border border-[var(--stroke)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--subtle)]">
          {candidates.warnings.map((w, idx) => (
            <p key={idx} className="flex min-w-0 items-start gap-1.5">
              <Info size={13} className="mt-0.5 shrink-0 text-[var(--status-pending)]" aria-hidden="true" />
              <span className="min-w-0 break-words">{w}</span>
            </p>
          ))}
        </div>
      )}

      <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {FIELD_META.map(({ key, label }) => {
          const candidate = candidates[key]
          const value = edited[key] ?? ''
          const state: ExtractedFieldState = candidate ? candidate.state : 'manual'
          const canSelect = value.trim().length > 0

          return (
            <div
              key={key}
              className="min-w-0 overflow-hidden rounded-lg border border-[var(--stroke)] bg-[var(--surface)] p-2.5"
            >
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-1.5">
                <label className="inline-flex min-w-0 cursor-pointer items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
                  <input
                    type="checkbox"
                    checked={Boolean(selected[key] && canSelect)}
                    disabled={!canSelect}
                    onChange={(e) => {
                      setConfirmOverwrite(false)
                      setSelected((prev) => ({ ...prev, [key]: e.target.checked }))
                    }}
                    className="h-3.5 w-3.5 shrink-0 rounded border-[var(--input)]"
                  />
                  <span className="break-words">{label}</span>
                </label>
                <span className="shrink-0">
                  <StateBadge state={state} />
                </span>
              </div>

              <input
                type={key === 'issuedAt' || key === 'expiresAt' ? 'date' : 'text'}
                value={value}
                onChange={(e) => {
                  const nextVal = e.target.value
                  setConfirmOverwrite(false)
                  setEdited((prev) => ({ ...prev, [key]: nextVal }))
                  if (nextVal.trim().length > 0) {
                    setSelected((prev) => ({ ...prev, [key]: true }))
                  }
                }}
                placeholder={state === 'manual' ? 'Enter manually in the form' : 'Edit value…'}
                className="mt-1.5 box-border w-full min-w-0 rounded-md border border-[var(--input)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--ink)] outline-none focus-visible:border-[var(--focus)] focus-visible:ring-2 focus-visible:ring-[var(--focus)]/20"
              />

              {candidate?.warning && (
                <p className="mt-1 text-[11px] text-[var(--status-pending)]">{candidate.warning}</p>
              )}
              {key === 'credentialId' &&
                sourceIsImage &&
                sourcePreviewUrl &&
                candidate?.region && (
                  <RegionCropPreview imageUrl={sourcePreviewUrl} region={candidate.region} />
                )}
              {key === 'credentialUrl' && value.trim() && (
                <p className="mt-1 text-[11px] text-[var(--subtle)]">
                  Verify this link manually before submitting. Attainly never opens extracted links automatically.
                </p>
              )}
            </div>
          )
        })}
      </div>

      {confirmOverwrite && overwriteTargets.length > 0 && (
        <div
          role="alert"
          className="mt-3 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
        >
          Applying will replace existing values for:{' '}
          <strong>{overwriteTargets.map((t) => t.label).join(', ')}</strong>. Click &ldquo;Confirm &amp; Apply&rdquo; to overwrite or uncheck fields you want to keep.
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={onDismiss}
          className="min-h-9 rounded-lg border border-[var(--input)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--ink)] hover:bg-muted"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={selectedWithValues.length === 0}
          onClick={handleApplyClick}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
        >
          <Check size={14} aria-hidden="true" />
          {confirmOverwrite
            ? 'Confirm & Apply'
            : `Apply Selected (${selectedWithValues.length})`}
        </button>
      </div>
    </div>
  )
}
