import Link from 'next/link'
import { AlertCircle, ArrowRight, Bell, CheckCircle2, KeyRound } from 'lucide-react'
import type { StudentNotificationItem } from '@/lib/server/services/student-overview'
import { StudentSectionHeader } from './shared-ui'

type NotificationGroupKey = 'action' | 'delegation' | 'outcome' | 'updates'

function classifyNotification(n: StudentNotificationItem): NotificationGroupKey {
  if (n.href.startsWith('/responsibilities')) return 'delegation'
  if (n.severity === 'action_required') return 'action'
  if (n.severity === 'success') return 'outcome'
  return 'updates'
}

const GROUP_META: Record<
  NotificationGroupKey,
  { title: string; subtitle: string }
> = {
  action: {
    title: 'Action Required & Corrections',
    subtitle: 'Items that need your update, evidence, or resubmission.',
  },
  delegation: {
    title: 'Delegated Responsibilities',
    subtitle: 'Time-bound event or department report assignments.',
  },
  outcome: {
    title: 'Verification Outcomes',
    subtitle: 'Approved and verified records.',
  },
  updates: {
    title: 'Updates & Reminders',
    subtitle: 'General institutional notifications and events.',
  },
}

const GROUP_ORDER: readonly NotificationGroupKey[] = ['action', 'delegation', 'outcome', 'updates']

export function StudentNotificationsSection({
  notifications,
}: {
  notifications: StudentNotificationItem[]
}) {
  const grouped: Record<NotificationGroupKey, StudentNotificationItem[]> = {
    action: [],
    delegation: [],
    outcome: [],
    updates: [],
  }

  for (const n of notifications) {
    grouped[classifyNotification(n)].push(n)
  }

  return (
    <div className="rounded-[20px] border border-[var(--stroke)] bg-[var(--surface)] p-5 shadow-[0_3px_6px_rgba(19,34,73,0.03)] sm:p-7">
      <StudentSectionHeader
        title="Notifications & Action Center"
        description="Grouped reviewer feedback, verification outcomes, delegated responsibilities, and reminders."
        badge={`${notifications.length} Total`}
      />

      {notifications.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--stroke)] p-10 text-center text-[15px] text-[var(--subtle)]">
          You have no pending notifications or action items.
        </div>
      ) : (
        <div className="space-y-6">
          {GROUP_ORDER.map((groupKey) => {
            const items = grouped[groupKey]
            if (items.length === 0) return null
            const meta = GROUP_META[groupKey]
            return (
              <section key={groupKey} aria-label={meta.title} className="space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--ink)]">{meta.title}</h3>
                    <p className="text-xs text-[var(--subtle)]">{meta.subtitle}</p>
                  </div>
                  <span className="rounded-full bg-[var(--canvas)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ink)]">
                    {items.length}
                  </span>
                </div>
                <div className="divide-y divide-[var(--stroke)] border-t border-[var(--stroke)]">
                  {items.map((n) => (
                    <Link
                      key={n.id}
                      href={n.href}
                      prefetch={false}
                      className="flex min-h-[60px] items-start justify-between gap-4 py-3.5 transition hover:text-[var(--focus)]"
                    >
                      <div className="flex items-start gap-3">
                        {groupKey === 'delegation' ? (
                          <KeyRound size={18} className="mt-0.5 shrink-0 text-[var(--focus)]" aria-hidden="true" />
                        ) : n.severity === 'action_required' ? (
                          <AlertCircle size={18} className="mt-0.5 shrink-0 text-destructive" aria-hidden="true" />
                        ) : n.severity === 'success' ? (
                          <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-teal-600" aria-hidden="true" />
                        ) : (
                          <Bell size={18} className="mt-0.5 shrink-0 text-[var(--focus)]" aria-hidden="true" />
                        )}
                        <div>
                          <p className="text-[15px] font-semibold text-[var(--ink)]">{n.title}</p>
                          <p className="mt-0.5 text-sm text-[var(--subtle)]">{n.message}</p>
                          <p className="mt-0.5 text-xs text-[var(--subtle)]">
                            {new Date(n.timestamp).toLocaleString('en-GB', { timeZone: 'UTC' })}
                          </p>
                        </div>
                      </div>
                      <span className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 text-sm font-semibold text-[var(--focus)]">
                        {groupKey === 'action' ? 'Fix now' : 'Open'} <ArrowRight size={14} />
                      </span>
                    </Link>
                  ))}
                </div>
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}
