import Link from 'next/link'
import { AlertCircle, ArrowRight, Bell, CheckCircle2 } from 'lucide-react'
import type { StudentNotificationItem } from '@/lib/server/services/student-overview'
import { StudentSectionHeader } from './shared-ui'

export function StudentNotificationsSection({
  notifications,
}: {
  notifications: StudentNotificationItem[]
}) {
  return (
    <div className="rounded-[20px] border border-[var(--stroke)] bg-[var(--surface)] p-5 shadow-[0_3px_6px_rgba(19,34,73,0.03)] sm:p-7">
      <StudentSectionHeader
        title="Notifications & Action Items"
        description="Reviewer feedback, verification updates, and profile completion reminders."
        badge={`${notifications.length} Total`}
      />

      {notifications.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--stroke)] p-10 text-center text-[15px] text-[var(--subtle)]">
          You have no pending notifications or action items.
        </div>
      ) : (
        <div className="divide-y divide-[var(--stroke)] border-t border-[var(--stroke)]">
          {notifications.map((n) => (
            <Link
              key={n.id}
              href={n.href}
              prefetch={false}
              className="flex min-h-[64px] items-start justify-between gap-4 py-4 transition hover:text-[var(--focus)]"
            >
              <div className="flex items-start gap-3.5">
                {n.severity === 'action_required' ? (
                  <AlertCircle size={20} className="mt-0.5 shrink-0 text-destructive" />
                ) : n.severity === 'success' ? (
                  <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-teal-600" />
                ) : (
                  <Bell size={20} className="mt-0.5 shrink-0 text-[var(--focus)]" />
                )}
                <div>
                  <p className="text-base font-semibold text-[var(--ink)]">{n.title}</p>
                  <p className="mt-1 text-sm text-[var(--subtle)]">{n.message}</p>
                  <p className="mt-1 text-[13px] text-[var(--subtle)]">
                    {new Date(n.timestamp).toLocaleString('en-GB', { timeZone: 'UTC' })}
                  </p>
                </div>
              </div>
              <span className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 text-[15px] font-semibold text-[var(--focus)]">
                Open <ArrowRight size={15} />
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
