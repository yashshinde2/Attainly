import Link from 'next/link'
import { ArrowLeft, Download, ShieldAlert } from 'lucide-react'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { prisma } from '@/lib/server/db'
import {
  getDelegatedDepartmentReport,
  isDelegatedAccessEnabled,
} from '@/lib/server/services/delegated-access'

export default async function DelegatedDepartmentReportPage({
  params,
}: {
  params: Promise<{ grantId: string }>
}) {
  const principal = await getCurrentPrincipal()
  const { grantId } = await params

  if (!isDelegatedAccessEnabled()) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-12 text-center">
        <div className="rounded-2xl border border-border bg-card p-6">
          <h1 className="text-lg font-semibold text-foreground">Feature unavailable</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Delegated reporting is currently disabled in this environment.
          </p>
          <Link href="/responsibilities" className="mt-4 inline-flex rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground">
            Back to My Responsibilities
          </Link>
        </div>
      </main>
    )
  }

  let report: Awaited<ReturnType<typeof getDelegatedDepartmentReport>>
  try {
    report = await getDelegatedDepartmentReport(principal, grantId)
  } catch {
    return (
      <main className="mx-auto max-w-2xl px-4 py-12 text-center">
        <div className="rounded-2xl border border-border bg-card p-6">
          <h1 className="text-lg font-semibold text-foreground">Access unavailable</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            This delegated department report may be scheduled, expired, revoked, or outside your account.
          </p>
          <Link href="/responsibilities" className="mt-4 inline-flex rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground">
            Back to My Responsibilities
          </Link>
        </div>
      </main>
    )
  }

  const canExport = Boolean(
    await prisma.accessGrantCapability.findFirst({
      where: {
        institutionId: principal.institutionId,
        grantId: report.grantId,
        capability: 'DEPARTMENT_REPORT_EXPORT',
      },
      select: { id: true },
    }),
  )

  return (
    <main className="mx-auto max-w-3xl space-y-5 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href="/responsibilities" className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
          <ArrowLeft size={14} /> My Responsibilities
        </Link>
        <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/60 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
          <ShieldAlert size={12} /> Aggregate-only delegated report
        </span>
      </div>

      <section className="rounded-2xl border border-border bg-card p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-foreground">{report.responsibilityName}</h1>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {report.departmentName} ({report.departmentCode}) · AY {report.academicYearLabel} · {report.reportPreset.replace(/_/g, ' ')}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Expires {new Date(report.expiresAt).toISOString().slice(0, 10)}
            </p>
          </div>
          {canExport && (
            <a
              href={`/api/delegation/reports/${encodeURIComponent(report.grantId)}/export`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-3 py-1.5 text-xs font-medium hover:bg-muted"
            >
              <Download size={13} /> Export Summary CSV
            </a>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-border/70 bg-muted/30 px-4 py-3">
            <div className="text-[11px] text-muted-foreground">Total Verified Records</div>
            <div className="mt-0.5 text-2xl font-semibold text-foreground">{report.totalRecords}</div>
          </div>
          <div className="rounded-xl border border-border/70 bg-muted/30 px-4 py-3">
            <div className="text-[11px] text-muted-foreground">{report.secondaryMetricLabel}</div>
            <div className="mt-0.5 text-2xl font-semibold text-foreground">{report.secondaryMetricValue}</div>
          </div>
        </div>

        {report.smallGroupSuppressed && (
          <p role="note" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
            Privacy notice: Cohorts with fewer than 5 distinct students are suppressed as <strong>&lt;5</strong>.
          </p>
        )}
      </section>
    </main>
  )
}
