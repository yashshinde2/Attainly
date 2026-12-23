import Link from 'next/link'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import {
  authorizeResourceAction,
  getDelegatedEventReport,
  getDelegatedEventSummary,
  listDelegatedEventParticipants,
} from '@/lib/server/services/delegated-access'
import { DelegatedEventWorkspace } from '@/components/delegation/delegated-event-workspace'

export default async function DelegatedEventPage({
  params,
}: {
  params: Promise<{ eventId: string }>
}) {
  const principal = await getCurrentPrincipal()
  const { eventId } = await params

  const [sumDec, partDec, attDec, repDec, expDec] = await Promise.all([
    authorizeResourceAction(principal, { resourceType: 'EVENT', eventId, capability: 'EVENT_SUMMARY_VIEW' }),
    authorizeResourceAction(principal, { resourceType: 'EVENT', eventId, capability: 'EVENT_PARTICIPANTS_VIEW' }),
    authorizeResourceAction(principal, { resourceType: 'EVENT', eventId, capability: 'EVENT_ATTENDANCE_MARK' }),
    authorizeResourceAction(principal, { resourceType: 'EVENT', eventId, capability: 'EVENT_REPORT_VIEW' }),
    authorizeResourceAction(principal, { resourceType: 'EVENT', eventId, capability: 'EVENT_REPORT_EXPORT' }),
  ])

  if (!sumDec.allowed) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-12 text-center">
        <div className="rounded-2xl border border-border bg-card p-6">
          <h1 className="text-lg font-semibold text-foreground">Access unavailable</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Your delegated access to this event may have expired, been revoked, or not been granted.
          </p>
          <Link
            href="/responsibilities"
            className="mt-4 inline-flex rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground"
          >
            Back to My Responsibilities
          </Link>
        </div>
      </main>
    )
  }

  const [summary, participants, report] = await Promise.all([
    getDelegatedEventSummary(principal, eventId),
    partDec.allowed ? listDelegatedEventParticipants(principal, eventId, { limit: 25 }) : Promise.resolve(null),
    repDec.allowed ? getDelegatedEventReport(principal, eventId) : Promise.resolve(null),
  ])

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <DelegatedEventWorkspace
        event={summary}
        participants={participants}
        report={report}
        canMarkAttendance={attDec.allowed}
        canExportReport={expDec.allowed}
      />
    </main>
  )
}
