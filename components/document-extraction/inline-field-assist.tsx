'use client'

import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, CheckCircle2, ChevronDown, Info, PenLine, X } from 'lucide-react'
import type {
  CertificationExtractionCandidates,
  ExtractedFieldCandidate,
  ExtractionRegion,
  FieldOrigin,
} from '@/lib/document-extraction/types'

function InlineRegionCropPreview({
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
      const targetW = Math.min(320, sw)
      const targetH = Math.max(22, Math.round((sh / sw) * targetW))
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
      <canvas ref={canvasRef} className="max-h-12 w-auto max-w-full" />
    </div>
  )
}

export function FieldOriginPill({
  origin,
  needsReview,
}: {
  origin: FieldOrigin
  needsReview?: boolean
}) {
  if (needsReview) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-pending-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--status-pending)]">
        <AlertTriangle size={10} aria-hidden="true" /> Needs review
      </span>
    )
  }
  if (origin === 'auto-extracted') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-verified-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--status-verified)]">
        <CheckCircle2 size={10} aria-hidden="true" /> Auto-filled
      </span>
    )
  }
  if (origin === 'accepted-suggestion') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-verified-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--status-verified)]">
        <Check size={10} aria-hidden="true" /> Confirmed
      </span>
    )
  }
  if (origin === 'manual-corrected') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-[var(--subtle)]">
        <PenLine size={10} aria-hidden="true" /> Manually edited
      </span>
    )
  }
  return null
}

export function InlineFieldSuggestion({
  candidate,
  displayValue,
  dismissed,
  sourcePreviewUrl,
  sourceIsImage,
  showRegionPreview,
  autoFillDirect = false,
  onAccept,
  onDismiss,
}: {
  candidate?: ExtractedFieldCandidate<string | string[]>
  displayValue: string
  dismissed?: boolean
  sourcePreviewUrl?: string | null
  sourceIsImage?: boolean
  showRegionPreview?: boolean
  /** When true, the field is already auto-filled directly; hide Accept/Dismiss buttons and show only subtle hint/crop/alternatives. */
  autoFillDirect?: boolean
  onAccept: (value: string) => void
  onDismiss: () => void
}) {
  if (!candidate || candidate.state !== 'needs-review' || dismissed) return null
  const hasValue = displayValue.trim().length > 0
  if (!hasValue && !candidate.warning) return null

  const alternatives = (candidate.candidates ?? []).filter((c) => c !== displayValue)

  return (
    <div className="mt-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-[11px] text-amber-950 dark:text-amber-100">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-0.5">
          {!autoFillDirect && hasValue && (
            <p className="break-words font-medium">
              Suggested: <span className="font-semibold">{displayValue}</span>
            </p>
          )}
          {candidate.warning && (
            <p className="break-words text-[10px] text-amber-900/90 dark:text-amber-200/90">
              {candidate.warning}
            </p>
          )}
        </div>
        {!autoFillDirect && (
          <div className="flex shrink-0 items-center gap-1.5">
            {hasValue && (
              <button
                type="button"
                onClick={() => onAccept(displayValue)}
                className="inline-flex min-h-7 items-center gap-1 rounded-md bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground hover:opacity-90"
              >
                <Check size={11} aria-hidden="true" /> Accept
              </button>
            )}
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss suggestion"
              className="inline-flex min-h-7 items-center justify-center rounded-md border border-amber-500/30 bg-[var(--surface)] px-1.5 text-[var(--subtle)] hover:text-[var(--ink)]"
            >
              <X size={11} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      {alternatives.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-medium text-[var(--subtle)]">Alternatives:</span>
          {alternatives.map((alt) => (
            <button
              key={alt}
              type="button"
              onClick={() => onAccept(alt)}
              className="rounded-md border border-[var(--input)] bg-[var(--surface)] px-2 py-0.5 text-[10px] font-medium text-[var(--ink)] hover:bg-muted"
            >
              Use {alt}
            </button>
          ))}
        </div>
      )}

      {showRegionPreview && sourceIsImage && sourcePreviewUrl && candidate.region && (
        <InlineRegionCropPreview imageUrl={sourcePreviewUrl} region={candidate.region} />
      )}
    </div>
  )
}

export function ExtractionDetailsDisclosure({
  candidates,
  methodLabel,
  durationMs,
  totalPages,
  expectedStudentName,
  confidence,
}: {
  candidates: CertificationExtractionCandidates
  methodLabel: string
  durationMs: number
  totalPages: number
  expectedStudentName?: string | null
  confidence?: number
}) {
  const extracted = candidates.recipientName?.value?.trim()
  const expected = expectedStudentName?.trim()
  let recipientMismatchWarning: string | null = null
  if (extracted && expected) {
    const exTokens = extracted.toLowerCase().split(/\s+/).filter((t) => t.length > 2)
    const expLower = expected.toLowerCase()
    if (!exTokens.some((token) => expLower.includes(token))) {
      recipientMismatchWarning = `Certificate recipient appears to be "${extracted}", which differs from your account name (${expected}). Verify this certificate belongs to you.`
    }
  }

  return (
    <div className="space-y-2">
      {recipientMismatchWarning && (
        <div
          role="alert"
          className="flex min-w-0 items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{recipientMismatchWarning}</span>
        </div>
      )}

      <details className="group rounded-lg border border-[var(--stroke)] bg-[var(--surface)] text-xs">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 font-medium text-[var(--subtle)] hover:text-[var(--ink)]">
          <span className="inline-flex items-center gap-1.5">
            <Info size={13} aria-hidden="true" />
            Extraction details ({methodLabel} · {(durationMs / 1000).toFixed(1)}s
            {totalPages > 1 ? ` · ${totalPages} pages` : ''})
          </span>
          <ChevronDown size={14} className="shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="space-y-2 border-t border-[var(--stroke)] px-3 py-2.5 text-[11px] text-[var(--subtle)]">
          <p>
            Processed locally in your browser. Accreditation criterion is never auto-filled.
            {typeof confidence === 'number' ? ` Mean OCR confidence: ${Math.round(confidence)}%.` : ''}
          </p>
          {candidates.warnings.length > 0 ? (
            <ul className="space-y-1">
              {candidates.warnings.map((w, idx) => (
                <li key={idx} className="flex items-start gap-1.5">
                  <AlertTriangle size={12} className="mt-0.5 shrink-0 text-[var(--status-pending)]" aria-hidden="true" />
                  <span className="break-words">{w}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[var(--status-verified)]">No extraction warnings reported.</p>
          )}
        </div>
      </details>
    </div>
  )
}
