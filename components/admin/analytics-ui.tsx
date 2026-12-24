'use client'

import Link from 'next/link'
import { useState } from 'react'
import { AlertTriangle, BarChart3, Info, Lock, Table2 } from 'lucide-react'
import type { AnalyticsMetricState } from '@/lib/analytics/types'

export function AnalyticsKpi({
  label,
  value,
  subtitle,
  state = 'AVAILABLE',
  countingUnit,
  href,
  explanation,
}: {
  label: string
  value: string | number | null
  subtitle?: string
  state?: AnalyticsMetricState
  countingUnit?: string
  href?: string
  explanation?: string
}) {
  const displayValue =
    state === 'UNAVAILABLE'
      ? 'Unavailable'
      : state === 'SUPPRESSED'
        ? '<5'
        : state === 'NO_DATA' && (value === null || value === 0)
          ? value === null
            ? '—'
            : 0
          : value ?? '—'

  const body = (
    <div
      className="flex h-full flex-col justify-between rounded-xl border border-border bg-card p-4 transition hover:border-primary/40"
      title={explanation}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        {state === 'SUPPRESSED' && <Lock size={13} className="shrink-0 text-muted-foreground" aria-label="Privacy suppressed" />}
        {state === 'UNAVAILABLE' && <Info size={13} className="shrink-0 text-muted-foreground" aria-label="Unavailable metric" />}
      </div>
      <div className="mt-2 flex items-baseline gap-2">
        <span className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
          {displayValue}
        </span>
        {countingUnit && state === 'AVAILABLE' && (
          <span className="text-[11px] font-medium text-muted-foreground">{countingUnit}</span>
        )}
      </div>
      {subtitle && (
        <p className="mt-1.5 text-[11px] leading-snug text-muted-foreground">{subtitle}</p>
      )}
    </div>
  )

  if (href) {
    return (
      <Link href={href} prefetch={false} className="block h-full focus:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xl">
        {body}
      </Link>
    )
  }
  return body
}

export function AnalyticsComparisonIndicator({
  current,
  previous,
  unit = '',
}: {
  current: number | null
  previous: number | null
  unit?: string
}) {
  if (current === null || previous === null) {
    return <span className="text-[11px] text-muted-foreground">No prior comparison</span>
  }
  const diff = current - previous
  if (previous === 0) {
    return (
      <span className="text-[11px] font-medium text-muted-foreground tabular-nums">
        {diff === 0 ? 'No change' : `${diff > 0 ? '+' : ''}${diff}${unit} vs 0 prior`}
      </span>
    )
  }
  const pct = Number(((diff / previous) * 100).toFixed(1))
  return (
    <span
      className={`text-[11px] font-medium tabular-nums ${
        diff > 0
          ? 'text-emerald-700 dark:text-emerald-400'
          : diff < 0
            ? 'text-amber-700 dark:text-amber-400'
            : 'text-muted-foreground'
      }`}
    >
      {diff > 0 ? '+' : ''}
      {pct}% ({diff > 0 ? '+' : ''}
      {diff}
      {unit})
    </span>
  )
}

export function AnalyticsScopeDisclosure({
  departmentScopeLabel,
  academicYearLabel,
  verificationMode,
  dateSemantics,
  additiveNote,
}: {
  departmentScopeLabel: string
  academicYearLabel: string
  verificationMode: string
  dateSemantics?: string
  additiveNote?: string
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-border bg-muted/35 px-3.5 py-2 text-[11px] text-muted-foreground">
      <span>
        <strong className="font-semibold text-foreground">Scope:</strong> {departmentScopeLabel}
      </span>
      <span>
        <strong className="font-semibold text-foreground">Period:</strong> {academicYearLabel}
      </span>
      <span>
        <strong className="font-semibold text-foreground">Policy:</strong>{' '}
        {verificationMode === 'VERIFIED_ONLY' ? 'Verified only' : 'All statuses'}
      </span>
      {dateSemantics && <span>{dateSemantics}</span>}
      {additiveNote && (
        <span className="font-medium text-amber-700 dark:text-amber-400">{additiveNote}</span>
      )}
    </div>
  )
}

export function AnalyticsEmptyState({
  title,
  description,
}: {
  title: string
  description: string
}) {
  return (
    <div className="rounded-xl border border-dashed border-border bg-muted/20 px-4 py-8 text-center">
      <p className="text-sm font-medium text-foreground">{title}</p>
      <p className="mt-1 text-xs text-muted-foreground">{description}</p>
    </div>
  )
}

export interface HorizontalBarDatum {
  key: string
  label: string
  primaryValue: number
  secondaryValue?: number
  href?: string
}

export function AnalyticsHorizontalBarChart({
  title,
  description,
  primaryLabel,
  secondaryLabel,
  data,
  unit = '',
}: {
  title: string
  description?: string
  primaryLabel: string
  secondaryLabel?: string
  data: HorizontalBarDatum[]
  unit?: string
}) {
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const maxVal = Math.max(
    1,
    ...data.map((d) => Math.max(d.primaryValue, d.secondaryValue ?? 0)),
  )

  return (
    <section
      className="rounded-xl border border-border bg-card p-5"
      aria-label={title}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">{title}</h3>
          {description && (
            <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
          )}
        </div>
        <div className="inline-flex rounded-lg border border-border bg-background p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setView('chart')}
            aria-pressed={view === 'chart'}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
              view === 'chart' ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <BarChart3 size={12} /> Chart
          </button>
          <button
            type="button"
            onClick={() => setView('table')}
            aria-pressed={view === 'table'}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
              view === 'table' ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Table2 size={12} /> Table
          </button>
        </div>
      </div>

      {data.length === 0 ? (
        <div className="mt-4">
          <AnalyticsEmptyState
            title="No data in selected scope"
            description="Adjust department or academic-year filters to view records."
          />
        </div>
      ) : view === 'chart' ? (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap gap-4 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-primary" aria-hidden="true" />
              {primaryLabel}
            </span>
            {secondaryLabel && (
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-slate-400 dark:bg-slate-500" aria-hidden="true" />
                {secondaryLabel}
              </span>
            )}
          </div>
          <div className="space-y-2.5">
            {data.map((item) => {
              const pWidth = Math.max(0, Math.min(100, (item.primaryValue / maxVal) * 100))
              const sWidth =
                item.secondaryValue !== undefined
                  ? Math.max(0, Math.min(100, (item.secondaryValue / maxVal) * 100))
                  : null
              const rowContent = (
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-foreground">{item.label}</span>
                    <span className="shrink-0 text-muted-foreground tabular-nums">
                      {item.primaryValue}
                      {unit}
                      {item.secondaryValue !== undefined ? ` / ${item.secondaryValue}${unit}` : ''}
                    </span>
                  </div>
                  <div className="space-y-1">
                    <div
                      className="h-2.5 w-full overflow-hidden rounded bg-muted"
                      title={`${item.label} — ${primaryLabel}: ${item.primaryValue}${unit}`}
                    >
                      <div
                        className="h-full rounded bg-primary motion-reduce:transition-none"
                        style={{ width: `${pWidth}%` }}
                      />
                    </div>
                    {sWidth !== null && secondaryLabel && (
                      <div
                        className="h-2 w-full overflow-hidden rounded bg-muted"
                        title={`${item.label} — ${secondaryLabel}: ${item.secondaryValue}${unit}`}
                      >
                        <div
                          className="h-full rounded bg-slate-400 dark:bg-slate-500 motion-reduce:transition-none"
                          style={{ width: `${sWidth}%` }}
                        />
                      </div>
                    )}
                  </div>
                </div>
              )

              return item.href ? (
                <Link
                  key={item.key}
                  href={item.href}
                  prefetch={false}
                  className="block rounded-lg p-1.5 -mx-1.5 transition hover:bg-muted/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {rowContent}
                </Link>
              ) : (
                <div key={item.key} className="p-0.5">
                  {rowContent}
                </div>
              )
            })}
          </div>
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[320px] text-left text-xs">
            <thead className="border-b border-border text-muted-foreground">
              <tr>
                <th className="py-2 pr-3 font-medium">Category</th>
                <th className="py-2 px-3 text-right font-medium">{primaryLabel}</th>
                {secondaryLabel && (
                  <th className="py-2 pl-3 text-right font-medium">{secondaryLabel}</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {data.map((item) => (
                <tr key={item.key} className="hover:bg-muted/30">
                  <td className="py-2 pr-3 font-medium text-foreground">
                    {item.href ? (
                      <Link href={item.href} prefetch={false} className="hover:underline">
                        {item.label}
                      </Link>
                    ) : (
                      item.label
                    )}
                  </td>
                  <td className="py-2 px-3 text-right tabular-nums text-foreground">
                    {item.primaryValue}
                    {unit}
                  </td>
                  {secondaryLabel && (
                    <td className="py-2 pl-3 text-right tabular-nums text-muted-foreground">
                      {item.secondaryValue ?? 0}
                      {unit}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export interface ActionCenterItem {
  id: string
  title: string
  count: number
  explanation: string
  priority: 'HIGH' | 'MEDIUM' | 'LOW'
  href: string
}

export function AnalyticsActionCenter({ items }: { items: ActionCenterItem[] }) {
  return (
    <section className="rounded-xl border border-border bg-card p-5" aria-label="Action Center">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Action Center</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Deterministic operational items derived directly from current database records.
          </p>
        </div>
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
          <AlertTriangle size={13} /> {items.filter((i) => i.count > 0).length} active
        </span>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((item) => (
          <Link
            key={item.id}
            href={item.href}
            prefetch={false}
            className="flex flex-col justify-between rounded-lg border border-border bg-background p-3.5 transition hover:border-primary/40"
          >
            <div className="flex items-start justify-between gap-2">
              <span className="text-xs font-semibold text-foreground">{item.title}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  item.priority === 'HIGH' && item.count > 0
                    ? 'bg-destructive/15 text-destructive'
                    : item.priority === 'MEDIUM' && item.count > 0
                      ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                      : 'bg-muted text-muted-foreground'
                }`}
              >
                {item.count}
              </span>
            </div>
            <p className="mt-1.5 text-[11px] leading-snug text-muted-foreground">
              {item.explanation}
            </p>
          </Link>
        ))}
      </div>
    </section>
  )
}
