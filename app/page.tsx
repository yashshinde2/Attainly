import Link from 'next/link'
import { ArrowRight, CheckCircle2, FileCheck2, ShieldCheck, Sparkles } from 'lucide-react'
import { InstallPrompt } from '@/components/install-prompt'
import { ThemeToggle } from '@/components/theme-toggle'
import { AttainlyLogo } from '@/components/shared/attainly-logo'

const capabilities = [
  {
    role: 'Students',
    title: 'Verified academic & co-curricular record',
    summary:
      'Maintain semester academics, certifications, projects, internships, and event participation with exportable resumes.',
  },
  {
    role: 'Faculty',
    title: 'Teaching, research & mentorship portfolio',
    summary:
      'Track division-wise teaching loads, publications, patents, funded grants, FDPs, and generate an institutional CV.',
  },
  {
    role: 'Institution & Coordinators',
    title: 'Department-scoped review & accreditation reporting',
    summary:
      'Verify submitted evidence with full audit history and export consistent NAAC, NBA, NIRF, and AQAR packages.',
  },
]

const workflowSteps = [
  {
    step: '01',
    title: 'Capture',
    detail: 'Students and faculty record academic milestones with supporting evidence.',
  },
  {
    step: '02',
    title: 'Verify',
    detail: 'Coordinators and admins review department-scoped records with versioned feedback.',
  },
  {
    step: '03',
    title: 'Report',
    detail: 'Generate audit-ready resumes, CVs, CSV/XLSX workbooks, and inspection ZIP packages.',
  },
]

export default function Home() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-20 border-b border-border bg-card/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-[1220px] items-center justify-between gap-3 px-4 py-3.5 sm:px-8">
          <Link href="/" className="inline-flex items-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <AttainlyLogo size="md" showWordmark />
          </Link>
          <div className="flex items-center gap-2.5">
            <div className="hidden sm:block">
              <InstallPrompt />
            </div>
            <ThemeToggle />
            <Link
              href="/login"
              className="hidden min-h-[44px] items-center gap-2 rounded-[11px] bg-primary px-5 py-2.5 text-[15px] font-semibold text-primary-foreground transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:inline-flex"
            >
              Sign in
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </header>

      <section className="mx-auto max-w-[1220px] px-4 pt-8 pb-10 sm:px-8 sm:pt-14 sm:pb-16">
        <div className="grid items-center gap-8 lg:grid-cols-[1.15fr_0.85fr] lg:gap-10">
          <div className="min-w-0">
            <p className="inline-flex max-w-full items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-[13px] font-semibold leading-snug text-muted-foreground">
              <span className="size-2 shrink-0 rounded-full bg-[#ff5b33]" aria-hidden="true" />
              <span>Institutional Academic Portfolio &amp; Accreditation</span>
            </p>
            <h1 className="mt-5 max-w-2xl text-[clamp(1.875rem,4.2vw,3.35rem)] font-bold leading-[1.12] tracking-tight text-foreground">
              Every academic achievement. One connected institution.
            </h1>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-muted-foreground sm:mt-5 sm:text-[17px]">
              Attainly brings student progress, faculty research, department verification, and official reporting into a single structured workspace.
            </p>
            <div className="mt-6 flex flex-col gap-3 sm:mt-7 sm:flex-row sm:flex-wrap sm:items-center sm:gap-4">
              <Link
                href="/login"
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[11px] bg-primary px-6 py-3 text-base font-semibold text-primary-foreground transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-auto"
              >
                Sign in to your portal
                <ArrowRight size={18} aria-hidden="true" />
              </Link>
              <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-start sm:gap-4">
                <a
                  href="#workflow"
                  className="inline-flex min-h-[44px] items-center text-base font-semibold text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  How it works
                </a>
                <div className="sm:hidden">
                  <InstallPrompt />
                </div>
              </div>
            </div>
          </div>

          {/* Labelled synthetic product preview */}
          <div className="min-w-0 rounded-[22px] border border-border bg-card p-4 shadow-sm sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3.5">
              <AttainlyLogo size="sm" showWordmark />
              <span className="rounded-full bg-[#ff5b33]/12 px-2.5 py-1 text-xs font-semibold text-[#a93b14] dark:text-[#ff9c73]">
                Synthetic Example
              </span>
            </div>

            <div className="mt-4 rounded-[16px] bg-[#202750] p-4 text-white sm:p-5">
              <p className="text-xs font-medium uppercase tracking-wider text-white/80">
                Verification &amp; Portfolio Workspace
              </p>
              <p className="mt-1.5 text-lg font-bold tracking-tight sm:text-xl">
                Structured Evidence Workflow
              </p>
              <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3 sm:gap-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 rounded-xl bg-white/10 px-3.5 py-2.5 sm:block sm:p-3">
                  <p className="text-xs text-white/80">Student</p>
                  <p className="text-sm font-semibold sm:mt-0.5">Academics &amp; CV</p>
                </div>
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 rounded-xl bg-white/10 px-3.5 py-2.5 sm:block sm:p-3">
                  <p className="text-xs text-white/80">Faculty</p>
                  <p className="text-sm font-semibold sm:mt-0.5">Teaching &amp; Research</p>
                </div>
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 rounded-xl bg-white/10 px-3.5 py-2.5 sm:block sm:p-3">
                  <p className="text-xs text-white/80">Reports</p>
                  <p className="text-sm font-semibold sm:mt-0.5">Accreditation</p>
                </div>
              </div>
            </div>

            <div className="mt-4 space-y-2.5">
              <div className="flex items-center justify-between rounded-xl border border-border px-3.5 py-2.5 text-sm">
                <span className="inline-flex items-center gap-2 font-medium text-foreground">
                  <CheckCircle2 size={16} className="text-[#0e6b63] dark:text-[#4ade80]" aria-hidden="true" />
                  Department-scoped verification queue
                </span>
                <span className="text-xs font-semibold text-[#0e6b63] dark:text-[#4ade80]">Role-scoped</span>
              </div>
              <div className="flex items-center justify-between rounded-xl border border-border px-3.5 py-2.5 text-sm">
                <span className="inline-flex items-center gap-2 font-medium text-foreground">
                  <FileCheck2 size={16} className="text-[#394edb] dark:text-[#a8baff]" aria-hidden="true" />
                  PDF Resume, Faculty CV &amp; XLSX exports
                </span>
                <span className="text-xs font-semibold text-[#394edb] dark:text-[#a8baff]">Structured</span>
              </div>
              <div className="flex items-center justify-between rounded-xl border border-border px-3.5 py-2.5 text-sm">
                <span className="inline-flex items-center gap-2 font-medium text-foreground">
                  <ShieldCheck size={16} className="text-[#a93b14] dark:text-[#ff9c73]" aria-hidden="true" />
                  Role-based institutional access
                </span>
                <span className="text-xs font-semibold text-muted-foreground">Scoped</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[1220px] px-4 pb-10 sm:px-8 sm:pb-12">
        <div className="grid gap-4 md:grid-cols-3">
          {capabilities.map((item) => (
            <div
              key={item.role}
              className="rounded-[20px] border border-border bg-card p-6"
            >
              <p className="text-xs font-semibold uppercase tracking-wider text-[#a93b14] dark:text-[#ff9c73]">
                {item.role}
              </p>
              <h2 className="mt-2 text-lg font-semibold text-foreground">{item.title}</h2>
              <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">
                {item.summary}
              </p>
            </div>
          ))}
        </div>
      </section>

      <section id="workflow" className="mx-auto max-w-[1220px] px-4 pb-12 sm:px-8 sm:pb-14">
        <div className="rounded-[22px] border border-border bg-card p-6 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-5">
            <div>
              <h2 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
                Consistent institutional workflow
              </h2>
              <p className="mt-1 text-[15px] text-muted-foreground">
                Designed for daily campus operations and accreditation readiness.
              </p>
            </div>
            <Sparkles size={20} className="text-[#a93b14] dark:text-[#ff9c73]" aria-hidden="true" />
          </div>
          <div className="mt-6 grid gap-6 md:grid-cols-3">
            {workflowSteps.map((item) => (
              <div key={item.step}>
                <p className="font-mono text-xs font-semibold text-[#394edb] dark:text-[#a8baff]">STEP {item.step}</p>
                <h3 className="mt-1.5 text-base font-semibold text-foreground">{item.title}</h3>
                <p className="mt-1.5 text-[15px] leading-relaxed text-muted-foreground">
                  {item.detail}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <footer className="border-t border-border bg-card">
        <div className="mx-auto flex max-w-[1220px] flex-wrap items-center justify-between gap-4 px-4 py-6 text-sm text-muted-foreground sm:px-8">
          <div className="flex items-center gap-3">
            <AttainlyLogo size="sm" showWordmark />
            <span>Academic Achievement &amp; Accreditation Platform</span>
          </div>
          <Link href="/login" className="font-medium text-foreground hover:underline">
            Portal sign in
          </Link>
        </div>
      </footer>
    </main>
  )
}
