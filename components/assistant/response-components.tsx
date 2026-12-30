'use client'

import Link from 'next/link'
import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Info,
  ShieldAlert,
  X,
} from 'lucide-react'
import { isAllowedAppRoute, type ApprovalCardData, type ChartPoint, type UIComponent } from '@/lib/assistant/types'

function SortableTable({
  title,
  columns,
  rows,
  synthetic,
}: {
  title: string
  columns: string[]
  rows: Array<Record<string, unknown>>
  synthetic?: boolean
}) {
  const [sortCol, setSortCol] = useState<string | null>(null)
  const [sortAsc, setSortAsc] = useState(true)

  const sorted = useMemo(() => {
    if (!sortCol) return rows
    return [...rows].sort((a, b) => {
      const av = String(a[sortCol] ?? '')
      const bv = String(b[sortCol] ?? '')
      return sortAsc ? av.localeCompare(bv, undefined, { numeric: true }) : bv.localeCompare(av, undefined, { numeric: true })
    })
  }, [rows, sortCol, sortAsc])

  return (
    <div className="overflow-hidden rounded-xl border border-[var(--stroke)] bg-[var(--surface)]">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--stroke)] px-3 py-2">
        <p className="text-xs font-semibold text-[var(--ink)]">{title}</p>
        {synthetic && (
          <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-[var(--subtle)]">
            Sample data
          </span>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[320px] border-collapse text-left text-xs">
          <thead className="bg-[var(--canvas)] text-[11px] font-semibold uppercase tracking-wide text-[var(--subtle)]">
            <tr>
              {columns.map((col) => (
                <th key={col} className="whitespace-nowrap px-3 py-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (sortCol === col) setSortAsc((v) => !v)
                      else {
                        setSortCol(col)
                        setSortAsc(true)
                      }
                    }}
                    className="inline-flex items-center gap-1 hover:text-[var(--ink)]"
                  >
                    {col}
                    {sortCol === col ? (sortAsc ? '↑' : '↓') : ''}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--stroke)]">
            {sorted.map((row, i) => (
              <tr key={i} className="hover:bg-[var(--canvas)]/60">
                {columns.map((col) => (
                  <td key={col} className="max-w-[200px] truncate px-3 py-2 text-[var(--ink)]">
                    {String(row[col] ?? '—')}
                  </td>
                ))}
              </tr>
            ))}
            {sorted.length === 0 && (
              <tr>
                <td colSpan={columns.length} className="px-3 py-4 text-center text-[var(--subtle)]">
                  No records match this filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function BarChart({ title, data }: { title: string; data: ChartPoint[] }) {
  const max = Math.max(...data.map((d) => d.value), 1)
  return (
    <div className="rounded-xl border border-[var(--stroke)] bg-[var(--surface)] p-3" role="img" aria-label={title}>
      <p className="mb-2.5 text-xs font-semibold text-[var(--ink)]">{title}</p>
      <div className="space-y-2">
        {data.map((pt) => {
          const pct = Math.max(2, Math.round((pt.value / max) * 100))
          return (
            <div key={pt.label} className="space-y-0.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--ink)]">{pt.label}</span>
                <span className="font-semibold tabular-nums text-[var(--ink)]">{pt.value}</span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--canvas)]">
                <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${pct}%` }} />
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function LineChart({ title, data }: { title: string; data: ChartPoint[] }) {
  const max = Math.max(...data.map((d) => d.value), 1)
  const w = 280
  const h = 90
  const pts = data
    .map((d, i) => {
      const x = data.length === 1 ? w / 2 : (i / (data.length - 1)) * (w - 24) + 12
      const y = h - 14 - (d.value / max) * (h - 28)
      return `${x},${y}`
    })
    .join(' ')
  return (
    <div className="rounded-xl border border-[var(--stroke)] bg-[var(--surface)] p-3" role="img" aria-label={title}>
      <p className="mb-2 text-xs font-semibold text-[var(--ink)]">{title}</p>
      <svg viewBox={`0 0 ${w} ${h}`} className="h-24 w-full">
        <polyline fill="none" stroke="currentColor" strokeWidth="2.2" className="text-primary" points={pts} />
        {data.map((d, i) => {
          const x = data.length === 1 ? w / 2 : (i / (data.length - 1)) * (w - 24) + 12
          const y = h - 14 - (d.value / max) * (h - 28)
          return <circle key={d.label} cx={x} cy={y} r="3" className="fill-primary" />
        })}
      </svg>
      <div className="mt-1 flex justify-between text-[10px] text-[var(--subtle)]">
        {data.map((d) => (
          <span key={d.label}>{d.label}</span>
        ))}
      </div>
    </div>
  )
}

function PieChart({ title, data }: { title: string; data: ChartPoint[] }) {
  const total = Math.max(data.reduce((s, d) => s + d.value, 0), 1)
  const colors = ['#2563eb', '#0f766e', '#d97706', '#64748b', '#0891b2']
  let offset = 0
  const segments = data.map((d, i) => {
    const pct = (d.value / total) * 100
    const seg = { ...d, pct, color: colors[i % colors.length], start: offset }
    offset += pct
    return seg
  })
  const gradient = segments.map((s) => `${s.color} ${s.start}% ${s.start + s.pct}%`).join(', ')
  return (
    <div className="rounded-xl border border-[var(--stroke)] bg-[var(--surface)] p-3" role="img" aria-label={title}>
      <p className="mb-2.5 text-xs font-semibold text-[var(--ink)]">{title}</p>
      <div className="flex items-center gap-4">
        <div className="h-20 w-20 shrink-0 rounded-full" style={{ background: `conic-gradient(${gradient})` }} />
        <ul className="min-w-0 flex-1 space-y-1 text-[11px]">
          {segments.map((s) => (
            <li key={s.label} className="flex items-center justify-between gap-2">
              <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
                <span className="truncate text-[var(--ink)]">{s.label}</span>
              </span>
              <span className="shrink-0 font-semibold tabular-nums text-[var(--subtle)]">
                {Math.round(s.pct)}%
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

function ApprovalCard({
  card,
  onResolve,
}: {
  card: ApprovalCardData
  onResolve?: (actionId: string, decision: 'confirm' | 'reject', digest?: string) => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const isPending = card.status === 'AWAITING_CONFIRMATION'

  const handle = async (decision: 'confirm' | 'reject') => {
    if (!onResolve || busy || !isPending) return
    setBusy(true)
    try {
      await onResolve(card.action_id, decision, card.arguments_digest)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2">
          <ShieldAlert size={16} className="mt-0.5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
          <div>
            <p className="text-xs font-semibold text-[var(--ink)]">{card.title}</p>
            <p className="mt-0.5 text-[11px] text-[var(--subtle)]">{card.summary}</p>
          </div>
        </div>
        <span className="shrink-0 rounded-full bg-[var(--surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ink)] ring-1 ring-[var(--stroke)]">
          {card.status.replaceAll('_', ' ')}
        </span>
      </div>
      <dl className="mt-2.5 space-y-1 rounded-lg border border-[var(--stroke)] bg-[var(--surface)] p-2 text-[11px]">
        {Object.entries(card.arguments).map(([k, v]) => (
          <div key={k} className="flex justify-between gap-2">
            <dt className="text-[var(--subtle)]">{k}</dt>
            <dd className="truncate font-medium text-[var(--ink)]">{String(v)}</dd>
          </div>
        ))}
      </dl>
      {isPending && onResolve && (
        <div className="mt-2.5 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handle('reject')}
            className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[var(--input)] bg-[var(--surface)] px-3 py-1 text-xs font-medium text-[var(--ink)] hover:bg-muted disabled:opacity-60"
          >
            <X size={12} aria-hidden="true" /> Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handle('confirm')}
            className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-60"
          >
            <Check size={12} aria-hidden="true" /> {busy ? 'Applying…' : 'Confirm'}
          </button>
        </div>
      )}
    </div>
  )
}

export function AssistantComponentRenderer({
  component,
  onClarifySelect,
  onApprovalResolve,
}: {
  component: UIComponent
  onClarifySelect?: (option: string) => void
  onApprovalResolve?: (actionId: string, decision: 'confirm' | 'reject', digest?: string) => Promise<void>
}) {
  switch (component.type) {
    case 'text':
      return <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-[var(--ink)]">{component.content}</p>

    case 'kpi_summary':
      return (
        <div className="rounded-xl border border-[var(--stroke)] bg-[var(--surface)] p-3">
          <p className="mb-2 text-xs font-semibold text-[var(--ink)]">{component.title}</p>
          <div className="grid grid-cols-2 gap-2">
            {component.items.map((item) => (
              <div key={item.label} className="rounded-lg bg-[var(--canvas)] px-2.5 py-2">
                <p className="text-[10px] font-medium text-[var(--subtle)]">{item.label}</p>
                <p className="mt-0.5 text-base font-bold tabular-nums text-[var(--ink)]">{item.value}</p>
              </div>
            ))}
          </div>
        </div>
      )

    case 'data_table':
      return (
        <SortableTable
          title={component.title}
          columns={component.columns}
          rows={component.rows}
          synthetic={component.synthetic}
        />
      )

    case 'bar_chart':
      return <BarChart title={component.title} data={component.data} />

    case 'line_chart':
      return <LineChart title={component.title} data={component.data} />

    case 'pie_chart':
      return <PieChart title={component.title} data={component.data} />

    case 'report_preview':
      return (
        <div className="rounded-xl border border-[var(--stroke)] bg-[var(--surface)] p-3">
          <div className="flex items-start gap-2.5">
            {component.format === 'xlsx' || component.format === 'csv' ? (
              <FileSpreadsheet size={18} className="mt-0.5 shrink-0 text-emerald-600" aria-hidden="true" />
            ) : (
              <FileText size={18} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
            )}
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-[var(--ink)]">{component.title}</p>
              <p className="mt-0.5 text-[11px] text-[var(--subtle)]">{component.summary}</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5 text-[10px] text-[var(--subtle)]">
                <span className="rounded bg-[var(--canvas)] px-1.5 py-0.5 font-medium uppercase">{component.format}</span>
                {component.academic_year && <span className="rounded bg-[var(--canvas)] px-1.5 py-0.5">{component.academic_year}</span>}
                {component.department && <span className="rounded bg-[var(--canvas)] px-1.5 py-0.5">{component.department}</span>}
                <span className="rounded bg-[var(--canvas)] px-1.5 py-0.5">{component.row_count} rows</span>
              </div>
            </div>
          </div>
        </div>
      )

    case 'download_ref':
      return (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--stroke)] bg-[var(--surface)] px-3 py-2 text-xs">
          <span className="truncate font-medium text-[var(--ink)]">{component.filename}</span>
          <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-[var(--subtle)]">
            {component.synthetic ? 'Demo preview only' : component.format.toUpperCase()}
          </span>
        </div>
      )

    case 'evidence_list':
      return (
        <div className="rounded-xl border border-[var(--stroke)] bg-[var(--surface)] p-3">
          <p className="mb-2 text-xs font-semibold text-[var(--ink)]">{component.title}</p>
          <ul className="space-y-1.5">
            {component.items.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-2 rounded-lg bg-[var(--canvas)] px-2.5 py-1.5 text-xs">
                <span className="truncate text-[var(--ink)]">{item.title}</span>
                <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-semibold text-[var(--subtle)]">
                  <CheckCircle2 size={11} aria-hidden="true" /> {item.status}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )

    case 'clarification_options':
      return (
        <div className="rounded-xl border border-[var(--stroke)] bg-[var(--canvas)] p-3">
          <p className="text-xs font-medium text-[var(--ink)]">{component.question}</p>
          {component.options.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {component.options.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => onClarifySelect?.(opt)}
                  className="rounded-lg border border-[var(--input)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--ink)] hover:bg-muted"
                >
                  {opt}
                </button>
              ))}
            </div>
          )}
        </div>
      )

    case 'approval_card':
      return <ApprovalCard card={component} onResolve={onApprovalResolve} />

    case 'navigation_action':
      if (!isAllowedAppRoute(component.route)) return null
      return (
        <Link
          href={component.route}
          className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-[var(--input)] bg-[var(--surface)] px-3 py-1 text-xs font-semibold text-[var(--ink)] hover:bg-muted"
        >
          {component.label}
          <ArrowUpRight size={13} aria-hidden="true" />
        </Link>
      )

    case 'empty_state':
      return (
        <div className="flex items-start gap-2 rounded-xl border border-[var(--stroke)] bg-[var(--canvas)] p-3 text-xs">
          <Info size={14} className="mt-0.5 shrink-0 text-[var(--subtle)]" aria-hidden="true" />
          <div>
            <p className="font-semibold text-[var(--ink)]">{component.title}</p>
            <p className="mt-0.5 text-[var(--subtle)]">{component.description}</p>
          </div>
        </div>
      )

    case 'error':
      return (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          <p className="break-words">{component.message}</p>
        </div>
      )
  }
}
