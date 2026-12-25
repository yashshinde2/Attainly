'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { ArrowLeft, Download, Search, ShieldAlert } from 'lucide-react'
import { markDelegatedAttendanceAction } from '@/app/actions/delegated-access'

interface EventSummary {
  id: string
  title: string
  categoryCode: string | null
  subcategory: string | null
  status: string
  venue: string | null
  mode: string
  level: string
  startsAt: Date
  endsAt: Date
}

interface ParticipantRow {
  participationId: string
  displayName: string
  identifier: string | null
  role: string
  registrationStatus: string
  attendanceStatus: string
}

interface EventReport {
  eventId: string
  registered: number
  confirmed: number
  attended: number
  absent: number
  pending: number
  cancelled: number
  winners: number
  certificates: number
}

export function DelegatedEventWorkspace({
  event,
  participants,
  page = 1,
  pageSize = 25,
  search = '',
  attendanceStatus = '',
  report,
  canMarkAttendance,
  canExportReport,
}: {
  event: EventSummary
  participants: { total: number; items: ParticipantRow[] } | null
  page?: number
  pageSize?: number
  search?: string
  attendanceStatus?: string
  report: EventReport | null
  canMarkAttendance: boolean
  canExportReport: boolean
}) {
  const totalPages = participants ? Math.max(1, Math.ceil(participants.total / pageSize)) : 1
  const buildPageHref = (targetPage: number) => {
    const sp = new URLSearchParams()
    if (search) sp.set('q', search)
    if (attendanceStatus) sp.set('attendanceStatus', attendanceStatus)
    if (targetPage > 1) sp.set('page', String(targetPage))
    const qs = sp.toString()
    return qs ? `/responsibilities/${event.id}?${qs}` : `/responsibilities/${event.id}`
  }
  const router = useRouter()
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  function handleMark(
    participationId: string,
    expectedAttendanceStatus: string,
    status: 'PRESENT' | 'ABSENT',
  ) {
    setFeedback(null)
    setPendingId(participationId)
    startTransition(async () => {
      const res = await markDelegatedAttendanceAction({
        eventId: event.id,
        participationId,
        expectedAttendanceStatus,
        attendanceStatus: status,
      })
      setPendingId(null)
      setFeedback({
        kind: res.status === 'success' ? 'ok' : 'err',
        text: res.message,
      })
      router.refresh()
    })
  }

  const buildFilterHref = (nextStatus: string) => {
    const sp = new URLSearchParams()
    if (search) sp.set('q', search)
    if (nextStatus) sp.set('attendanceStatus', nextStatus)
    const qs = sp.toString()
    return qs ? `/responsibilities/${event.id}?${qs}` : `/responsibilities/${event.id}`
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/responsibilities"
          className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft size={14} /> My Responsibilities
        </Link>
        <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/60 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
          <ShieldAlert size={12} /> Delegated access for this event only.
        </span>
      </div>

      <section className="rounded-2xl border border-border bg-card p-5">
        <h1 className="text-lg font-semibold text-foreground">{event.title}</h1>
        <p className="mt-1 text-xs text-muted-foreground">
          {[event.categoryCode, event.subcategory, event.mode, event.venue, event.status].filter(Boolean).join(' · ')}
        </p>
        <p className="mt-1 text-[11px] text-muted-foreground">
          {new Date(event.startsAt).toISOString().slice(0, 10)} → {new Date(event.endsAt).toISOString().slice(0, 10)}
        </p>
      </section>

      {report && (
        <section className="rounded-2xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground">Aggregate Event Report</h2>
            {canExportReport && (
              <a
                href={`/api/delegation/events/${encodeURIComponent(event.id)}/export`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-3 py-1.5 text-xs font-medium hover:bg-muted"
              >
                <Download size={13} /> Export Summary CSV
              </a>
            )}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              { label: 'Registered', value: report.registered },
              { label: 'Confirmed', value: report.confirmed },
              { label: 'Attended', value: report.attended },
              { label: 'Absent', value: report.absent },
              { label: 'Pending', value: report.pending },
              { label: 'Cancelled', value: report.cancelled },
              { label: 'Winners', value: report.winners },
              { label: 'Certificates', value: report.certificates },
            ].map((m) => (
              <div key={m.label} className="rounded-xl border border-border/70 bg-muted/30 px-3 py-2">
                <div className="text-[11px] text-muted-foreground">{m.label}</div>
                <div className="text-base font-semibold text-foreground">{m.value}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      {participants && (
        <section className="rounded-2xl border border-border bg-card p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground">
              Participant Roster ({participants.total})
            </h2>
            {feedback && (
              <span
                role="status"
                className={`text-xs font-medium ${feedback.kind === 'err' ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-400'}`}
              >
                {feedback.text}
              </span>
            )}
          </div>

          {/* Search & Attendance Status Filters */}
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <form method="GET" action={`/responsibilities/${event.id}`} className="flex flex-1 flex-wrap items-center gap-2 min-w-[220px]">
              {attendanceStatus && <input type="hidden" name="attendanceStatus" value={attendanceStatus} />}
              <input
                type="search"
                name="q"
                defaultValue={search}
                placeholder="Search participant name…"
                aria-label="Search participant name"
                className="min-h-[36px] flex-1 min-w-[160px] rounded-xl border border-input bg-background px-3 text-xs"
              />
              <button
                type="submit"
                className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-border bg-background px-3 text-xs font-medium hover:bg-muted"
              >
                <Search size={13} /> Search
              </button>
              {(search || attendanceStatus) && (
                <Link
                  href={`/responsibilities/${event.id}`}
                  className="inline-flex min-h-[36px] items-center rounded-xl border border-border px-2.5 text-xs text-muted-foreground hover:bg-muted"
                >
                  Clear filters
                </Link>
              )}
            </form>
            <div className="flex flex-wrap gap-1" role="navigation" aria-label="Attendance status filter">
              {[
                { label: 'All', val: '' },
                { label: 'Pending', val: 'PENDING' },
                { label: 'Present', val: 'PRESENT' },
                { label: 'Absent', val: 'ABSENT' },
              ].map((opt) => (
                <Link
                  key={opt.label}
                  href={buildFilterHref(opt.val)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                    attendanceStatus === opt.val
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-background text-muted-foreground hover:bg-muted'
                  }`}
                >
                  {opt.label}
                </Link>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead className="border-b border-border bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Participant</th>
                  <th className="px-3 py-2 font-medium">Role</th>
                  <th className="px-3 py-2 font-medium">Registration</th>
                  <th className="px-3 py-2 font-medium">Attendance</th>
                  {canMarkAttendance && <th className="px-3 py-2 font-medium text-right">Mark</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {participants.items.map((p) => {
                  const isCancelled = p.registrationStatus === 'CANCELLED'
                  const busy = isPending && pendingId === p.participationId
                  return (
                    <tr key={p.participationId}>
                      <td className="px-3 py-2">
                        <div className="font-medium text-foreground">{p.displayName}</div>
                        {p.identifier && <div className="text-[11px] text-muted-foreground">{p.identifier}</div>}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">{p.role}</td>
                      <td className="px-3 py-2 text-muted-foreground">{p.registrationStatus}</td>
                      <td className="px-3 py-2 text-muted-foreground">{p.attendanceStatus}</td>
                      {canMarkAttendance && (
                        <td className="px-3 py-2 text-right">
                          {isCancelled ? (
                            <span className="text-[11px] text-muted-foreground">Read-only</span>
                          ) : (
                            <div className="inline-flex gap-1">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleMark(p.participationId, p.attendanceStatus, 'PRESENT')}
                                className="rounded-lg border border-border px-2 py-1 text-[11px] font-medium hover:bg-muted disabled:opacity-50"
                              >
                                Present
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleMark(p.participationId, p.attendanceStatus, 'ABSENT')}
                                className="rounded-lg border border-border px-2 py-1 text-[11px] font-medium hover:bg-muted disabled:opacity-50"
                              >
                                Absent
                              </button>
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {totalPages > 1 && (
            <nav aria-label="Participant pagination" className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
              <span>
                Page {page} of {totalPages} ({participants.total} matching)
              </span>
              <div className="flex gap-1.5">
                {page > 1 ? (
                  <Link href={buildPageHref(page - 1)} className="rounded-lg border border-border px-2.5 py-1 text-foreground hover:bg-muted">
                    Previous
                  </Link>
                ) : (
                  <span className="rounded-lg border border-border/50 px-2.5 py-1 opacity-50">Previous</span>
                )}
                {page < totalPages ? (
                  <Link href={buildPageHref(page + 1)} className="rounded-lg border border-border px-2.5 py-1 text-foreground hover:bg-muted">
                    Next
                  </Link>
                ) : (
                  <span className="rounded-lg border border-border/50 px-2.5 py-1 opacity-50">Next</span>
                )}
              </div>
            </nav>
          )}
        </section>
      )}
    </div>
  )
}
