'use client'

import Link from 'next/link'
import {
  AlertCircle,
  Award,
  Bell,
  BookOpen,
  Briefcase,
  CheckCircle2,
  ChevronRight,
  Circle,
  FileBadge,
  FileText,
  FlaskConical,
  FolderOpen,
  Layers,
} from 'lucide-react'
import type { FacultyOverviewData } from '@/lib/server/services/faculty-portfolio'
import styles from '@/components/shared/portal.module.css'

export function FacultyOverviewDashboard({
  facultyName,
  email,
  data,
}: {
  facultyName: string
  email: string
  data: FacultyOverviewData
}) {
  const { profileSummary, completeness, counts, notifications } = data
  const mandatory = completeness.mandatory
  const nextRequirement = mandatory?.items.find((item) => !item.complete && item.href)
  const optional = completeness.optional
  const actionNotifications = notifications.filter((n) => n.severity === 'action_required')
  const infoNotifications = notifications.filter((n) => n.severity !== 'action_required')
  const attentionCount = actionNotifications.length + (nextRequirement ? 1 : 0)

  const subtitleParts = [
    profileSummary.designation,
    profileSummary.departmentName,
    profileSummary.employeeId,
    profileSummary.employmentStatus.replace(/_/g, ' '),
  ].filter(Boolean)

  return (
    <div className="space-y-6">
      {/* Greeting & Primary Actions */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[clamp(30px,3vw,40px)] font-bold leading-[1.15] tracking-[-0.03em] text-[var(--ink)] break-words">
            {facultyName}
            <span className="text-[#ff5b33]">.</span>
          </h1>
          <p className="mt-1.5 text-[15px] text-[var(--subtle)]">
            {subtitleParts.length > 0 ? subtitleParts.join(' · ') : email}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            href="/faculty/profile"
            prefetch={false}
            className="inline-flex min-h-[46px] items-center rounded-xl border border-[var(--stroke)] bg-[var(--surface)] px-4 text-[15px] font-semibold text-[var(--ink)] transition hover:border-[var(--focus)] hover:text-[var(--focus)]"
          >
            Edit Profile
          </Link>
          <Link
            href="/faculty/cv"
            prefetch={false}
            className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[var(--ink)] px-4 text-[15px] font-semibold text-[var(--surface)] transition hover:bg-[#394edb] hover:text-white"
          >
            <FileText size={16} aria-hidden="true" /> Academic CV
          </Link>
        </div>
      </div>

      {/* Main 1.68fr / 1fr Grid */}
      <div className={styles.grid}>
        {/* Left Column: Pending Actions + Teaching & Research Highlights */}
        <div className="space-y-6 min-w-0">
          <section className={styles.panel} aria-label="Pending actions">
            <div className={`${styles.heading} pb-3`}>
              <div className="flex items-center gap-2.5">
                <h2>Needs attention</h2>
                {attentionCount > 0 && (
                  <span className="rounded-lg bg-[var(--canvas)] px-2.5 py-0.5 text-sm font-semibold text-[var(--ink)]">
                    {attentionCount}
                  </span>
                )}
              </div>
              <Link
                href="/faculty/notifications"
                prefetch={false}
                className="inline-flex min-h-[44px] items-center text-[15px] font-semibold text-[var(--focus)] hover:underline"
              >
                All notifications
              </Link>
            </div>

            <div className="divide-y divide-[var(--stroke)] border-t border-[var(--stroke)]">
              {nextRequirement?.href && (
                <div className="flex flex-wrap items-center justify-between gap-3 py-4">
                  <div className="flex min-w-0 flex-1 items-center gap-3.5">
                    <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#fff0e5] text-[#c34917] dark:bg-[#382315] dark:text-[#ff9c73]">
                      <Award size={20} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-base font-semibold text-[var(--ink)]">{nextRequirement.label}</p>
                      <p className="text-sm text-[var(--subtle)]">Required for institutional profile &amp; Academic CV completeness</p>
                    </div>
                  </div>
                  <Link
                    href={nextRequirement.href}
                    prefetch={false}
                    className="inline-flex min-h-[44px] items-center rounded-xl border border-[var(--stroke)] bg-[var(--surface)] px-4 text-[15px] font-semibold text-[var(--ink)] hover:border-[var(--focus)] hover:text-[var(--focus)]"
                  >
                    Complete section
                  </Link>
                </div>
              )}
              {actionNotifications.length === 0 && !nextRequirement ? (
                <div className="flex items-center gap-2.5 py-5 text-[15px] text-[var(--subtle)]">
                  <CheckCircle2 size={18} className="text-[#118565]" aria-hidden="true" />
                  <span>You are all caught up. No actions required.</span>
                </div>
              ) : (
                actionNotifications.map((n) => (
                  <div key={n.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
                    <div className="flex min-w-0 flex-1 items-center gap-3.5">
                      <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#fff0e5] text-[#c34917] dark:bg-[#382315] dark:text-[#ff9c73]">
                        <AlertCircle size={20} aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-base font-semibold text-[var(--ink)]">{n.title}</p>
                        <p className="text-sm text-[var(--subtle)]">{n.message}</p>
                      </div>
                    </div>
                    <Link
                      href={n.href}
                      prefetch={false}
                      className="inline-flex min-h-[44px] items-center rounded-xl border border-[var(--stroke)] bg-[var(--surface)] px-4 text-[15px] font-semibold text-[var(--ink)] hover:border-[var(--focus)] hover:text-[var(--focus)]"
                    >
                      View details
                    </Link>
                  </div>
                ))
              )}
            </div>

            {(mandatory || optional) && (
              <details className="mt-2 border-t border-[var(--stroke)] pt-3">
                <summary className="flex min-h-[44px] cursor-pointer items-center justify-between text-[15px] font-semibold text-[var(--ink)]">
                  <span>
                    Profile completeness ({mandatory ? `${mandatory.percentage}% mandatory` : ''}
                    {mandatory && optional ? ' · ' : ''}
                    {optional ? `${optional.percentage}% research & outreach` : ''})
                  </span>
                </summary>
                <div className="mt-3 grid gap-5 sm:grid-cols-2">
                  {mandatory && (
                    <div>
                      <p className="mb-2 text-sm font-semibold text-[var(--ink)]">Mandatory ({mandatory.percentage}%)</p>
                      <ul className="space-y-2">
                        {mandatory.items.map((item) => (
                          <li key={item.label} className="flex items-center justify-between gap-2 text-sm">
                            <span className="inline-flex items-center gap-2">
                              {item.complete ? (
                                <CheckCircle2 size={15} className="shrink-0 text-[var(--status-verified)]" />
                              ) : (
                                <Circle size={15} className="shrink-0 text-[var(--subtle)]" />
                              )}
                              <span className={item.complete ? 'text-[var(--ink)]' : 'text-[var(--subtle)]'}>
                                {item.label}
                              </span>
                            </span>
                            {item.href && !item.complete && (
                              <Link href={item.href} prefetch={false} className="font-semibold text-[var(--focus)] hover:underline">
                                Complete
                              </Link>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {optional && (
                    <div>
                      <p className="mb-2 text-sm font-semibold text-[var(--ink)]">Research &amp; Outreach ({optional.percentage}%)</p>
                      <ul className="space-y-2">
                        {optional.items.map((item) => (
                          <li key={item.label} className="flex items-center justify-between gap-2 text-sm">
                            <span className="inline-flex items-center gap-2">
                              {item.complete ? (
                                <CheckCircle2 size={15} className="shrink-0 text-[var(--status-verified)]" />
                              ) : (
                                <Circle size={15} className="shrink-0 text-[var(--subtle)]" />
                              )}
                              <span className={item.complete ? 'text-[var(--ink)]' : 'text-[var(--subtle)]'}>
                                {item.label}
                              </span>
                            </span>
                            {item.href && (
                              <Link href={item.href} prefetch={false} className="font-semibold text-[var(--focus)] hover:underline">
                                {item.complete ? 'View' : 'Add'}
                              </Link>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </details>
            )}
          </section>

          {/* Teaching & Research Shortcuts */}
          <section className={styles.panel} aria-label="Teaching and research summary">
            <div className={`${styles.heading} pb-3`}>
              <h2>Teaching &amp; research</h2>
            </div>
            <div className="divide-y divide-[var(--stroke)] border-t border-[var(--stroke)]">
              <Link
                href="/faculty/experience"
                prefetch={false}
                className="flex items-center justify-between gap-3 py-4 hover:text-[var(--focus)]"
              >
                <div className="flex items-center gap-3.5">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#e9edff] text-[#4252d0] dark:bg-[#222a4d] dark:text-[#a8baff]">
                    <BookOpen size={19} aria-hidden="true" />
                  </span>
                  <div>
                    <p className="text-base font-semibold text-[var(--ink)]">Teaching Workload &amp; Experience</p>
                    <p className="text-sm text-[var(--subtle)]">
                      {counts.teachingLoads} teaching {counts.teachingLoads === 1 ? 'assignment' : 'assignments'} · {counts.experiences} experience {counts.experiences === 1 ? 'record' : 'records'}
                    </p>
                  </div>
                </div>
                <ChevronRight size={17} className="text-[var(--subtle)]" aria-hidden="true" />
              </Link>

              <Link
                href="/faculty/research"
                prefetch={false}
                className="flex items-center justify-between gap-3 py-4 hover:text-[var(--focus)]"
              >
                <div className="flex items-center gap-3.5">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#fff0e5] text-[#c34917] dark:bg-[#382315] dark:text-[#ff9c73]">
                    <FlaskConical size={19} aria-hidden="true" />
                  </span>
                  <div>
                    <p className="text-base font-semibold text-[var(--ink)]">Research &amp; Innovation</p>
                    <p className="text-sm text-[var(--subtle)]">
                      {counts.publications} {counts.publications === 1 ? 'publication' : 'publications'} · {counts.patents} {counts.patents === 1 ? 'patent' : 'patents'}
                    </p>
                  </div>
                </div>
                <ChevronRight size={17} className="text-[var(--subtle)]" aria-hidden="true" />
              </Link>

              <Link
                href="/faculty/research"
                prefetch={false}
                className="flex items-center justify-between gap-3 py-4 hover:text-[var(--focus)]"
              >
                <div className="flex items-center gap-3.5">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#e9edff] text-[#4252d0] dark:bg-[#222a4d] dark:text-[#a8baff]">
                    <Briefcase size={19} aria-hidden="true" />
                  </span>
                  <div>
                    <p className="text-base font-semibold text-[var(--ink)]">Research Grants</p>
                    <p className="text-sm text-[var(--subtle)]">
                      {counts.grants} {counts.grants === 1 ? 'grant' : 'grants'}
                    </p>
                  </div>
                </div>
                <ChevronRight size={17} className="text-[var(--subtle)]" aria-hidden="true" />
              </Link>

              <Link
                href="/faculty/consultancy"
                prefetch={false}
                className="flex items-center justify-between gap-3 py-4 hover:text-[var(--focus)]"
              >
                <div className="flex items-center gap-3.5">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#e9edff] text-[#4252d0] dark:bg-[#222a4d] dark:text-[#a8baff]">
                    <Briefcase size={19} aria-hidden="true" />
                  </span>
                  <div>
                    <p className="text-base font-semibold text-[var(--ink)]">Consultancy Projects</p>
                    <p className="text-sm text-[var(--subtle)]">
                      {counts.consultancies} consultancy {counts.consultancies === 1 ? 'project' : 'projects'}
                    </p>
                  </div>
                </div>
                <ChevronRight size={17} className="text-[var(--subtle)]" aria-hidden="true" />
              </Link>
            </div>
          </section>

          {infoNotifications.length > 0 && (
            <section className={styles.panel} aria-label="Recent updates">
              <div className={`${styles.heading} pb-3`}>
                <h2>Recent updates</h2>
                <Link
                  href="/faculty/notifications"
                  prefetch={false}
                  className="inline-flex min-h-[44px] items-center text-[15px] font-semibold text-[var(--focus)] hover:underline"
                >
                  View all
                </Link>
              </div>
              <div className="divide-y divide-[var(--stroke)] border-t border-[var(--stroke)]">
                {infoNotifications.slice(0, 3).map((n) => (
                  <Link
                    key={n.id}
                    href={n.href}
                    prefetch={false}
                    className="flex items-center justify-between gap-3 py-3.5 hover:text-[var(--focus)]"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <Bell size={17} className="shrink-0 text-[var(--focus)]" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="truncate text-[15px] font-semibold text-[var(--ink)]">{n.title}</p>
                        <p className="truncate text-sm text-[var(--subtle)]">{n.message}</p>
                      </div>
                    </div>
                    <ChevronRight size={16} className="shrink-0 text-[var(--subtle)]" aria-hidden="true" />
                  </Link>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Right Column: Faculty Summary Card + Portfolio Links */}
        <div className="space-y-6 min-w-0">
          <section
            aria-label="Academic portfolio summary"
            className="rounded-[20px] p-6 text-white"
            style={{ background: 'radial-gradient(ellipse at top right, #424b9b, transparent 65%), #202750' }}
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">Portfolio snapshot</h2>
            </div>
            <p className="mt-3 text-4xl font-bold tracking-tight tabular-nums">
              {counts.publications + counts.patents + counts.grants}
            </p>
            <p className="mt-1 text-sm text-[#dce4ff]">Research publications, patents &amp; grants</p>
            <div className="mt-5 grid grid-cols-2 gap-3 border-t border-white/25 pt-4 text-sm text-[#dce4ff]">
              <div>
                <div className="font-semibold text-white tabular-nums">{counts.teachingLoads}</div>
                <div>Teaching loads</div>
              </div>
              <div>
                <div className="font-semibold text-white tabular-nums">{counts.fdps + counts.certifications}</div>
                <div>FDPs &amp; Certs</div>
              </div>
            </div>
          </section>

          <section className={styles.panel} aria-label="Portfolio sections">
            <div className={`${styles.heading} pb-3`}>
              <h2>Portfolio &amp; campus</h2>
            </div>
            <div className="divide-y divide-[var(--stroke)] border-t border-[var(--stroke)]">
              <Link href="/faculty/qualifications" prefetch={false} className="flex min-h-[54px] items-center justify-between py-3 hover:text-[var(--focus)]">
                <span className="flex items-center gap-3 text-[15px] font-semibold">
                  <Award size={18} className="text-[#c34917]" aria-hidden="true" /> Qualifications
                </span>
                <ChevronRight size={16} className="text-[var(--subtle)]" />
              </Link>
              <Link href="/faculty/development" prefetch={false} className="flex min-h-[54px] items-center justify-between py-3 hover:text-[var(--focus)]">
                <span className="flex items-center gap-3 text-[15px] font-semibold">
                  <FileBadge size={18} className="text-[var(--focus)]" aria-hidden="true" /> FDPs &amp; Certifications
                </span>
                <span className="text-sm font-semibold text-[var(--subtle)]">{counts.fdps + counts.certifications}</span>
              </Link>
              <Link href="/faculty/contributions" prefetch={false} className="flex min-h-[54px] items-center justify-between py-3 hover:text-[var(--focus)]">
                <span className="flex items-center gap-3 text-[15px] font-semibold">
                  <Layers size={18} className="text-[var(--focus)]" aria-hidden="true" /> Contributions
                </span>
                <ChevronRight size={16} className="text-[var(--subtle)]" />
              </Link>
              <Link href="/faculty/documents" prefetch={false} className="flex min-h-[54px] items-center justify-between py-3 hover:text-[var(--focus)]">
                <span className="flex items-center gap-3 text-[15px] font-semibold">
                  <FolderOpen size={18} className="text-[var(--focus)]" aria-hidden="true" /> My Documents
                </span>
                <span className="text-sm font-semibold text-[var(--subtle)]">{counts.documents}</span>
              </Link>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
