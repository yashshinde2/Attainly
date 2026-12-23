'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Search, X } from 'lucide-react'
import type { ClassificationGroup, ClassificationOption } from '@/lib/classifications/types'
import { groupClassifications, searchClassifications } from '@/lib/classifications/search'
import { cn } from '@/lib/utils'

export interface SmartMultiSelectProps {
  id?: string
  ariaLabel?: string
  values: readonly string[]
  onChange: (nextValues: string[]) => void
  options: readonly ClassificationOption[]
  groups?: readonly ClassificationGroup[]
  placeholder?: string
  searchPlaceholder?: string
  emptyMessage?: string
  disabled?: boolean
  readOnly?: boolean
  className?: string
}

export function SmartMultiSelect({
  id,
  ariaLabel,
  values,
  onChange,
  options,
  groups,
  placeholder = 'Select one or more…',
  searchPlaceholder = 'Search options…',
  emptyMessage = 'No matching options found.',
  disabled = false,
  readOnly = false,
  className,
}: SmartMultiSelectProps) {
  const reactId = useId()
  const triggerId = id ?? `smart-multi-${reactId}`
  const listboxId = `${triggerId}-listbox`
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const containerRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const selectedSet = useMemo(() => new Set(values), [values])
  const selectedOptions = useMemo(
    () => values.map((v) => options.find((o) => o.businessValue === v || o.code === v)).filter(Boolean) as ClassificationOption[],
    [values, options],
  )
  const filtered = useMemo(() => searchClassifications(options, query), [options, query])
  const grouped = useMemo(
    () => (groups?.length ? groupClassifications(filtered, groups) : [{ code: 'ALL', label: '', options: filtered }]),
    [filtered, groups],
  )

  useEffect(() => {
    if (!open) return
    const raf = window.requestAnimationFrame(() => searchRef.current?.focus())
    const onDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
        setQuery('')
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        setQuery('')
      }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      window.cancelAnimationFrame(raf)
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  function toggleValue(val: string) {
    if (selectedSet.has(val)) {
      onChange(values.filter((v) => v !== val))
    } else {
      onChange([...values, val])
    }
  }

  return (
    <div ref={containerRef} className={cn('relative w-full', className)}>
      <button
        id={triggerId}
        type="button"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        disabled={disabled || readOnly}
        onClick={() => !disabled && !readOnly && setOpen((v) => !v)}
        className="flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl border border-input bg-background px-3 py-2 text-left text-sm text-foreground transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
      >
        <span className={cn('truncate', values.length === 0 && 'text-muted-foreground')}>
          {values.length === 0
            ? placeholder
            : `${values.length} selected`}
        </span>
        <ChevronDown
          size={15}
          className={cn('shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')}
          aria-hidden="true"
        />
      </button>

      {selectedOptions.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          {selectedOptions.slice(0, 2).map((opt) => (
            <span
              key={opt.code}
              className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-foreground"
            >
              <span className="max-w-[110px] truncate">{opt.label}</span>
              {!readOnly && !disabled && (
                <button
                  type="button"
                  onClick={() => toggleValue(opt.businessValue)}
                  aria-label={`Remove ${opt.label}`}
                  className="rounded-full p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                >
                  <X size={10} />
                </button>
              )}
            </span>
          ))}
          {selectedOptions.length > 2 && (
            <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              +{selectedOptions.length - 2}
            </span>
          )}
        </div>
      )}

      {open && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1.5 overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-lg">
          <div className="flex items-center gap-2 border-b border-border px-3 py-2">
            <Search size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              ref={searchRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.preventDefault()
              }}
              placeholder={searchPlaceholder}
              className="w-full bg-transparent text-sm focus:outline-none"
            />
          </div>
          <div id={listboxId} role="listbox" aria-multiselectable="true" className="max-h-[268px] overflow-y-auto py-1">
            {values.length > 0 && !readOnly && !disabled && (
              <div className="flex items-center justify-between border-b border-border/70 px-3 py-1">
                <span className="text-[11px] text-muted-foreground">{values.length} selected</span>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onChange([])}
                  className="text-[11px] font-medium text-foreground hover:underline"
                >
                  Clear all
                </button>
              </div>
            )}
            {filtered.length === 0 ? (
              <p className="px-3 py-4 text-center text-xs text-muted-foreground">{emptyMessage}</p>
            ) : (
              grouped.map((sec) => (
                <div key={sec.code}>
                  {sec.label && (
                    <div className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      {sec.label}
                    </div>
                  )}
                  {sec.options.map((opt) => {
                    const checked = selectedSet.has(opt.businessValue) || selectedSet.has(opt.code)
                    return (
                      <button
                        key={opt.id || opt.code}
                        type="button"
                        role="option"
                        aria-selected={checked}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => toggleValue(opt.businessValue)}
                        className="flex min-h-[34px] w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-sm hover:bg-muted/70"
                      >
                        <span className="truncate">{opt.label}</span>
                        {checked && <Check size={14} className="shrink-0 text-foreground" aria-hidden="true" />}
                      </button>
                    )
                  })}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}
