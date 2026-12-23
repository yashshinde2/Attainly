'use client'

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { Check, ChevronDown, ChevronLeft, ChevronRight, Search, X } from 'lucide-react'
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
  /**
   * When true (default when `groups` has >1 populated group), empty-search opens
   * showing ONLY top-level discovery groups; clicking a group drills into its options
   * with a compact Back button. Typing searches globally across all options immediately.
   */
  hierarchical?: boolean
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

const MAX_INITIAL_SEARCH_RESULTS = 12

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
  hierarchical,
  placeholder = 'Select an option…',
  searchPlaceholder = 'Search…',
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
  const [activeGroupCode, setActiveGroupCode] = useState<string | null>(null)
  const [showAllSearch, setShowAllSearch] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const [openAbove, setOpenAbove] = useState(false)
  const [requiredError, setRequiredError] = useState<string | null>(null)

  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const effectiveError = error || requiredError || undefined

  useEffect(() => {
    if (value && requiredError) setRequiredError(null)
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
      setActiveGroupCode(null)
      setShowAllSearch(false)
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

  const baseOptions = useMemo(
    () => searchClassifications(options, '', { includeInactive }),
    [options, includeInactive],
  )

  const allGroupsPopulated = useMemo(() => {
    if (!groups || groups.length === 0) return []
    return groupClassifications(baseOptions, groups)
  }, [baseOptions, groups])

  const useProgressiveGroups =
    hierarchical !== undefined
      ? hierarchical && allGroupsPopulated.length > 0
      : allGroupsPopulated.length > 1

  const isSearching = query.trim().length > 0
  const showRootGroupsView = useProgressiveGroups && !isSearching && !activeGroupCode
  const activeGroup = activeGroupCode
    ? allGroupsPopulated.find((g) => g.code === activeGroupCode) ?? null
    : null

  const searchResults = useMemo(() => {
    if (!isSearching) return []
    // Inside a group, prioritize group matches first; otherwise search globally across all options.
    const raw = searchClassifications(options, query, { includeInactive })
    if (!activeGroupCode) return raw
    const inside = raw.filter((o) => o.groupCode === activeGroupCode)
    const outside = raw.filter((o) => o.groupCode !== activeGroupCode)
    return [...inside, ...outside]
  }, [isSearching, options, query, includeInactive, activeGroupCode])

  const visibleSearchResults = useMemo(() => {
    if (!isSearching) return []
    return showAllSearch ? searchResults : searchResults.slice(0, MAX_INITIAL_SEARCH_RESULTS)
  }, [isSearching, searchResults, showAllSearch])

  const flatListOptions = useMemo(() => {
    if (isSearching) return visibleSearchResults
    if (activeGroup) return activeGroup.options
    if (recentScopeKey) {
      const recentCodes = getRecentClassificationCodes(recentScopeKey)
      if (recentCodes.length > 0) {
        const recentSet = new Set(recentCodes)
        const recents = recentCodes
          .map((code) => baseOptions.find((o) => o.code === code))
          .filter((o): o is ClassificationOption => Boolean(o))
        return [...recents, ...baseOptions.filter((o) => !recentSet.has(o.code))]
      }
    }
    return baseOptions
  }, [isSearching, visibleSearchResults, activeGroup, baseOptions, recentScopeKey])

  type NavItem =
    | { kind: 'all'; key: string; value: string; label: string }
    | { kind: 'group'; key: string; code: string; label: string; count: number }
    | { kind: 'option'; key: string; value: string; option: ClassificationOption }

  const navItems = useMemo<NavItem[]>(() => {
    const list: NavItem[] = []
    if (allOptionLabel && !isSearching && !activeGroupCode) {
      list.push({ kind: 'all', key: '__all__', value: '', label: allOptionLabel })
    }
    if (showRootGroupsView) {
      for (const g of allGroupsPopulated) {
        list.push({ kind: 'group', key: `grp:${g.code}`, code: g.code, label: g.label, count: g.options.length })
      }
    } else {
      for (const opt of flatListOptions) {
        list.push({ kind: 'option', key: opt.id || opt.code, value: opt.businessValue, option: opt })
      }
    }
    return list
  }, [allOptionLabel, isSearching, activeGroupCode, showRootGroupsView, allGroupsPopulated, flatListOptions])

  useEffect(() => {
    if (!open) return
    setActiveIndex(navItems.length > 0 ? 0 : -1)
  }, [open, activeGroupCode, query, navItems.length])

  useEffect(() => {
    if (!open) return
    if (!isMobile && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect()
      const spaceBelow = window.innerHeight - rect.bottom
      setOpenAbove(spaceBelow < 280 && rect.top > 280)
    }
    const raf = window.requestAnimationFrame(() => searchInputRef.current?.focus())
    if (isMobile) {
      const prevOverflow = document.body.style.overflow
      document.body.style.overflow = 'hidden'
      return () => {
        window.cancelAnimationFrame(raf)
        document.body.style.overflow = prevOverflow
      }
    }
    return () => window.cancelAnimationFrame(raf)
  }, [open, isMobile])

  useEffect(() => {
    if (!open || isMobile) return
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
        setQuery('')
        setActiveGroupCode(null)
        setShowAllSearch(false)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [open, isMobile])

  function closeAndRestoreFocus() {
    setOpen(false)
    setQuery('')
    setActiveGroupCode(null)
    setShowAllSearch(false)
    triggerRef.current?.focus()
  }

  function handleSelectOption(nextValue: string, opt?: ClassificationOption) {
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
    if (e.key === 'ArrowLeft' && activeGroupCode && !isSearching) {
      e.preventDefault()
      setActiveGroupCode(null)
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((i) => (navItems.length === 0 ? -1 : (i + 1) % navItems.length))
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((i) => (navItems.length === 0 ? -1 : (i - 1 + navItems.length) % navItems.length))
      return
    }
    if (e.key === 'Home') {
      e.preventDefault()
      setActiveIndex(navItems.length > 0 ? 0 : -1)
      return
    }
    if (e.key === 'End') {
      e.preventDefault()
      setActiveIndex(navItems.length > 0 ? navItems.length - 1 : -1)
      return
    }
    if (e.key === 'ArrowRight' && activeIndex >= 0 && navItems[activeIndex]?.kind === 'group') {
      e.preventDefault()
      setActiveGroupCode(navItems[activeIndex].code)
      return
    }
    if (e.key === 'Enter') {
      // Never submit the surrounding form when navigating or selecting.
      e.preventDefault()
      const item = activeIndex >= 0 ? navItems[activeIndex] : undefined
      if (!item) return
      if (item.kind === 'all') handleSelectOption('')
      else if (item.kind === 'group') setActiveGroupCode(item.code)
      else handleSelectOption(item.value, item.option)
    }
  }

  const displayLabel =
    selectedOption?.label ??
    (value === '' && allOptionLabel ? allOptionLabel : value || placeholder)

  const isPlaceholder = !selectedOption && !value && !allOptionLabel

  // Scoped neutral interactive colors (avoids PortalShell/StudentShell orange --accent and purple --accent-foreground).
  const rowClass = (active: boolean, selected: boolean) =>
    cn(
      'flex w-full items-center justify-between gap-2 px-3 text-left text-sm transition-colors',
      isMobile ? 'min-h-[44px] py-2' : 'min-h-[34px] py-1.5',
      active
        ? 'bg-muted text-foreground'
        : 'text-popover-foreground hover:bg-muted/70',
      selected && 'font-medium',
    )

  const panelContent = (
    <>
      <div className="sticky top-0 z-10 flex h-[38px] items-center gap-2 border-b border-border bg-popover px-3">
        <Search size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
        <input
          ref={searchInputRef}
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setShowAllSearch(false)
          }}
          onKeyDown={handleKeyDown}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
          aria-controls={listboxId}
          aria-activedescendant={
            activeIndex >= 0 && navItems[activeIndex]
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
              setShowAllSearch(false)
              searchInputRef.current?.focus()
            }}
            aria-label="Clear search"
            className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X size={13} />
          </button>
        )}
      </div>

      {/* Back bar when drilled into a group */}
      {activeGroup && !isSearching && (
        <div className="flex min-h-[34px] items-center gap-1.5 border-b border-border/70 bg-muted/40 px-2 py-1">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setActiveGroupCode(null)}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-foreground hover:bg-muted"
          >
            <ChevronLeft size={14} aria-hidden="true" />
            <span>Back</span>
          </button>
          <span className="text-xs font-semibold text-muted-foreground truncate">
            {activeGroup.label}
          </span>
        </div>
      )}

      <div
        id={listboxId}
        role="listbox"
        aria-label={ariaLabel ?? placeholder}
        className={cn(
          'overflow-y-auto overscroll-contain py-1',
          isMobile ? 'max-h-[60dvh]' : 'max-h-[268px]',
        )}
      >
        {loading ? (
          <p className="px-3 py-5 text-center text-xs text-muted-foreground">Loading options…</p>
        ) : navItems.length === 0 ? (
          <div className="px-3 py-5 text-center">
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
          navItems.map((item, idx) => {
            const active = idx === activeIndex
            if (item.kind === 'all') {
              const selected = value === ''
              return (
                <button
                  key={item.key}
                  id={`${listboxId}-opt-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => { if (activeIndex !== idx) setActiveIndex(idx) }}
                  onClick={() => handleSelectOption('')}
                  className={rowClass(active, selected)}
                >
                  <span className="truncate">{item.label}</span>
                  {selected && <Check size={14} className="shrink-0 text-foreground" aria-hidden="true" />}
                </button>
              )
            }
            if (item.kind === 'group') {
              return (
                <button
                  key={item.key}
                  id={`${listboxId}-opt-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={false}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => { if (activeIndex !== idx) setActiveIndex(idx) }}
                  onClick={() => setActiveGroupCode(item.code)}
                  className={cn(rowClass(active, false), isMobile ? 'min-h-[44px]' : 'min-h-[36px]')}
                >
                  <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>
                  <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                    <span>{item.count}</span>
                    <ChevronRight size={14} aria-hidden="true" />
                  </span>
                </button>
              )
            }
            const opt = item.option
            const selected = opt.businessValue === value || opt.code === value
            const isDisabledOpt = !opt.isActive && !opt.isLegacy
            // Compact single-line result with muted parent context only when searching globally.
            const parentHint = isSearching && opt.groupLabel && opt.groupLabel !== opt.label
              ? opt.groupLabel
              : undefined
            // Clean label for hierarchical path options (avoid repeating "Parent → Child" + "Under Parent")
            const shortLabel = isSearching && opt.label.includes(' → ')
              ? opt.label.split(' → ').slice(-1)[0]
              : opt.label
            return (
              <button
                key={item.key}
                id={`${listboxId}-opt-${idx}`}
                type="button"
                role="option"
                aria-selected={selected}
                disabled={isDisabledOpt}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => { if (activeIndex !== idx) setActiveIndex(idx) }}
                onClick={() => handleSelectOption(item.value, opt)}
                className={cn(rowClass(active, selected), isDisabledOpt && 'cursor-not-allowed opacity-50')}
              >
                <span className="min-w-0 flex-1 truncate">
                  {shortLabel}
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {parentHint && (
                    <span className="max-w-[130px] truncate text-[11px] text-muted-foreground">
                      {parentHint}
                    </span>
                  )}
                  {selected && <Check size={14} className="text-foreground" aria-hidden="true" />}
                </span>
              </button>
            )
          })
        )}

        {isSearching && !showAllSearch && searchResults.length > MAX_INITIAL_SEARCH_RESULTS && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setShowAllSearch(true)}
            className="w-full border-t border-border/70 px-3 py-1.5 text-center text-xs font-medium text-muted-foreground hover:bg-muted/70 hover:text-foreground"
          >
            Show {searchResults.length - MAX_INITIAL_SEARCH_RESULTS} more…
          </button>
        )}
      </div>
    </>
  )

  return (
    <div ref={containerRef} className={cn('relative w-full', className)}>
      {name && !disabled && <input type="hidden" name={name} value={value} />}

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
          'flex min-h-[40px] w-full items-center justify-between gap-2 rounded-xl border border-input bg-background px-3 py-1.5 text-left text-sm text-foreground transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60',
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
              <X size={13} />
            </span>
          )}
          <ChevronDown
            size={14}
            className={cn('text-muted-foreground transition-transform', open && 'rotate-180')}
            aria-hidden="true"
          />
        </span>
      </button>

      {effectiveError && (
        <p id={errorId} role="alert" className="mt-1 text-xs text-destructive">
          {effectiveError}
        </p>
      )}

      {/* Desktop compact popover */}
      {open && !isMobile && (
        <div
          className={cn(
            'absolute left-0 right-0 z-50 overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-md',
            openAbove ? 'bottom-full mb-1' : 'top-full mt-1',
          )}
        >
          {panelContent}
        </div>
      )}

      {/* Mobile bottom sheet */}
      {open && isMobile && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-black/45"
          role="dialog"
          aria-modal="true"
          aria-label={ariaLabel ?? placeholder}
          onClick={closeAndRestoreFocus}
        >
          <div
            className="flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-border bg-popover pb-[env(safe-area-inset-bottom)] text-popover-foreground shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
              <span className="text-sm font-semibold text-foreground">{ariaLabel ?? placeholder}</span>
              <div className="flex items-center gap-2">
                {allowClear && value && (
                  <button
                    type="button"
                    onClick={() => handleSelectOption('')}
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
