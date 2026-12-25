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
  searchParams,
}: {
  params: Promise<{ eventId: string }>
  searchParams: Promise<{ page?: string; q?: string; attendanceStatus?: string }>
}) {
  const principal = await getCurrentPrincipal()
  const { eventId } = await params
  const sp = await searchParams
  const page = Math.max(1, Number.parseInt(sp.page ?? '1', 10) || 1)
  const pageSize = 25
  const search = sp.q?.trim() || undefined
  const attendanceStatus = sp.attendanceStatus?.trim() || undefined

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
    partDec.allowed
      ? listDelegatedEventParticipants(principal, eventId, {
          offset: (page - 1) * pageSize,
          limit: pageSize,
          search,
          attendanceStatus,
        })
      : Promise.resolve(null),
    repDec.allowed ? getDelegatedEventReport(principal, eventId) : Promise.resolve(null),
  ])

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <DelegatedEventWorkspace
        event={summary}
        participants={participants}
        page={page}
        pageSize={pageSize}
        search={search ?? ''}
        attendanceStatus={attendanceStatus ?? ''}
        report={report}
        canMarkAttendance={attDec.allowed}
        canExportReport={expDec.allowed}
      />
    </main>
  )
}
