import type { Metadata } from 'next'
import Link from 'next/link'
import {
  AlertTriangle,
  Award,
  Building2,
  Calendar,
  CheckCircle2,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  UserCheck,
} from 'lucide-react'
import { resolvePublicVerificationByTokenService } from '@/lib/server/public-verification/service'
import { buildPublicVerificationUrl, resolveTrustedPublicOrigin } from '@/lib/server/public-verification/origin'
import { VerificationQrCode } from '@/components/shared/verification-qr'
import type { PublicVerificationResolutionState } from '@/lib/public-verification/contracts'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function generateMetadata({
  params,
}: {
  params: Promise<{ publicToken: string }>
}): Promise<Metadata> {
  const { publicToken } = await params
  const result = await resolvePublicVerificationByTokenService(publicToken)

  if (result.state !== 'VALID') {
    return {
      title: 'Credential Verification — Attainly',
      description: 'Official institutional credential verification status.',
      robots: { index: false, follow: false, nocache: true },
    }
  }

  const canonicalUrl = buildPublicVerificationUrl(publicToken)
  const ogDescription = `${result.authorityLabel}${result.institutionName ? ` · ${result.institutionName}` : ''}`
  return {
    metadataBase: new URL(resolveTrustedPublicOrigin()),
    title: `${result.title} — Verified Credential | Attainly`,
    description: ogDescription,
    alternates: { canonical: canonicalUrl },
    openGraph: {
      type: 'website',
      url: canonicalUrl,
      title: `${result.title} — Verified Credential`,
      description: ogDescription,
      siteName: 'Attainly',
    },
    robots: { index: false, follow: false, nocache: true },
  }
}

const INVALID_COPY: Record<
  Exclude<PublicVerificationResolutionState, 'VALID'>,
  { title: string; message: string; badge: string }
> = {
  NOT_FOUND: {
    badge: 'Invalid Link',
    title: 'Verification link not found',
    message:
      'This verification link does not match an active credential. It may have been mistyped or the underlying record may have been removed.',
  },
  REVOKED: {
    badge: 'Revoked',
    title: 'This verification link has been revoked',
    message:
      'The record owner or institution permanently revoked this verification link. It can no longer be used to confirm credential status.',
  },
  DISABLED: {
    badge: 'Sharing Disabled',
    title: 'Public sharing is currently disabled',
    message:
      'The record owner has temporarily turned off public access to this credential verification link.',
  },
  EXPIRED: {
    badge: 'Expired',
    title: 'This verification link has expired',
    message:
      'The validity window for this shared link has ended. Request an updated verification link from the credential holder.',
  },
  VERSION_CHANGED: {
    badge: 'Re-verification Required',
    title: 'Credential record has been updated',
    message:
      'The underlying record changed after this link was created. A fresh verification link must be issued for the updated version.',
  },
  INELIGIBLE: {
    badge: 'Not Currently Verified',
    title: 'Credential is not currently verified',
    message:
      'The underlying record is no longer in an approved, institution-verified state and cannot be displayed as verified.',
  },
  ACCOUNT_INACTIVE: {
    badge: 'Unavailable',
    title: 'Verification unavailable',
    message:
      'This credential verification page is currently unavailable because the associated account is inactive.',
  },
}

function formatReadableDate(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(`${iso}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  })
}

export default async function PublicVerificationPage({
  params,
}: {
  params: Promise<{ publicToken: string }>
}) {
  const { publicToken } = await params
  const data = await resolvePublicVerificationByTokenService(publicToken)
  const canonicalUrl = buildPublicVerificationUrl(publicToken)

  if (data.state !== 'VALID') {
    const copy = INVALID_COPY[data.state]
    const Icon = data.state === 'REVOKED' ? ShieldOff : data.state === 'NOT_FOUND' ? ShieldAlert : AlertTriangle

    return (
      <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        <div className="mx-auto flex min-h-screen max-w-2xl flex-col justify-between px-4 py-10 sm:px-6">
          <header className="flex items-center justify-between border-b border-slate-200 pb-5 dark:border-slate-800">
            <Link href="/" className="flex items-center gap-2.5 text-slate-900 dark:text-slate-50">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-700 text-sm font-extrabold text-white dark:bg-teal-500 dark:text-slate-950">
                A
              </span>
              <span className="text-base font-bold tracking-tight">Attainly Verification</span>
            </Link>
            <span className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
              Public Registry
            </span>
          </header>

          <main className="my-10 rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-10">
            <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
              <Icon size={26} aria-hidden="true" />
            </div>
            <span className="inline-block rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
              {copy.badge}
            </span>
            <h1 className="mt-4 text-2xl font-bold tracking-tight">{copy.title}</h1>
            <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              {copy.message}
            </p>
            {'verificationRef' in data && data.verificationRef && (
              <p className="mt-6 text-xs font-mono text-slate-500 dark:text-slate-400">
                Ref: {data.verificationRef}
              </p>
            )}
          </main>

          <footer className="border-t border-slate-200 pt-5 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            Verified through Attainly &middot; Institutional Academic Credential Verification
          </footer>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 print:bg-white dark:bg-slate-950 dark:text-slate-100">
      <div className="mx-auto flex min-h-screen max-w-3xl flex-col justify-between px-4 py-8 sm:px-6 sm:py-12">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-5 print:border-slate-300 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-700 text-sm font-extrabold text-white dark:bg-teal-500 dark:text-slate-950">
              A
            </span>
            <div>
              <p className="text-sm font-bold leading-tight tracking-tight">Attainly</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Credential Verification
              </p>
            </div>
          </div>
          {data.institutionName && (
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
              <Building2 size={14} className="text-slate-400" aria-hidden="true" />
              <span>{data.institutionName}</span>
            </div>
          )}
        </header>

        <main className="my-8 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm print:border-slate-300 print:shadow-none dark:border-slate-800 dark:bg-slate-900">
          {/* Status Banner */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-100 bg-emerald-50/80 px-6 py-4 dark:border-emerald-900/40 dark:bg-emerald-950/30 sm:px-8">
            <div className="flex items-center gap-2.5">
              <CheckCircle2
                size={20}
                className="shrink-0 text-emerald-700 dark:text-emerald-400"
                aria-hidden="true"
              />
              <div>
                <p className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                  {data.authorityLabel}
                </p>
                <p className="text-xs text-emerald-800/80 dark:text-emerald-300/80">
                  {data.recordTypeLabel}
                  {data.categoryLabel ? ` · ${data.categoryLabel}` : ''}
                </p>
              </div>
            </div>
            <span className="rounded-full border border-emerald-200 bg-white px-3 py-1 font-mono text-[11px] font-semibold text-emerald-900 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-300">
              {data.verificationRef}
            </span>
          </div>

          {/* Credential Details */}
          <div className="space-y-6 px-6 py-8 sm:px-8">
            <div>
              {data.statusBadge && (
                <span className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                  <Award size={13} aria-hidden="true" />
                  {data.statusBadge}
                </span>
              )}
              <h1 className="text-2xl font-bold leading-snug tracking-tight text-slate-900 dark:text-slate-50 sm:text-3xl">
                {data.title}
              </h1>
              {data.recipientName && (
                <p className="mt-3 flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
                  <UserCheck size={16} className="text-teal-700 dark:text-teal-400" aria-hidden="true" />
                  <span>
                    Awarded to{' '}
                    <strong className="font-semibold text-slate-900 dark:text-slate-50">
                      {data.recipientName}
                    </strong>
                  </span>
                </p>
              )}
            </div>

            {/* Structured Metadata Grid */}
            <dl className="grid gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50 sm:grid-cols-2 sm:p-5">
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Issuing Organization
                </dt>
                <dd className="mt-1 text-sm font-medium text-slate-900 dark:text-slate-100">
                  {data.issuingOrganization || data.institutionName || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {data.authorityKind === 'ISSUED_BY_INSTITUTION'
                    ? 'Origin & Verification'
                    : 'Verification Status'}
                </dt>
                <dd className="mt-1 text-sm font-medium text-slate-900 dark:text-slate-100">
                  {data.authorityLabel}
                </dd>
              </div>
              <div>
                <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <Calendar size={12} aria-hidden="true" />
                  Award / Issue Date
                </dt>
                <dd className="mt-1 text-sm font-medium text-slate-900 dark:text-slate-100">
                  {formatReadableDate(data.awardedAt)}
                </dd>
              </div>
              <div>
                <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <ShieldCheck size={12} aria-hidden="true" />
                  Institution Verified On
                </dt>
                <dd className="mt-1 text-sm font-medium text-slate-900 dark:text-slate-100">
                  {formatReadableDate(data.verifiedAt)}
                </dd>
              </div>
            </dl>

            {data.description && (
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Approved Summary
                </h2>
                <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                  {data.description}
                </p>
              </div>
            )}

            {/* Authenticity Notice + Local QR Code */}
            <div className="flex flex-col gap-5 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-950/60">
              <div className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                <p className="font-semibold text-slate-800 dark:text-slate-200">
                  About this verification
                </p>
                <p className="mt-1">{data.authorityExplanation}</p>
                <p className="mt-2">
                  Personal contact details, enrollment numbers, internal review comments, and private
                  evidence documents are intentionally excluded from this public page.
                </p>
              </div>
              <div className="shrink-0">
                <VerificationQrCode url={canonicalUrl} refCode={data.verificationRef} size={112} showDownloads />
              </div>
            </div>
          </div>
        </main>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-5 text-xs text-slate-500 print:border-slate-300 dark:border-slate-800 dark:text-slate-400">
          <span>Verified via Attainly</span>
          <span className="font-mono">Reference: {data.verificationRef}</span>
        </footer>
      </div>
    </div>
  )
}
