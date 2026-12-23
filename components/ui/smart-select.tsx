'use client'

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { Check, ChevronDown, Search, X } from 'lucide-react'
import type { ClassificationGroup, ClassificationOption } from '@/lib/classifications/types'
import { groupClassifications, searchClassifications } from '@/lib/classifications/search'
import {
  getRecentClassificationCodes,
  recordRecentClassification,
} from '@/lib/classifications/selection'
import { cn } from '@/lib/utils'

export interface SmartSelectProps {
  id?: string
  name?: string
  ariaLabel?: string
  value: string
  onChange: (value: string, option?: ClassificationOption) => void
  options: readonly ClassificationOption[]
  groups?: readonly ClassificationGroup[]
  placeholder?: string
  searchPlaceholder?: string
  emptyMessage?: string
  /** Optional "All" option rendered at top with value "" */
  allOptionLabel?: string
  allowClear?: boolean
  required?: boolean
  disabled?: boolean
  readOnly?: boolean
  error?: string
  loading?: boolean
  includeInactive?: boolean
  /** Optional in-memory session-scoped recency key (non-sensitive classification codes only) */
  recentScopeKey?: string
  className?: string
  triggerClassName?: string
}

function useIsNarrowMobile(): boolean {
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(max-width: 639px)')
    const sync = () => setNarrow(mq.matches)
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])
  return narrow
}

export function SmartSelect({
  id,
  name,
  ariaLabel,
  value,
  onChange,
  options,
  groups,
  placeholder = 'Select an option…',
  searchPlaceholder = 'Search options…',
  emptyMessage = 'No matching options found.',
  allOptionLabel,
  allowClear = false,
  required = false,
  disabled = false,
  readOnly = false,
  error,
  loading = false,
  includeInactive = false,
  recentScopeKey,
  className,
  triggerClassName,
}: SmartSelectProps) {
  const reactId = useId()
  const triggerId = id ?? `smart-select-${reactId}`
  const listboxId = `${triggerId}-listbox`
  const errorId = `${triggerId}-error`
  const isMobile = useIsNarrowMobile()

  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [openAbove, setOpenAbove] = useState(false)
  const [requiredError, setRequiredError] = useState<string | null>(null)

  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const effectiveError = error || requiredError || undefined

  // Real required-value validation (hidden inputs cannot trigger native browser constraint validation).
  useEffect(() => {
    if (value && requiredError) {
      setRequiredError(null)
    }
  }, [value, requiredError])

  useEffect(() => {
    const form = containerRef.current?.closest('form')
    if (!form) return
    const handleSubmit = (e: SubmitEvent) => {
      if (required && !disabled && !readOnly && !value) {
        e.preventDefault()
        e.stopPropagation()
        setRequiredError('Please select an option.')
        triggerRef.current?.focus()
      }
    }
    const handleReset = () => {
      setRequiredError(null)
      setQuery('')
      setOpen(false)
    }
    form.addEventListener('submit', handleSubmit)
    form.addEventListener('reset', handleReset)
    return () => {
      form.removeEventListener('submit', handleSubmit)
      form.removeEventListener('reset', handleReset)
    }
  }, [required, disabled, readOnly, value])

  const selectedOption = useMemo(
    () => options.find((o) => o.businessValue === value || o.code === value),
    [options, value],
  )

  const filteredOptions = useMemo(() => {
    const base = searchClassifications(options, query, { includeInactive })
    if (!query.trim() && recentScopeKey) {
      const recentCodes = getRecentClassificationCodes(recentScopeKey)
      if (recentCodes.length > 0) {
        const recentSet = new Set(recentCodes)
        const recents = recentCodes
          .map((code) => base.find((o) => o.code === code))
          .filter((o): o is ClassificationOption => Boolean(o))
        const rest = base.filter((o) => !recentSet.has(o.code))
        return [...recents, ...rest]
      }
    }
    return base
  }, [options, query, includeInactive, recentScopeKey])

  const groupedSections = useMemo(() => {
    if (!groups || groups.length === 0) {
      return [{ code: 'ALL', label: '', options: filteredOptions }]
    }
    return groupClassifications(filteredOptions, groups)
  }, [filteredOptions, groups])

  // Flat navigable list matching rendered order (optional "All" row first)
  const flatItems = useMemo(() => {
    const items: Array<{ key: string; value: string; label: string; option?: ClassificationOption }> = []
    if (allOptionLabel && !query.trim()) {
      items.push({ key: '__all__', value: '', label: allOptionLabel })
    }
    for (const sec of groupedSections) {
      for (const opt of sec.options) {
        items.push({
          key: opt.id || opt.code,
          value: opt.businessValue,
          label: opt.label,
          option: opt,
        })
      }
    }
    return items
  }, [allOptionLabel, query, groupedSections])

  useEffect(() => {
    if (!open) return
    setActiveIndex((prev) => {
      if (flatItems.length === 0) return -1
      const selIdx = flatItems.findIndex((i) => i.value === value)
      if (selIdx >= 0 && !query.trim()) return selIdx
      return prev >= 0 && prev < flatItems.length ? prev : 0
    })
  }, [open, flatItems, value, query])

  // Positioning (above/below) & focus management
  useEffect(() => {
    if (!open) return
    if (!isMobile && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect()
      const spaceBelow = window.innerHeight - rect.bottom
      setOpenAbove(spaceBelow < 280 && rect.top > 280)
    }
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus()
    }, 10)
    if (isMobile) {
      const prevOverflow = document.body.style.overflow
      document.body.style.overflow = 'hidden'
      return () => {
        window.clearTimeout(timer)
        document.body.style.overflow = prevOverflow
      }
    }
    return () => window.clearTimeout(timer)
  }, [open, isMobile])

  // Close on outside click (desktop)
  useEffect(() => {
    if (!open || isMobile) return
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
        setQuery('')
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [open, isMobile])

  function closeAndRestoreFocus() {
    setOpen(false)
    setQuery('')
    window.setTimeout(() => triggerRef.current?.focus(), 0)
  }

  function handleSelect(nextValue: string, opt?: ClassificationOption) {
    if (opt && !opt.isActive && !opt.isLegacy) return
    if (recentScopeKey && opt && opt.isActive) {
      recordRecentClassification(recentScopeKey, opt.code)
    }
    onChange(nextValue, opt)
    closeAndRestoreFocus()
  }

  function handleKeyDown(e: ReactKeyboardEvent<HTMLElement>) {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        if (disabled || readOnly) return
        e.preventDefault()
        setOpen(true)
      }
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      closeAndRestoreFocus()
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((i) => (flatItems.length === 0 ? -1 : (i + 1) % flatItems.length))
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((i) => (flatItems.length === 0 ? -1 : (i - 1 + flatItems.length) % flatItems.length))
      return
    }
    if (e.key === 'Home') {
      e.preventDefault()
      setActiveIndex(flatItems.length > 0 ? 0 : -1)
      return
    }
    if (e.key === 'End') {
      e.preventDefault()
      setActiveIndex(flatItems.length > 0 ? flatItems.length - 1 : -1)
      return
    }
    if (e.key === 'Enter') {
      // Never submit the surrounding form while picking an option.
      e.preventDefault()
      if (activeIndex >= 0 && flatItems[activeIndex]) {
        const picked = flatItems[activeIndex]
        handleSelect(picked.value, picked.option)
      }
    }
  }

  const displayLabel =
    selectedOption?.label ??
    (value === '' && allOptionLabel ? allOptionLabel : value || placeholder)

  const isPlaceholder = !selectedOption && !value && !allOptionLabel

  const panelContent = (
    <>
      <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-border bg-popover px-3 py-2">
        <Search size={15} className="shrink-0 text-muted-foreground" aria-hidden="true" />
        <input
          ref={searchInputRef}
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setActiveIndex(0)
          }}
          onKeyDown={handleKeyDown}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
          aria-controls={listboxId}
          aria-activedescendant={
            activeIndex >= 0 && flatItems[activeIndex]
              ? `${listboxId}-opt-${activeIndex}`
              : undefined
          }
          className="w-full bg-transparent text-sm text-popover-foreground placeholder:text-muted-foreground focus:outline-none"
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery('')
              searchInputRef.current?.focus()
            }}
            aria-label="Clear search"
            className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X size={14} />
          </button>
        )}
      </div>

      <div
        id={listboxId}
        role="listbox"
        aria-label={ariaLabel ?? placeholder}
        className="overflow-y-auto overscroll-contain py-1 max-h-[min(320px,50dvh)]"
      >
        {loading ? (
          <p className="px-3 py-6 text-center text-xs text-muted-foreground">Loading options…</p>
        ) : flatItems.length === 0 ? (
          <div className="px-3 py-6 text-center">
            <p className="text-xs text-muted-foreground">{emptyMessage}</p>
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('')
                  searchInputRef.current?.focus()
                }}
                className="mt-2 rounded-lg border border-border px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted"
              >
                Reset search
              </button>
            )}
          </div>
        ) : (
          (() => {
            let runningIdx = 0
            return (
              <>
                {allOptionLabel && !query.trim() && (() => {
                  const idx = runningIdx++
                  const selected = value === ''
                  const active = idx === activeIndex
                  return (
                    <button
                      key="__all__"
                      id={`${listboxId}-opt-${idx}`}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => handleSelect('')}
                      className={cn(
                        'flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm transition-colors min-h-[40px]',
                        isMobile && 'min-h-[44px]',
                        active ? 'bg-accent text-accent-foreground' : 'text-popover-foreground hover:bg-muted/60',
                        selected && 'font-semibold',
                      )}
                    >
                      <span className="truncate">{allOptionLabel}</span>
                      {selected && <Check size={15} className="shrink-0 text-primary" aria-hidden="true" />}
                    </button>
                  )
                })()}
                {groupedSections.map((sec) => (
                  <div key={sec.code} role="group" aria-label={sec.label || undefined}>
                    {sec.label && (
                      <div className="px-3 pb-1 pt-2.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        {sec.label}
                      </div>
                    )}
                    {sec.options.map((opt) => {
                      const idx = runningIdx++
                      const selected = opt.businessValue === value || opt.code === value
                      const active = idx === activeIndex
                      const isDisabledOpt = !opt.isActive && !opt.isLegacy
                      return (
                        <button
                          key={opt.id || opt.code}
                          id={`${listboxId}-opt-${idx}`}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          disabled={isDisabledOpt}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => handleSelect(opt.businessValue, opt)}
                          className={cn(
                            'flex w-full items-start justify-between gap-2 px-3 py-2 text-left text-sm transition-colors min-h-[40px]',
                            isMobile && 'min-h-[44px]',
                            active ? 'bg-accent text-accent-foreground' : 'text-popover-foreground hover:bg-muted/60',
                            selected && 'font-medium',
                            isDisabledOpt && 'cursor-not-allowed opacity-50',
                          )}
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block break-words leading-snug">
                              {opt.label}
                            </span>
                            {(opt.description || opt.countingUnit) && (
                              <span className="mt-0.5 block text-[11px] leading-snug text-muted-foreground">
                                {opt.countingUnit ? `${opt.countingUnit}` : opt.description}
                              </span>
                            )}
                          </span>
                          {selected && (
                            <Check size={15} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
                          )}
                        </button>
                      )
                    })}
                  </div>
                ))}
              </>
            )
          })()
        )}
      </div>
    </>
  )

  return (
    <div ref={containerRef} className={cn('relative w-full', className)}>
      {/* Single hidden input guarantees clean native FormData submission; omitted when disabled */}
      {name && !disabled && <input type="hidden" name={name} value={value} />}

      <div className="relative flex items-center">
        <button
          ref={triggerRef}
          id={triggerId}
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-controls={open ? listboxId : undefined}
          aria-label={ariaLabel}
          aria-required={required || undefined}
          aria-invalid={effectiveError ? true : undefined}
          aria-describedby={effectiveError ? errorId : undefined}
          disabled={disabled || readOnly}
          onKeyDown={handleKeyDown}
          onClick={() => {
            if (disabled || readOnly) return
            setOpen((prev) => !prev)
          }}
          className={cn(
            'flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl border border-input bg-background px-3 py-2 text-left text-sm text-foreground transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60',
            effectiveError && 'border-destructive focus-visible:ring-destructive',
            isPlaceholder && 'text-muted-foreground',
            triggerClassName,
          )}
        >
          <span className="min-w-0 flex-1 truncate">{displayLabel}</span>
          <span className="flex shrink-0 items-center gap-1">
            {allowClear && value && !disabled && !readOnly && (
              <span
                role="button"
                tabIndex={-1}
                aria-label="Clear selection"
                onClick={(e) => {
                  e.stopPropagation()
                  onChange('', undefined)
                }}
                className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X size={14} />
              </span>
            )}
            <ChevronDown
              size={15}
              className={cn('text-muted-foreground transition-transform', open && 'rotate-180')}
              aria-hidden="true"
            />
          </span>
        </button>
      </div>

      {effectiveError && (
        <p id={errorId} role="alert" className="mt-1 text-xs text-destructive">
          {effectiveError}
        </p>
      )}

      {/* Desktop popover */}
      {open && !isMobile && (
        <div
          className={cn(
            'absolute left-0 right-0 z-50 overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-lg',
            openAbove ? 'bottom-full mb-1.5' : 'top-full mt-1.5',
          )}
        >
          {panelContent}
        </div>
      )}

      {/* Mobile bottom sheet modal */}
      {open && isMobile && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-black/45"
          role="dialog"
          aria-modal="true"
          aria-label={ariaLabel ?? placeholder}
          onClick={closeAndRestoreFocus}
        >
          <div
            className="flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-border bg-popover pb-[env(safe-area-inset-bottom)] text-popover-foreground shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <span className="text-sm font-semibold">{ariaLabel ?? placeholder}</span>
              <div className="flex items-center gap-2">
                {allowClear && value && (
                  <button
                    type="button"
                    onClick={() => handleSelect('')}
                    className="rounded-lg px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  onClick={closeAndRestoreFocus}
                  aria-label="Close selection panel"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X size={18} />
                </button>
              </div>
            </div>
            {panelContent}
          </div>
        </div>
      )}
    </div>
  )
}
