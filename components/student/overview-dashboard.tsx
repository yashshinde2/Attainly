'use client'

import Link from 'next/link'
import {
  AlertCircle,
  ArrowRight,
  Award,
  Bell,
  Briefcase,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Circle,
  FileBadge,
  FileText,
  FolderOpen,
  Layers,
} from 'lucide-react'
import type { StudentOverviewData } from '@/lib/server/services/student-overview'
import type { ExpiringCredentialItem } from '@/lib/server/services/document-intelligence'
import { AcademicProgress } from './academic-progress'
import { VerificationBadge } from './shared-ui'
import styles from './Student.module.css'

export function StudentOverviewDashboard({
  studentName,
  email,
  data,
  expiringCredentials,
}: {
  studentName: string
  email: string
  data: StudentOverviewData
  expiringCredentials?: {
    expired: ExpiringCredentialItem[]
    expiringSoon: ExpiringCredentialItem[]
  }
}) {
  const { profileSummary, completeness, counts, semesters, recentActivity, notifications } = data
  const mandatory = completeness.mandatory
  const nextRequirement = mandatory?.items.find((item) => !item.complete && item.href)
  const optional = completeness.optional
  const actionNotifications = notifications.filter((n) => n.severity === 'action_required')
  const infoNotifications = notifications.filter((n) => n.severity !== 'action_required')
  const attentionCount = actionNotifications.length + (nextRequirement ? 1 : 0)

  const getActionLabel = (n: { title: string; href: string }) => {
    const t = n.title.toLowerCase()
    if (t.includes('change') || t.includes('reject') || t.includes('correct') || t.includes('revise')) return 'Correct record'
    if (t.includes('request')) return 'Complete request'
    if (t.includes('evidence') || t.includes('expir') || t.includes('certificate')) return 'Add evidence'
    return 'View details'
  }
  const firstName = studentName.trim().split(/\s+/)[0] || studentName

  const subtitleParts = [
    profileSummary.departmentName,
    profileSummary.enrollmentNumber,
    profileSummary.batchLabel ? `Batch ${profileSummary.batchLabel}` : null,
    profileSummary.currentSemester ? `Semester ${profileSummary.currentSemester}` : null,
  ].filter(Boolean)

  return (
    <div className="space-y-6">
      {/* Greeting & Primary Actions */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[clamp(30px,3vw,40px)] font-bold leading-[1.15] tracking-[-0.03em] text-[var(--ink)] break-words">
            Hi, {firstName}
            <span className="text-[#ff5b33]">.</span>
          </h1>
          <p className="mt-1.5 text-[15px] text-[var(--subtle)]">
            {subtitleParts.length > 0 ? subtitleParts.join(' · ') : email}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            href="/student/profile"
            prefetch={false}
            className="inline-flex min-h-[46px] items-center rounded-xl border border-[var(--stroke)] bg-[var(--surface)] px-4 text-[15px] font-semibold text-[var(--ink)] transition hover:border-[var(--focus)] hover:text-[var(--focus)]"
          >
            Edit Profile
          </Link>
          <Link
            href="/student/resume"
            prefetch={false}
            className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[var(--ink)] px-4 text-[15px] font-semibold text-[var(--surface)] transition hover:bg-[#394edb] hover:text-white"
          >
            <FileText size={16} aria-hidden="true" /> Resume Builder
          </Link>
        </div>
      </div>

      {/* Credential Expiry Reminder (preserved) */}
      {expiringCredentials &&
        (expiringCredentials.expired.length > 0 || expiringCredentials.expiringSoon.length > 0) && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-5 py-3.5 text-sm text-amber-950 dark:text-amber-200"
          >
            <div className="flex items-center gap-2.5">
              <AlertCircle size={18} className="shrink-0" aria-hidden="true" />
              <span>
                <strong>Credential Expiry Reminder:</strong>{' '}
                {expiringCredentials.expired.length > 0 ? `${expiringCredentials.expired.length} expired` : ''}
                {expiringCredentials.expired.length > 0 && expiringCredentials.expiringSoon.length > 0 ? ' and ' : ''}
                {expiringCredentials.expiringSoon.length > 0
                  ? `${expiringCredentials.expiringSoon.length} expiring within 60 days`
                  : ''}
                .
              </span>
            </div>
            <Link href="/student/certifications" prefetch={false} className="font-semibold underline">
              Review Certifications
            </Link>
          </div>
        )}

      {/* Main 1.68fr / 1fr Grid */}
      <div className={styles.grid}>
        {/* Left Column: Needs Attention + Recent Work */}
        <div className="space-y-6 min-w-0">
          <section className={styles.panel} aria-label="Needs attention">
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
                href="/student/notifications"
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
                      <p className="text-sm text-[var(--subtle)]">Required for institutional profile completeness</p>
                    </div>
                  </div>
                  <Link
                    href={nextRequirement.href}
                    prefetch={false}
                    className="inline-flex min-h-[44px] items-center rounded-xl border border-[var(--stroke)] bg-[var(--surface)] px-4 text-[15px] font-semibold text-[var(--ink)] hover:border-[var(--focus)] hover:text-[var(--focus)]"
                  >
                    Complete request
                  </Link>
                </div>
              )}

              {actionNotifications.map((n) => (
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
                    {getActionLabel(n)}
                  </Link>
                </div>
              ))}

              {attentionCount === 0 && (
                <div className="flex items-center gap-2.5 py-5 text-[15px] text-[var(--subtle)]">
                  <CheckCircle2 size={18} className="text-[#118565]" aria-hidden="true" />
                  <span>You are all caught up. No actions required.</span>
                </div>
              )}
            </div>

            {/* Expandable Profile Completeness Checklists (all items & links preserved) */}
            {(mandatory || optional) && (
              <details className="mt-2 border-t border-[var(--stroke)] pt-3">
                <summary className="flex min-h-[44px] cursor-pointer items-center justify-between text-[15px] font-semibold text-[var(--ink)]">
                  <span>
                    Profile completeness ({mandatory ? `${mandatory.percentage}% mandatory` : ''}
                    {mandatory && optional ? ' · ' : ''}
                    {optional ? `${optional.percentage}% portfolio` : ''})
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
                      <p className="mb-2 text-sm font-semibold text-[var(--ink)]">Portfolio ({optional.percentage}%)</p>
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

          {/* Recent Work */}
          <section className={styles.panel} aria-label="Recent work">
            <div className={`${styles.heading} pb-3`}>
              <h2>Recent work</h2>
              <Link
                href="/student/achievements"
                prefetch={false}
                className="inline-flex min-h-[44px] items-center gap-1 text-[15px] font-semibold text-[var(--focus)] hover:underline"
              >
                View all <ArrowRight size={15} aria-hidden="true" />
              </Link>
            </div>
            {recentActivity.length === 0 ? (
              <p className="border-t border-[var(--stroke)] py-6 text-[15px] text-[var(--subtle)]">
                No recent submissions yet. Use Add record to log your first achievement or project.
              </p>
            ) : (
              <div className="divide-y divide-[var(--stroke)] border-t border-[var(--stroke)]">
                {recentActivity.map((act) => (
                  <Link
                    key={act.id}
                    href={act.href}
                    prefetch={false}
                    className="flex min-w-0 items-center justify-between gap-3 py-4 transition hover:text-[var(--focus)]"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3.5">
                      <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#e9edff] text-[#4252d0] dark:bg-[#222a4d] dark:text-[#a8baff]">
                        <Layers size={19} aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-base font-semibold text-[var(--ink)]">{act.title}</p>
                        <p className="text-sm text-[var(--subtle)]">{act.type}</p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <VerificationBadge status={act.status} />
                      <ChevronRight size={16} className="text-[var(--subtle)]" aria-hidden="true" />
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>

          {infoNotifications.length > 0 && (
            <section className={styles.panel} aria-label="Recent updates">
              <div className={`${styles.heading} pb-3`}>
                <h2>Recent updates</h2>
                <Link
                  href="/student/notifications"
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

        {/* Right Column: Academic Progress + Portfolio & Campus */}
        <div className="space-y-6 min-w-0">
          <AcademicProgress
            semesters={semesters}
            scaleMax={data.gradingScaleMax}
            link={
              <Link href="/student/academics" prefetch={false}>
                Full details
              </Link>
            }
          />

          <section className={styles.panel} aria-label="Portfolio and campus">
            <div className={`${styles.heading} pb-3`}>
              <h2>Portfolio &amp; campus</h2>
            </div>
            <div className="divide-y divide-[var(--stroke)] border-t border-[var(--stroke)]">
              <Link
                href="/student/achievements"
                prefetch={false}
                className="flex min-h-[54px] items-center justify-between gap-3 py-3 hover:text-[var(--focus)]"
              >
                <span className="flex items-center gap-3 text-[15px] font-semibold">
                  <Award size={18} className="text-[#c34917]" aria-hidden="true" />
                  Achievements
                </span>
                <span className="text-sm font-semibold text-[var(--subtle)]">
                  {counts.verifiedAchievements} / {counts.achievements} verified
                </span>
              </Link>

              <Link
                href="/student/certifications"
                prefetch={false}
                className="flex min-h-[54px] items-center justify-between gap-3 py-3 hover:text-[var(--focus)]"
              >
                <span className="flex items-center gap-3 text-[15px] font-semibold">
                  <FileBadge size={18} className="text-[var(--focus)]" aria-hidden="true" />
                  Certifications
                </span>
                <span className="text-sm font-semibold text-[var(--subtle)]">{counts.certifications}</span>
              </Link>

              <Link
                href="/student/projects"
                prefetch={false}
                className="flex min-h-[54px] items-center justify-between gap-3 py-3 hover:text-[var(--focus)]"
              >
                <span className="flex items-center gap-3 text-[15px] font-semibold">
                  <Layers size={18} className="text-[var(--focus)]" aria-hidden="true" />
                  Projects &amp; Internships
                </span>
                <span className="text-sm font-semibold text-[var(--subtle)]">
                  {counts.projects + counts.internships}
                </span>
              </Link>

              <Link
                href="/student/career"
                prefetch={false}
                className="flex min-h-[54px] items-center justify-between gap-3 py-3 hover:text-[var(--focus)]"
              >
                <span className="flex items-center gap-3 text-[15px] font-semibold">
                  <Briefcase size={18} className="text-[var(--focus)]" aria-hidden="true" />
                  Placement offers
                </span>
                <span className="text-sm font-semibold text-[var(--subtle)]">{counts.placementOffers}</span>
              </Link>

              <Link
                href="/student/events"
                prefetch={false}
                className="flex min-h-[54px] items-center justify-between gap-3 py-3 hover:text-[var(--focus)]"
              >
                <span className="flex items-center gap-3 text-[15px] font-semibold">
                  <CalendarDays size={18} className="text-[var(--focus)]" aria-hidden="true" />
                  Events
                </span>
                <span className="text-sm font-semibold text-[var(--subtle)]">{counts.events}</span>
              </Link>

              <Link
                href="/student/documents"
                prefetch={false}
                className="flex min-h-[54px] items-center justify-between gap-3 py-3 hover:text-[var(--focus)]"
              >
                <span className="flex items-center gap-3 text-[15px] font-semibold">
                  <FolderOpen size={18} className="text-[var(--focus)]" aria-hidden="true" />
                  My Documents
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
