import type { Metadata } from 'next'
import Link from 'next/link'
import {
  AlertTriangle,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  MapPin,
  ShieldOff,
  Users,
} from 'lucide-react'
import { resolvePublicEventByTokenService } from '@/lib/server/public-verification/event-service'
import { resolveTrustedPublicOrigin } from '@/lib/server/public-verification/origin'
import { AttainlyLogo } from '@/components/shared/attainly-logo'
import { VerificationQrCode } from '@/components/shared/verification-qr'
import { PublicEventGallery } from '@/components/shared/public-event-gallery'

export const dynamic = 'force-dynamic'
export const revalidate = 0

function formatIstDateTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  })}, ${d.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  })} IST`
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ publicToken: string }>
}): Promise<Metadata> {
  const { publicToken } = await params
  const data = await resolvePublicEventByTokenService(publicToken)
  const origin = resolveTrustedPublicOrigin()

  if (data.state !== 'VALID') {
    return {
      metadataBase: new URL(origin),
      title: 'Institutional Event — Attainly',
      robots: { index: false, follow: false, nocache: true },
    }
  }
  const canonicalUrl = `${origin}/events/public/${encodeURIComponent(publicToken)}`
  return {
    metadataBase: new URL(origin),
    title: `${data.title} — ${data.institutionName || 'Attainly Events'}`,
    description: `${data.categoryLabel}${data.institutionName ? ` · ${data.institutionName}` : ''}`,
    alternates: { canonical: canonicalUrl },
    openGraph: {
      type: 'website',
      url: canonicalUrl,
      title: data.title,
      description: `${data.eventStatus === 'CANCELLED' ? 'CANCELLED · ' : data.recordType === 'ADMIN_EVENT_HIGHLIGHTS' ? 'Event Highlights · ' : ''}${data.categoryLabel}`,
      siteName: 'Attainly',
    },
    robots: { index: false, follow: false, nocache: true },
  }
}

export default async function PublicEventPage({
  params,
}: {
  params: Promise<{ publicToken: string }>
}) {
  const { publicToken } = await params
  const data = await resolvePublicEventByTokenService(publicToken)
  const origin = resolveTrustedPublicOrigin()
  const canonicalUrl = `${origin}/events/public/${encodeURIComponent(publicToken)}`

  if (data.state !== 'VALID') {
    const Icon = data.state === 'REVOKED' ? ShieldOff : AlertTriangle
    return (
      <div className="min-h-screen bg-[#f6f7fb] text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        <div className="mx-auto flex min-h-screen max-w-2xl flex-col justify-between px-4 py-10 sm:px-6">
          <header className="flex items-center justify-between border-b border-slate-200 pb-5 dark:border-slate-800">
            <Link href="/" aria-label="Attainly home">
              <AttainlyLogo size="sm" />
            </Link>
            <span className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
              Public Event Page
            </span>
          </header>
          <main className="my-10 rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
              <Icon size={22} aria-hidden="true" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight">Event page unavailable</h1>
            <p className="mx-auto mt-2 max-w-md text-[15px] text-slate-600 dark:text-slate-300">
              {data.state === 'REVOKED'
                ? 'This public event link has been revoked by the institution.'
                : data.state === 'DISABLED'
                  ? 'Public visibility for this event is currently paused.'
                  : 'This event link could not be found or is not published publicly.'}
            </p>
          </main>
          <footer className="border-t border-slate-200 pt-5 text-center text-xs text-slate-500 dark:border-slate-800">
            Attainly Institutional Events
          </footer>
        </div>
      </div>
    )
  }

  const isCancelled = data.eventStatus === 'CANCELLED'
  const isHighlights = data.recordType === 'ADMIN_EVENT_HIGHLIGHTS' || data.eventStatus === 'COMPLETED'

  return (
    <div className="min-h-screen bg-[#f6f7fb] text-slate-900 print:bg-white dark:bg-slate-950 dark:text-slate-100">
      <div className="mx-auto flex min-h-screen max-w-3xl flex-col justify-between px-4 py-8 sm:px-6 sm:py-12">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-5 dark:border-slate-800">
          <AttainlyLogo size="md" />
          {data.institutionName && (
            <div className="flex items-center gap-1.5 text-[13px] font-medium text-slate-700 dark:text-slate-300">
              <Building2 size={14} className="text-[#132249] dark:text-slate-400" aria-hidden="true" />
              <span>{data.institutionName}</span>
            </div>
          )}
        </header>

        <main className="my-8 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className={`h-1.5 w-full ${isCancelled ? 'bg-red-500' : 'bg-[#ff5b33]'}`} aria-hidden="true" />

          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-6 py-4 dark:border-slate-800 sm:px-8">
            <div className="flex items-center gap-2">
              {isCancelled ? (
                <AlertTriangle size={18} className="text-red-600" aria-hidden="true" />
              ) : isHighlights ? (
                <CheckCircle2 size={18} className="text-emerald-600" aria-hidden="true" />
              ) : (
                <Calendar size={18} className="text-[#ff5b33]" aria-hidden="true" />
              )}
              <span
                className={`text-[14px] font-semibold ${
                  isCancelled
                    ? 'text-red-700 dark:text-red-300'
                    : isHighlights
                      ? 'text-emerald-800 dark:text-emerald-300'
                      : 'text-[#132249] dark:text-slate-100'
                }`}
              >
                {isCancelled ? 'Event Cancelled' : isHighlights ? 'Event Highlights' : 'Upcoming Event'}
              </span>
              <span className="text-[13px] text-slate-500">· {data.categoryLabel}</span>
            </div>
            <span className="rounded-lg bg-slate-100 px-3 py-1 font-mono text-[12px] font-semibold text-[#132249] dark:bg-slate-800 dark:text-slate-200">
              {data.verificationRef}
            </span>
          </div>

          <div className="space-y-6 px-6 py-8 sm:px-8">
            {data.poster && (
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-800">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={data.poster.mediaUrl}
                  alt={data.poster.altText || `${data.title} poster`}
                  className="max-h-[420px] w-full object-cover"
                />
              </div>
            )}

            <div>
              <h1 className="text-2xl font-bold leading-tight tracking-tight text-[#132249] dark:text-slate-50 sm:text-3xl">
                {data.title}
              </h1>
              {data.departmentName && (
                <p className="mt-2 text-[14px] text-slate-600 dark:text-slate-400">
                  Organized by <strong className="font-semibold text-slate-900 dark:text-slate-100">{data.departmentName}</strong>
                </p>
              )}
            </div>

            {isCancelled && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[14px] text-red-800 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-200">
                This event has been cancelled. Registration is closed.
              </div>
            )}

            <dl className="grid gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50 sm:grid-cols-2 sm:p-5">
              <div>
                <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <Calendar size={12} aria-hidden="true" /> Schedule (IST)
                </dt>
                <dd className="mt-1 text-[14px] font-medium text-slate-900 dark:text-slate-100">
                  {formatIstDateTime(data.startsAtIso)}
                </dd>
              </div>
              {data.venue && (
                <div>
                  <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <MapPin size={12} aria-hidden="true" /> Venue / Mode
                  </dt>
                  <dd className="mt-1 text-[14px] font-medium text-slate-900 dark:text-slate-100">
                    {data.venue}
                  </dd>
                </div>
              )}
              {data.registrationDeadlineIso && !isHighlights && (
                <div>
                  <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <Clock size={12} aria-hidden="true" /> Registration Deadline
                  </dt>
                  <dd className="mt-1 text-[14px] font-medium text-slate-900 dark:text-slate-100">
                    {formatIstDateTime(data.registrationDeadlineIso)}
                  </dd>
                </div>
              )}
              <div>
                <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <Users size={12} aria-hidden="true" /> Eligibility
                </dt>
                <dd className="mt-1 text-[14px] font-medium text-slate-900 dark:text-slate-100">
                  {data.eligibilitySummary}
                </dd>
              </div>
            </dl>

            {/* Accurate Authoritative Statistics (Completed Events) */}
            {isHighlights && data.stats && (
              <section aria-label="Confirmed event statistics" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  { label: 'Registrations', val: data.stats.registrations },
                  { label: 'Confirmed Attendance', val: data.stats.confirmedAttendance },
                  { label: 'Unique Participants', val: data.stats.uniqueParticipants },
                  {
                    label:
                      data.stats.confirmedTeams > 0
                        ? `Participating Team${data.stats.confirmedTeams === 1 ? '' : 's'}`
                        : data.stats.teams > 0
                          ? `Registered Team${data.stats.teams === 1 ? '' : 's'}`
                          : `Winner${data.stats.winnersCount === 1 ? '' : 's'}`,
                    val:
                      data.stats.confirmedTeams > 0
                        ? data.stats.confirmedTeams
                        : data.stats.teams > 0
                          ? data.stats.teams
                          : data.stats.winnersCount,
                  },
                ].map((kpi) => (
                  <div key={kpi.label} className="rounded-xl border border-slate-200 bg-white p-3 text-center dark:border-slate-800 dark:bg-slate-950/40">
                    <p className="text-2xl font-bold text-[#132249] dark:text-slate-50">{kpi.val}</p>
                    <p className="mt-0.5 text-[11px] font-medium text-slate-500">{kpi.label}</p>
                  </div>
                ))}
              </section>
            )}

            {(isHighlights ? data.completionSummary || data.description : data.description) && (
              <div>
                <h2 className="text-[12px] font-semibold uppercase tracking-wider text-slate-500">
                  {isHighlights ? 'Event Summary' : 'About this Event'}
                </h2>
                <p className="mt-2 whitespace-pre-line text-[15px] leading-relaxed text-slate-700 dark:text-slate-300">
                  {isHighlights ? data.completionSummary || data.description : data.description}
                </p>
              </div>
            )}

            {/* Approved Winner Recognition (only when authorized & non-empty) */}
            {data.winners.length > 0 && (
              <section aria-label="Approved winner recognition" className="space-y-3">
                <h2 className="text-[12px] font-semibold uppercase tracking-wider text-slate-500">
                  Winner Recognition
                </h2>
                <div className="grid gap-3 sm:grid-cols-2">
                  {data.winners.map((w, idx) => (
                    <div key={`${w.displayName}-${idx}`} className="rounded-xl border border-amber-200/80 bg-amber-50/50 p-3.5 dark:border-amber-900/40 dark:bg-amber-950/20">
                      <p className="text-[12px] font-semibold text-amber-800 dark:text-amber-300">{w.position}</p>
                      <p className="mt-0.5 text-[15px] font-bold text-[#132249] dark:text-slate-100">{w.displayName}</p>
                      {(w.teamName || w.departmentName) && (
                        <p className="mt-0.5 text-[12px] text-slate-600 dark:text-slate-400">
                          {[w.teamName, w.departmentName].filter(Boolean).join(' · ')}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Approved Event Photograph Gallery (only when authorized & non-empty) */}
            {data.photos.length > 0 && <PublicEventGallery photos={data.photos} />}

            {/* Registration CTA (Upcoming only) */}
            {!isHighlights && !isCancelled && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-4 dark:bg-slate-950/60">
                <p className="text-[14px] text-slate-700 dark:text-slate-300">
                  {data.registrationState === 'EXTERNAL_REGISTRATION'
                    ? 'Registration is hosted on an approved external HTTPS portal.'
                    : data.registrationState === 'INSTITUTION_LOGIN_REQUIRED'
                      ? 'Sign in with your institutional account to register.'
                      : data.registrationState === 'DEADLINE_PASSED'
                        ? 'Registration deadline has passed.'
                        : data.registrationState === 'CAPACITY_REACHED'
                          ? 'This event has reached full capacity.'
                          : 'Registration is currently closed.'}
                </p>
                {data.registrationState === 'EXTERNAL_REGISTRATION' && data.externalRegistrationUrl ? (
                  <a
                    href={data.externalRegistrationUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[42px] items-center rounded-xl bg-[#132249] px-5 text-[14px] font-semibold text-white hover:opacity-95"
                  >
                    Register (External Site)
                  </a>
                ) : data.registrationState === 'INSTITUTION_LOGIN_REQUIRED' ? (
                  <Link
                    href="/login"
                    className="inline-flex min-h-[42px] items-center rounded-xl bg-[#132249] px-5 text-[14px] font-semibold text-white hover:opacity-95"
                  >
                    Sign in to Register
                  </Link>
                ) : null}
              </div>
            )}

            <div className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-950/60">
              <p className="max-w-md text-[13px] leading-relaxed text-slate-600 dark:text-slate-400">
                This is a public institutional event page, separate from personal credential verification.
                Private documents, attendance sheets, and personal contact details are excluded.
              </p>
              <div className="shrink-0">
                <VerificationQrCode url={canonicalUrl} refCode={data.verificationRef} size={108} showDownloads />
              </div>
            </div>
          </div>
        </main>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-5 text-xs text-slate-500 dark:border-slate-800">
          <span>Published via Attainly</span>
          <span>Public Institutional Event Page</span>
        </footer>
      </div>
    </div>
  )
}
