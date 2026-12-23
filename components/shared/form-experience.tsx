'use client'

import { useEffect, type ReactNode } from 'react'
import { AlertCircle } from 'lucide-react'
import { cn } from '@/lib/utils'

export function FormSection({
  title,
  description,
  badge,
  children,
  className,
}: {
  title: string
  description?: string
  badge?: string
  children: ReactNode
  className?: string
}) {
  return (
    <div className={cn('space-y-3', className)}>
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border/70 pb-2">
        <div>
          <h4 className="text-xs font-semibold uppercase tracking-wide text-foreground">{title}</h4>
          {description && (
            <p className="mt-0.5 text-[11px] text-muted-foreground">{description}</p>
          )}
        </div>
        {badge && (
          <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
            {badge}
          </span>
        )}
      </div>
      {children}
    </div>
  )
}

export function FormErrorSummary({
  errors,
  title = 'Please review the highlighted fields',
}: {
  errors: readonly string[]
  title?: string
}) {
  if (errors.length === 0) return null
  return (
    <div
      role="alert"
      className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
    >
      <div className="flex items-center gap-1.5 font-semibold">
        <AlertCircle size={14} className="shrink-0" aria-hidden="true" />
        <span>{title}</span>
      </div>
      {errors.length === 1 ? (
        <p className="mt-1">{errors[0]}</p>
      ) : (
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          {errors.map((err, idx) => (
            <li key={`${idx}-${err}`}>{err}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

/**
 * Lightweight in-memory beforeunload guard (no localStorage/sessionStorage PII).
 * Never interferes with security-triggered logout or session expiration.
 */
export function useUnsavedChangesGuard(isDirty: boolean) {
  useEffect(() => {
    if (!isDirty || typeof window === 'undefined') return
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [isDirty])
}

export function UnsavedChangesDialog({
  open,
  onContinue,
  onDiscard,
}: {
  open: boolean
  onContinue: () => void
  onDiscard: () => void
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onContinue()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onContinue])

  if (!open) return null
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="unsaved-dialog-title"
    >
      <div className="w-full max-w-sm rounded-2xl border border-border bg-popover p-5 text-popover-foreground shadow-xl">
        <h3 id="unsaved-dialog-title" className="text-base font-semibold text-foreground">
          Discard unsaved changes?
        </h3>
        <p className="mt-1.5 text-sm text-muted-foreground">
          You have unsaved edits in this form. If you close now, those changes will be lost.
        </p>
        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onContinue}
            className="min-h-[40px] rounded-xl border border-border bg-background px-3.5 text-sm font-medium text-foreground hover:bg-muted"
          >
            Continue editing
          </button>
          <button
            type="button"
            onClick={onDiscard}
            className="min-h-[40px] rounded-xl bg-destructive px-3.5 text-sm font-semibold text-destructive-foreground hover:opacity-90"
          >
            Discard changes
          </button>
        </div>
      </div>
    </div>
  )
}
