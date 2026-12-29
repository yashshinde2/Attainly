'use client'

import { AlertCircle, AlertTriangle, CheckCircle2, FileText, Loader2, RefreshCw, Sparkles, X } from 'lucide-react'
import {
  LANGUAGE_MODE_LABELS,
  STAGE_LABELS,
  type ExtractionLanguageMode,
  type ExtractionProgressEvent,
  type ExtractionStage,
} from '@/lib/document-extraction/types'

export interface ExtractionProgressProps {
  stage: ExtractionStage
  progress: ExtractionProgressEvent | null
  language: ExtractionLanguageMode
  errorMessage?: string | null
  fileName?: string | null
  durationMs?: number | null
  resultTone?: 'success' | 'warning' | 'neutral'
  canImproveScan?: boolean
  onLanguageChange: (language: ExtractionLanguageMode) => void
  onCancel: () => void
  onRetry: () => void
  onImproveScan?: () => void
  onEnterManually: () => void
  busy?: boolean
}

export function ExtractionProgress({
  stage,
  progress,
  language,
  errorMessage,
  fileName,
  durationMs,
  resultTone = 'success',
  canImproveScan = false,
  onLanguageChange,
  onCancel,
  onRetry,
  onImproveScan,
  onEnterManually,
  busy = false,
}: ExtractionProgressProps) {
  if (stage === 'idle') return null

  const isRunning =
    stage === 'preparing' ||
    stage === 'reading-pdf' ||
    stage === 'loading-engine' ||
    stage === 'recognizing-text' ||
    stage === 'identifying-fields'

  const hasRatio = typeof progress?.ratio === 'number' && Number.isFinite(progress.ratio)
  const pct = hasRatio ? Math.max(2, Math.min(100, Math.round(progress!.ratio! * 100))) : null

  return (
    <div
      role={stage === 'error' ? 'alert' : 'status'}
      aria-live="polite"
      className="min-w-0 max-w-full overflow-hidden rounded-xl border border-[var(--stroke)] bg-[var(--surface)] p-3 shadow-[0_2px_6px_rgba(19,34,73,0.03)] sm:p-4"
    >
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          {isRunning ? (
            <Loader2 size={18} className="mt-0.5 shrink-0 animate-spin text-[var(--focus)]" aria-hidden="true" />
          ) : stage === 'ready' ? (
            resultTone === 'warning' ? (
              <AlertTriangle size={18} className="mt-0.5 shrink-0 text-[var(--status-pending)]" aria-hidden="true" />
            ) : resultTone === 'neutral' ? (
              <FileText size={18} className="mt-0.5 shrink-0 text-[var(--subtle)]" aria-hidden="true" />
            ) : (
              <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-[var(--status-verified)]" aria-hidden="true" />
            )
          ) : stage === 'error' ? (
            <AlertCircle size={18} className="mt-0.5 shrink-0 text-[var(--status-rejected)]" aria-hidden="true" />
          ) : (
            <FileText size={18} className="mt-0.5 shrink-0 text-[var(--subtle)]" aria-hidden="true" />
          )}
          <div className="min-w-0 flex-1">
            <p className="break-words text-sm font-semibold text-[var(--ink)]">
              {progress?.message || STAGE_LABELS[stage]}
            </p>
            <p className="mt-0.5 break-words text-xs text-[var(--subtle)]">
              {fileName ? `${fileName} · ` : ''}
              Processed in your browser · {LANGUAGE_MODE_LABELS[language]}
              {stage === 'ready' && typeof durationMs === 'number'
                ? ` · ${(durationMs / 1000).toFixed(1)}s`
                : ''}
            </p>
          </div>
        </div>

        <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">
          <label className="sr-only" htmlFor="ocr-language-mode">
            Recognition language
          </label>
          <select
            id="ocr-language-mode"
            value={language}
            disabled={isRunning || busy}
            onChange={(e) => onLanguageChange(e.target.value as ExtractionLanguageMode)}
            className="min-h-9 min-w-0 max-w-full flex-1 rounded-lg border border-[var(--input)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]/30 disabled:opacity-60 sm:flex-none"
          >
            <option value="eng">English</option>
            <option value="eng+mar">English + Marathi</option>
            <option value="eng+hin">English + Hindi</option>
          </select>

          {isRunning ? (
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-[var(--input)] px-2.5 py-1 text-xs font-medium text-[var(--ink)] hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]/30"
            >
              <X size={13} aria-hidden="true" /> Cancel
            </button>
          ) : (
            <>
              {stage === 'ready' && canImproveScan && onImproveScan && (
                <button
                  type="button"
                  onClick={onImproveScan}
                  disabled={busy}
                  className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-[var(--input)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--ink)] hover:bg-muted disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]/30"
                >
                  <Sparkles size={13} aria-hidden="true" /> Improve scan
                </button>
              )}
              <button
                type="button"
                onClick={onRetry}
                disabled={busy}
                className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-[var(--input)] px-2.5 py-1 text-xs font-medium text-[var(--ink)] hover:bg-muted disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]/30"
              >
                <RefreshCw size={13} aria-hidden="true" /> Retry
              </button>
            </>
          )}
        </div>
      </div>

      {isRunning && (
        <div className="mt-3">
          <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
            {pct !== null ? (
              <div
                className="h-full rounded-full bg-[var(--focus)] transition-[width] duration-200"
                style={{ width: `${pct}%` }}
              />
            ) : (
              <div className="h-full w-1/3 animate-pulse rounded-full bg-[var(--focus)]/70" />
            )}
          </div>
          {progress?.currentPage && progress?.totalPages && (
            <p className="mt-1.5 text-[11px] text-[var(--subtle)]">
              Page {progress.currentPage} of {progress.totalPages}
              {pct !== null ? ` · ${pct}%` : ''}
            </p>
          )}
        </div>
      )}

      {errorMessage && (stage === 'error' || stage === 'cancelled') && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--status-rejected)]/20 bg-[var(--status-rejected-bg)]/60 px-3 py-2 text-xs text-[var(--status-rejected)]">
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={onEnterManually}
            className="font-semibold underline underline-offset-2"
          >
            Enter manually
          </button>
        </div>
      )}
    </div>
  )
}
