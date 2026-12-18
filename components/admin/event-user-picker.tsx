'use client'

import { useEffect, useRef, useState } from 'react'
import { Loader2, Search, X } from 'lucide-react'

export interface EligibleEventUserOption {
  id: string
  firstName: string
  lastName: string
  email: string
  roleKey: string
  departmentCode: string | null
  identifier: string | null
}

function useDebouncedEligibleUsers(eventId: string, mode: 'participants' | 'results', query: string) {
  const [items, setItems] = useState<EligibleEventUserOption[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    const timer = setTimeout(async () => {
      abortRef.current?.abort()
      const ctrl = new AbortController()
      abortRef.current = ctrl
      setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams({
          eventId,
          mode,
          q: query.trim(),
          limit: '25',
        })
        const res = await fetch(`/api/admin/events/eligible-users?${params.toString()}`, {
          signal: ctrl.signal,
        })
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string }
          throw new Error(data.error || 'Failed to load eligible users.')
        }
        const data = (await res.json()) as { items: EligibleEventUserOption[]; total: number }
        if (!ctrl.signal.aborted) {
          setItems(data.items)
          setTotal(data.total)
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return
        setError(err instanceof Error ? err.message : 'Search failed.')
      } finally {
        if (!ctrl.signal.aborted) setLoading(false)
      }
    }, 220)

    return () => {
      clearTimeout(timer)
      abortRef.current?.abort()
    }
  }, [eventId, mode, query])

  return { items, total, loading, error }
}

export function MultiEventUserPicker({
  eventId,
  inputName = 'userIds',
  label = 'Search & Select Eligible Students / Faculty',
}: {
  eventId: string
  inputName?: string
  label?: string
}) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<EligibleEventUserOption[]>([])
  const { items, total, loading, error } = useDebouncedEligibleUsers(eventId, 'participants', query)

  const selectedIds = new Set(selected.map((u) => u.id))
  const toggleUser = (u: EligibleEventUserOption) => {
    setSelected((prev) =>
      prev.some((x) => x.id === u.id) ? prev.filter((x) => x.id !== u.id) : [...prev, u],
    )
  }

  return (
    <div className="space-y-2">
      <label htmlFor={`picker-${eventId}`} className="block text-xs font-medium text-foreground">
        {label}
      </label>

      {selected.map((u) => (
        <input key={u.id} type="hidden" name={inputName} value={u.id} />
      ))}

      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1.5" aria-label="Selected participants">
          {selected.map((u) => (
            <span
              key={u.id}
              className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary"
            >
              <span>
                {u.firstName} {u.lastName} ({u.roleKey})
              </span>
              <button
                type="button"
                aria-label={`Remove ${u.firstName} ${u.lastName}`}
                onClick={() => toggleUser(u)}
                className="rounded-full p-0.5 hover:bg-primary/20"
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="relative">
        <Search size={14} className="pointer-events-none absolute left-3 top-3 text-muted-foreground" />
        <input
          id={`picker-${eventId}`}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name, email, enrollment or employee ID…"
          className="min-h-[40px] w-full rounded-xl border border-input bg-background pl-8 pr-3 text-xs text-foreground"
        />
      </div>

      <div
        role="listbox"
        aria-multiselectable="true"
        aria-label="Eligible event participants"
        className="max-h-48 overflow-y-auto rounded-xl border border-border bg-background divide-y divide-border"
      >
        {loading && (
          <div className="flex items-center gap-2 px-3 py-2.5 text-xs text-muted-foreground">
            <Loader2 size={13} className="animate-spin" /> Loading eligible users…
          </div>
        )}
        {error && <div className="px-3 py-2.5 text-xs text-destructive">{error}</div>}
        {!loading && !error && items.length === 0 && (
          <div className="px-3 py-2.5 text-xs text-muted-foreground">No matching eligible users found.</div>
        )}
        {!loading &&
          !error &&
          items.map((u) => {
            const isSel = selectedIds.has(u.id)
            return (
              <button
                key={u.id}
                type="button"
                role="option"
                aria-selected={isSel}
                onClick={() => toggleUser(u)}
                className={`flex w-full items-center justify-between px-3 py-2 text-left text-xs transition hover:bg-muted/60 ${
                  isSel ? 'bg-primary/10 font-semibold text-primary' : 'text-foreground'
                }`}
              >
                <span className="truncate">
                  {u.firstName} {u.lastName} ({u.roleKey}
                  {u.departmentCode ? ` · ${u.departmentCode}` : ''}
                  {u.identifier ? ` · ${u.identifier}` : ''}) — {u.email}
                </span>
                <span className="ml-2 shrink-0 text-[11px]">{isSel ? 'Selected' : 'Select'}</span>
              </button>
            )
          })}
      </div>
      <p className="text-[11px] text-muted-foreground">
        Showing {items.length} of {total} eligible users ({selected.length} selected)
      </p>
    </div>
  )
}

export function SingleEventResultUserPicker({
  eventId,
  value,
  onChange,
}: {
  eventId: string
  value: string
  onChange: (user: EligibleEventUserOption | null) => void
}) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [selectedLabel, setSelectedLabel] = useState('')
  const { items, loading } = useDebouncedEligibleUsers(eventId, 'results', query)

  useEffect(() => {
    if (!value) {
      setSelectedLabel('')
      setQuery('')
    }
  }, [value])

  return (
    <div className="relative">
      {value ? (
        <div className="flex min-h-[38px] items-center justify-between gap-2 rounded-xl border border-input bg-background px-3 py-1.5 text-xs">
          <span className="truncate font-medium text-foreground">{selectedLabel || value}</span>
          <button
            type="button"
            aria-label="Clear selected result user"
            onClick={() => {
              setSelectedLabel('')
              onChange(null)
              setOpen(true)
            }}
            className="shrink-0 text-muted-foreground hover:text-destructive"
          >
            <X size={13} />
          </button>
        </div>
      ) : (
        <input
          type="search"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value)
            setOpen(true)
          }}
          placeholder="Search student/faculty for result…"
          aria-label="Search user for event result"
          className="min-h-[38px] w-full rounded-xl border border-input bg-background px-3 py-1.5 text-xs text-foreground"
        />
      )}

      {open && !value && (
        <div className="absolute left-0 right-0 top-[calc(100%+4px)] z-30 max-h-44 overflow-y-auto rounded-xl border border-border bg-card shadow-lg divide-y divide-border">
          {loading && (
            <div className="px-3 py-2 text-xs text-muted-foreground">Searching…</div>
          )}
          {!loading && items.length === 0 && (
            <div className="px-3 py-2 text-xs text-muted-foreground">No matching eligible users.</div>
          )}
          {!loading &&
            items.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => {
                  setSelectedLabel(`${u.firstName} ${u.lastName} (${u.roleKey})`)
                  onChange(u)
                  setOpen(false)
                }}
                className="block w-full px-3 py-2 text-left text-xs hover:bg-muted/60"
              >
                {u.firstName} {u.lastName} ({u.roleKey}
                {u.identifier ? ` · ${u.identifier}` : ''})
              </button>
            ))}
        </div>
      )}
    </div>
  )
}
