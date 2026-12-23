'use client'

import Link from 'next/link'
import { CalendarDays, ChevronRight, ShieldCheck } from 'lucide-react'
import {
  DELEGATED_CAPABILITY_REGISTRY,
  type DelegatedCapabilityKey,
} from '@/lib/delegation/capabilities'
import type { MyResponsibilityItem } from '@/lib/server/services/delegated-access'

export function MyResponsibilitiesView({
  featureEnabled,
  responsibilities,
}: {
  featureEnabled: boolean
  responsibilities: MyResponsibilityItem[]
}) {
  const active = responsibilities.filter((r) => r.state === 'ACTIVE')
  const scheduled = responsibilities.filter((r) => r.state === 'SCHEDULED')

  const hrefFor = (r: MyResponsibilityItem): string =>
    r.resourceType === 'DEPARTMENT_REPORT'
      ? `/responsibilities/reports/${encodeURIComponent(r.grantId)}`
      : `/responsibilities/${encodeURIComponent(r.eventId)}`

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-foreground">My Responsibilities</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Temporary, resource-specific responsibilities assigned to your account.
        </p>
      </div>

      {!featureEnabled ? (
        <div className="rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground">
          Delegated responsibilities are currently disabled in this environment.
        </div>
      ) : responsibilities.length === 0 ? (
        <div className="rounded-2xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">
          You have no active or scheduled delegated responsibilities right now.
        </div>
      ) : (
        <>
          <section className="space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Active ({active.length})
            </h2>
            {active.length === 0 ? (
              <p className="text-xs text-muted-foreground">No active responsibilities.</p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {active.map((r) => (
                  <Link
                    key={r.grantId}
                    href={hrefFor(r)}
                    className="group flex flex-col justify-between rounded-2xl border border-border bg-card p-4 transition hover:bg-muted/40"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                          <ShieldCheck size={11} /> ACTIVE · {r.resourceType === 'DEPARTMENT_REPORT' ? 'REPORT' : 'EVENT'}
                        </span>
                        <ChevronRight size={15} className="text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                      </div>
                      <h3 className="mt-2 text-sm font-semibold text-foreground">{r.responsibilityName}</h3>
                      <p className="text-xs text-muted-foreground">{r.title}</p>
                    </div>
                    <div className="mt-3 space-y-1.5 border-t border-border/70 pt-2.5 text-[11px] text-muted-foreground">
                      <div className="flex flex-wrap gap-1">
                        {r.capabilities.map((cap) => (
                          <span key={cap} className="rounded bg-muted px-1.5 py-0.5">
                            {DELEGATED_CAPABILITY_REGISTRY[cap as DelegatedCapabilityKey]?.label ?? cap}
                          </span>
                        ))}
                      </div>
                      <div className="flex items-center gap-1">
                        <CalendarDays size={12} />
                        Expires {new Date(r.expiresAt).toISOString().slice(0, 10)}
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>

          {scheduled.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Scheduled ({scheduled.length})
              </h2>
              <div className="divide-y divide-border rounded-2xl border border-border bg-card">
                {scheduled.map((r) => (
                  <div key={r.grantId} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
                    <div>
                      <div className="font-medium text-foreground">{r.responsibilityName}</div>
                      <div className="text-muted-foreground">{r.title}</div>
                    </div>
                    <span className="text-muted-foreground">
                      Starts {new Date(r.validFrom).toISOString().slice(0, 10)}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  )
}
