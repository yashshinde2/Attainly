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
import { AttainlyLogo } from '@/components/shared/attainly-logo'
import { VerificationQrCode } from '@/components/shared/verification-qr'
import type { PublicVerificationResolutionState } from '@/lib/public-verification/contracts'

export const dynamic = 'force-dynamic'
export const revalidate = 0

function cleanInstitutionName(name: string | null | undefined): string | null {
  if (!name) return null
  return name.replace(/\s+,/g, ',').replace(/\s{2,}/g, ' ').trim()
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ publicToken: string }>
}): Promise<Metadata> {
  const { publicToken } = await params
  const result = await resolvePublicVerificationByTokenService(publicToken)

  if (result.state !== 'VALID') {
    return {
      metadataBase: new URL(resolveTrustedPublicOrigin()),
      title: 'Credential Verification — Attainly',
      description: 'Official institutional credential verification status.',
      robots: { index: false, follow: false, nocache: true },
    }
  }

  const canonicalUrl = buildPublicVerificationUrl(publicToken)
  const inst = cleanInstitutionName(result.institutionName)
  const ogDescription = `${result.authorityLabel}${inst ? ` · ${inst}` : ''}`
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
      'This link does not match an active credential. It may be mistyped or the underlying record may have been removed.',
  },
  REVOKED: {
    badge: 'Revoked',
    title: 'This verification link has been revoked',
    message:
      'The record owner or institution permanently revoked this verification link.',
  },
  DISABLED: {
    badge: 'Paused',
    title: 'Public sharing is currently disabled',
    message:
      'The record owner has temporarily turned off public access to this verification link.',
  },
  EXPIRED: {
    badge: 'Expired',
    title: 'This verification link has expired',
    message:
      'The validity window for this shared link has ended. Request a fresh link from the credential holder.',
  },
  VERSION_CHANGED: {
    badge: 'Updated',
    title: 'Credential record has been updated',
    message:
      'The underlying record changed after this link was issued. A fresh verification link is required.',
  },
  INELIGIBLE: {
    badge: 'Unavailable',
    title: 'Credential is not currently verified',
    message:
      'The underlying record is no longer in an approved, institution-verified state.',
  },
  ACCOUNT_INACTIVE: {
    badge: 'Unavailable',
    title: 'Verification unavailable',
    message: 'This verification page is unavailable because the associated account is inactive.',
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
            <Link href="/" aria-label="Attainly home">
              <AttainlyLogo size="sm" />
            </Link>
            <span className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
              Public Verification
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
            <p className="mx-auto mt-3 max-w-md text-[15px] leading-relaxed text-slate-600 dark:text-slate-300">
              {copy.message}
            </p>
            {'verificationRef' in data && data.verificationRef && (
              <p className="mt-6 font-mono text-xs text-slate-500 dark:text-slate-400">
                {data.verificationRef}
              </p>
            )}
          </main>

          <footer className="border-t border-slate-200 pt-5 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            Verified via Attainly
          </footer>
        </div>
      </div>
    )
  }

  const instName = cleanInstitutionName(data.institutionName)

  return (
    <div className="min-h-screen bg-[#f6f7fb] text-slate-900 print:bg-white dark:bg-slate-950 dark:text-slate-100">
      <div className="mx-auto flex min-h-screen max-w-3xl flex-col justify-between px-4 py-8 sm:px-6 sm:py-12">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-5 print:border-slate-300 dark:border-slate-800">
          <AttainlyLogo size="md" />
          {instName && (
            <div className="flex items-center gap-1.5 text-[13px] font-medium text-slate-700 dark:text-slate-300">
              <Building2 size={14} className="text-[#132249] dark:text-slate-400" aria-hidden="true" />
              <span>{instName}</span>
            </div>
          )}
        </header>

        <main className="my-8 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm print:border-slate-300 print:shadow-none dark:border-slate-800 dark:bg-slate-900">
          {/* Brand Top Stripe */}
          <div className="h-1.5 w-full bg-[#ff5b33]" aria-hidden="true" />

          {/* Status Banner — green reserved strictly for verified state */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-6 py-4 dark:border-slate-800 sm:px-8">
            <div className="flex items-center gap-2.5">
              <CheckCircle2
                size={20}
                className="shrink-0 text-emerald-600 dark:text-emerald-400"
                aria-hidden="true"
              />
              <div>
                <p className="text-[14px] font-semibold text-emerald-800 dark:text-emerald-300">
                  {data.authorityLabel}
                </p>
                <p className="text-[13px] text-slate-500 dark:text-slate-400">
                  {data.recordTypeLabel}
                  {data.categoryLabel ? ` · ${data.categoryLabel}` : ''}
                </p>
              </div>
            </div>
            <span className="rounded-lg bg-slate-100 px-3 py-1 font-mono text-[12px] font-semibold text-[#132249] dark:bg-slate-800 dark:text-slate-200">
              {data.verificationRef}
            </span>
          </div>

          {/* Credential Details */}
          <div className="space-y-6 px-6 py-8 sm:px-8">
            <div>
              {data.statusBadge && (
                <span className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-[#132249]/8 px-3 py-1 text-[13px] font-semibold text-[#132249] dark:bg-slate-800 dark:text-slate-100">
                  <Award size={14} aria-hidden="true" />
                  {data.statusBadge}
                </span>
              )}
              <h1 className="text-2xl font-bold leading-tight tracking-tight text-[#132249] dark:text-slate-50 sm:text-3xl">
                {data.title}
              </h1>
              {data.recipientName && (
                <p className="mt-3 flex items-center gap-2 text-[15px] text-slate-700 dark:text-slate-300">
                  <UserCheck size={16} className="text-[#ff5b33]" aria-hidden="true" />
                  <span>
                    {data.recipientVerb || 'Awarded to'}{' '}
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
                <dd className="mt-1 text-[15px] font-medium text-slate-900 dark:text-slate-100">
                  {data.issuingOrganization || instName || '—'}
                </dd>
              </div>
              <div>
                <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <Calendar size={12} aria-hidden="true" />
                  Award / Issue Date
                </dt>
                <dd className="mt-1 text-[15px] font-medium text-slate-900 dark:text-slate-100">
                  {formatReadableDate(data.awardedAt)}
                </dd>
              </div>
              <div>
                <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <ShieldCheck size={12} aria-hidden="true" />
                  Verified On
                </dt>
                <dd className="mt-1 text-[15px] font-medium text-slate-900 dark:text-slate-100">
                  {formatReadableDate(data.verifiedAt)}
                </dd>
              </div>
              {instName && (
                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Verifying Institution
                  </dt>
                  <dd className="mt-1 text-[15px] font-medium text-slate-900 dark:text-slate-100">
                    {instName}
                  </dd>
                </div>
              )}
              {data.referenceNumber && (
                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {data.recordType === 'FACULTY_PATENT'
                      ? 'Patent Number'
                      : data.recordType === 'FACULTY_RESEARCH_PAPER'
                        ? 'DOI'
                        : 'Reference Number'}
                  </dt>
                  <dd className="mt-1 break-all text-[14px] font-medium text-slate-900 dark:text-slate-100">
                    {data.externalUrl ? (
                      <a
                        href={data.externalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#132249] underline hover:opacity-80 dark:text-slate-200"
                      >
                        {data.referenceNumber}
                      </a>
                    ) : (
                      data.referenceNumber
                    )}
                  </dd>
                </div>
              )}
            </dl>

            {data.description && (
              <div>
                <h2 className="text-[12px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Approved Summary
                </h2>
                <p className="mt-2 whitespace-pre-line text-[15px] leading-relaxed text-slate-700 dark:text-slate-300">
                  {data.description}
                </p>
              </div>
            )}

            {/* Concise Authenticity Notice + Local QR Code */}
            <div className="flex flex-col gap-5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-950/60">
              <div className="max-w-md text-[13px] leading-relaxed text-slate-600 dark:text-slate-400">
                <p className="font-semibold text-slate-800 dark:text-slate-200">
                  About this verification
                </p>
                <p className="mt-1">{data.authorityExplanation}</p>
                <p className="mt-2 text-slate-500">
                  Private contact details, enrollment numbers, and evidence files are excluded.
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
          <span>Public Institutional Credential Registry</span>
        </footer>
      </div>
    </div>
  )
}
