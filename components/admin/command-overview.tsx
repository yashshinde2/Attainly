'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTransition } from 'react'
import { RefreshCw, X } from 'lucide-react'
import type { AdminCommandOverview } from '@/lib/server/services/admin-command'
import type { AdminAttentionInsights } from '@/lib/server/services/reports'
import type { AcademicYear } from '@/generated/prisma/client'
import type { DepartmentWithCourseCount } from '@/lib/server/repositories/department-repository'
import type { PlacementAnalyticsResult } from '@/lib/server/services/analytics/placements'
import type { InternshipAnalyticsResult } from '@/lib/server/services/analytics/internships'
import type { EventAnalyticsResult, HackathonAnalyticsResult } from '@/lib/server/services/analytics/events'
import type { StudentDevelopmentAnalyticsResult } from '@/lib/server/services/analytics/student-development'
import type { FacultyResearchAnalyticsResult } from '@/lib/server/services/analytics/faculty-research'
import type { VerificationAnalyticsResult } from '@/lib/server/services/analytics/verification'
import type { DataIntegrityAuditResult } from '@/lib/server/services/data-integrity'
import { DataIntegrityPanel } from '@/components/admin/data-integrity-panel'
import type { AdminSystemHealthResult } from '@/lib/server/services/system-health'
import { SystemHealthPanel } from '@/components/admin/system-health-panel'
import { PageHeader } from '@/components/shared/attainly-ui'
import {
  AnalyticsActionCenter,
  AnalyticsHorizontalBarChart,
  AnalyticsKpi,
  AnalyticsScopeDisclosure,
} from '@/components/admin/analytics-ui'
import { formatInstitutionTimestamp } from '@/lib/date-time'
import {
  buildDirectoryHref,
  buildReportStudioHref,
  buildVerificationQueueHref,
} from '@/lib/report-links'

export type AdminDashboardTab =
  | 'overview'
  | 'placements'
  | 'events'
  | 'students'
  | 'faculty'
  | 'data-quality'

const DASHBOARD_TABS: Array<{ id: AdminDashboardTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'placements', label: 'Placements' },
  { id: 'events', label: 'Events & Engagement' },
  { id: 'students', label: 'Student Development' },
  { id: 'faculty', label: 'Faculty & Research' },
  { id: 'data-quality', label: 'Data Quality' },
]

export function AdminCommandOverviewClient({
  activeTab,
  overview,
  attentionInsights,
  placementAnalytics,
  internshipAnalytics,
  eventAnalytics,
  hackathonAnalytics,
  studentDevAnalytics,
  facultyResearchAnalytics,
  verificationAnalytics,
  dataIntegrityAudit = null,
  systemHealth = null,
  expiringDelegationsCount = 0,
  showAccessManagementShortcut = false,
  departments,
  academicYears,
  selectedDepartmentId,
  selectedAcademicYear,
  selectedVerificationMode,
  filterError,
  generatedAtIso,
}: {
  activeTab: AdminDashboardTab
  overview: AdminCommandOverview | null
  attentionInsights: AdminAttentionInsights | null
  placementAnalytics: PlacementAnalyticsResult | null
  internshipAnalytics: InternshipAnalyticsResult | null
  eventAnalytics: EventAnalyticsResult | null
  hackathonAnalytics: HackathonAnalyticsResult | null
  studentDevAnalytics: StudentDevelopmentAnalyticsResult | null
  facultyResearchAnalytics: FacultyResearchAnalyticsResult | null
  verificationAnalytics: VerificationAnalyticsResult | null
  dataIntegrityAudit?: DataIntegrityAuditResult | null
  systemHealth?: AdminSystemHealthResult | null
  expiringDelegationsCount?: number
  showAccessManagementShortcut?: boolean
  departments: DepartmentWithCourseCount[]
  academicYears: AcademicYear[]
  selectedDepartmentId?: string
  selectedAcademicYear?: string
  selectedVerificationMode: 'VERIFIED_ONLY' | 'ALL_STATUSES'
  filterError?: string | null
  generatedAtIso: string
}) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()

  const navigate = (overrides: {
    tab?: AdminDashboardTab
    departmentId?: string
    academicYear?: string
    verificationMode?: 'VERIFIED_ONLY' | 'ALL_STATUSES'
  }) => {
    const params = new URLSearchParams()
    const nextTab = overrides.tab ?? activeTab
    const nextDept =
      overrides.departmentId !== undefined ? overrides.departmentId : (selectedDepartmentId ?? '')
    const nextAy =
      overrides.academicYear !== undefined ? overrides.academicYear : (selectedAcademicYear ?? '')
    const nextVer = overrides.verificationMode ?? selectedVerificationMode

    if (nextTab && nextTab !== 'overview') params.set('tab', nextTab)
    if (nextDept) params.set('departmentId', nextDept)
    if (nextAy) params.set('academicYear', nextAy)
    if (nextVer === 'ALL_STATUSES') params.set('verificationMode', nextVer)
    const qs = params.toString()
    startTransition(() => {
      router.push(qs ? `/admin?${qs}` : '/admin')
    })
  }

  const selectedDeptObj = departments.find((d) => d.id === selectedDepartmentId)
  const deptLabel = selectedDeptObj ? `${selectedDeptObj.name} (${selectedDeptObj.code})` : 'All Authorized Departments'
  const ayLabel = selectedAcademicYear ? `AY ${selectedAcademicYear}` : 'All Academic Years'

  const verifHref = buildVerificationQueueHref({
    departmentId: selectedDepartmentId,
    academicYear: selectedAcademicYear,
  })
  const overdueVerifHref = buildVerificationQueueHref({
    departmentId: selectedDepartmentId,
    academicYear: selectedAcademicYear,
    overdueOnly: true,
  })
  const studentsHref = buildDirectoryHref('students', selectedDepartmentId)
  const facultyHref = buildDirectoryHref('faculty', selectedDepartmentId)
  const reportLink = (type: Parameters<typeof buildReportStudioHref>[0]['type']) =>
    buildReportStudioHref({
      type,
      departmentId: selectedDepartmentId,
      academicYear: selectedAcademicYear,
      verificationMode: selectedVerificationMode,
    })

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Institution Governance"
        title="Admin Command Center"
        description="Authoritative institutional metrics, verification workload, compliance signals, and accreditation-ready reporting."
        badge={ayLabel}
        actions={
          <>
            <Link
              href={verifHref}
              prefetch={false}
              className="inline-flex min-h-[42px] items-center rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground transition hover:opacity-90"
            >
              Verification Center
              {verificationAnalytics ? ` (${verificationAnalytics.pendingCount})` : overview ? ` (${overview.pendingVerificationsCount})` : ''}
            </Link>
            <Link
              href="/admin/reports"
              prefetch={false}
              className="inline-flex min-h-[42px] items-center rounded-xl border border-border bg-card px-4 text-sm font-semibold text-foreground transition hover:bg-muted"
            >
              Report Studio &rarr;
            </Link>
            {showAccessManagementShortcut && (
              <Link
                href="/admin/access-management"
                prefetch={false}
                className="inline-flex min-h-[42px] items-center rounded-xl border border-border bg-card px-4 text-sm font-semibold text-foreground transition hover:bg-muted"
              >
                Access Management
              </Link>
            )}
          </>
        }
      />

      {/* Global Authorized Filter Bar */}
      <section className="space-y-3 rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[190px]">
              <label htmlFor="cmd-dept" className="block text-[11px] font-semibold text-muted-foreground">
                Department Scope
              </label>
              <select
                id="cmd-dept"
                value={selectedDepartmentId ?? ''}
                onChange={(e) => navigate({ departmentId: e.target.value })}
                className="mt-1 block h-9 w-full rounded-lg border border-input bg-background px-2.5 text-xs outline-none focus:border-ring focus:ring-2 focus:ring-ring/20"
              >
                <option value="">All Departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.code})
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-[165px]">
              <label htmlFor="cmd-ay" className="block text-[11px] font-semibold text-muted-foreground">
                Academic Year
              </label>
              <select
                id="cmd-ay"
                value={selectedAcademicYear ?? ''}
                onChange={(e) => navigate({ academicYear: e.target.value })}
                className="mt-1 block h-9 w-full rounded-lg border border-input bg-background px-2.5 text-xs outline-none focus:border-ring focus:ring-2 focus:ring-ring/20"
              >
                <option value="">All Academic Years</option>
                {academicYears.map((ay) => (
                  <option key={ay.id} value={ay.label}>
                    {ay.label} {ay.isCurrent ? '(Current)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-[155px]">
              <label htmlFor="cmd-ver" className="block text-[11px] font-semibold text-muted-foreground">
                Verification Policy
              </label>
              <select
                id="cmd-ver"
                value={selectedVerificationMode}
                onChange={(e) =>
                  navigate({
                    verificationMode:
                      e.target.value === 'ALL_STATUSES' ? 'ALL_STATUSES' : 'VERIFIED_ONLY',
                  })
                }
                className="mt-1 block h-9 w-full rounded-lg border border-input bg-background px-2.5 text-xs outline-none focus:border-ring focus:ring-2 focus:ring-ring/20"
              >
                <option value="VERIFIED_ONLY">Verified only</option>
                <option value="ALL_STATUSES">All statuses</option>
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
            <span>Updated {formatInstitutionTimestamp(generatedAtIso, { includeTime: true })}</span>
            <button
              type="button"
              onClick={() => startTransition(() => router.refresh())}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-muted"
            >
              <RefreshCw size={12} className={isPending ? 'animate-spin' : ''} /> Refresh
            </button>
          </div>
        </div>

        {(selectedDepartmentId || selectedAcademicYear || selectedVerificationMode === 'ALL_STATUSES') && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-2.5 text-[11px]">
            {selectedDepartmentId && (
              <button
                type="button"
                onClick={() => navigate({ departmentId: '' })}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 px-2.5 py-0.5 font-medium text-foreground hover:bg-muted"
              >
                Dept: {selectedDeptObj?.code ?? selectedDepartmentId} <X size={11} />
              </button>
            )}
            {selectedAcademicYear && (
              <button
                type="button"
                onClick={() => navigate({ academicYear: '' })}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 px-2.5 py-0.5 font-medium text-foreground hover:bg-muted"
              >
                AY: {selectedAcademicYear} <X size={11} />
              </button>
            )}
            {selectedVerificationMode === 'ALL_STATUSES' && (
              <button
                type="button"
                onClick={() => navigate({ verificationMode: 'VERIFIED_ONLY' })}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 px-2.5 py-0.5 font-medium text-foreground hover:bg-muted"
              >
                All statuses <X size={11} />
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate({ departmentId: '', academicYear: '', verificationMode: 'VERIFIED_ONLY' })}
              className="ml-1 text-xs font-medium text-muted-foreground underline hover:text-foreground"
            >
              Clear Filters
            </button>
          </div>
        )}
      </section>

      {filterError && (
        <div
          role="alert"
          className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-xs font-medium text-destructive"
        >
          {filterError} Please select a valid department or academic year from your authorized institution.
        </div>
      )}

      {/* Compact URL-Backed Tabs */}
      <nav aria-label="Dashboard sections" className="overflow-x-auto border-b border-border">
        <div className="flex min-w-max gap-1 pb-2" role="tablist">
          {DASHBOARD_TABS.map((t) => {
            const active = activeTab === t.id
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => navigate({ tab: t.id })}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                {t.label}
              </button>
            )
          })}
        </div>
      </nav>

      <AnalyticsScopeDisclosure
        departmentScopeLabel={deptLabel}
        academicYearLabel={ayLabel}
        verificationMode={selectedVerificationMode}
        additiveNote={
          activeTab === 'faculty'
            ? 'Canonical publication department counts are non-additive across co-authored papers.'
            : undefined
        }
      />

      {/* OVERVIEW TAB */}
      {activeTab === 'overview' && overview && (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <AnalyticsKpi
              label="Student Population"
              value={overview.studentCount}
              subtitle={`Engaged: ${overview.studentEngagementCount} · Open directory`}
              href={studentsHref}
            />
            <AnalyticsKpi
              label="Faculty Headcount"
              value={overview.facultyCount}
              subtitle={`${overview.departmentCount} departments · ${overview.courseCount} courses`}
              href={facultyHref}
            />
            <AnalyticsKpi
              label="Pending Verifications"
              value={verificationAnalytics?.pendingCount ?? overview.pendingVerificationsCount}
              subtitle={`${verificationAnalytics?.overduePending7dCount ?? overview.overdueVerificationsCount} overdue (>7d)`}
              href={verifHref}
            />
            <AnalyticsKpi
              label="Verified Records"
              value={verificationAnalytics?.verifiedCount ?? overview.verifiedRecordsCount}
              subtitle="Across all 15 supported verification types"
              href={reportLink('ACHIEVEMENTS')}
            />
            <AnalyticsKpi
              label="Research Contributions"
              value={overview.researchContributionsCount}
              subtitle="Canonical publications, grants & patents"
              href="/admin?tab=faculty"
            />
            <AnalyticsKpi
              label="Graduate Placements"
              value={overview.placementOutcomes.placedOutcomeCount}
              subtitle={`${overview.placementOutcomes.acceptedOffers} accepted offers · ${overview.placementOutcomes.higherStudiesCount} higher studies`}
              href="/admin?tab=placements"
            />
          </div>

          <AnalyticsActionCenter
            items={[
              {
                id: 'overdue-verif',
                title: 'Overdue verifications (>7d)',
                count: verificationAnalytics?.overduePending7dCount ?? attentionInsights?.pendingOver7DaysCount ?? 0,
                explanation: 'Pending submissions waiting more than 7 days for review.',
                priority: 'HIGH',
                href: overdueVerifHref,
              },
              {
                id: 'missing-evidence',
                title: 'Missing evidence attachments',
                count: verificationAnalytics?.missingEvidenceCount ?? overview.missingEvidenceCount,
                explanation: 'Certifications, papers, FDPs, or canonical pubs without attached proof.',
                priority: 'MEDIUM',
                href: reportLink('DATA_QUALITY'),
              },
              {
                id: 'incomplete-depts',
                title: 'Departments < 50% completeness',
                count: attentionInsights?.departmentsBelow50Count ?? 0,
                explanation: 'Departments with sampled profile completeness below target.',
                priority: 'MEDIUM',
                href: reportLink('COMPLETENESS_LAGGARDS'),
              },
              {
                id: 'zero-coverage',
                title: 'Zero-coverage criteria',
                count: attentionInsights?.zeroCoverageCriteriaCount ?? 0,
                explanation: 'Accreditation criteria without verified supporting records.',
                priority: 'MEDIUM',
                href: reportLink('CRITERION_COVERAGE'),
              },
              ...(expiringDelegationsCount > 0
                ? [
                    {
                      id: 'expiring-delegations',
                      title: 'Expiring delegated access (7d)',
                      count: expiringDelegationsCount,
                      explanation: 'Active time-bound grants approaching expiration.',
                      priority: 'MEDIUM' as const,
                      href: '/admin/access-management?status=EXPIRING_SOON',
                    },
                  ]
                : []),
            ]}
          />
        </div>
      )}

      {/* PLACEMENTS TAB */}
      {activeTab === 'placements' && placementAnalytics && (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <AnalyticsKpi label="Qualifying Offers" value={placementAnalytics.totalOffers.value} state={placementAnalytics.totalOffers.state} countingUnit="offers" href={reportLink('PLACEMENTS')} />
            <AnalyticsKpi label="Accepted Offers" value={placementAnalytics.acceptedOffers.value} state={placementAnalytics.acceptedOffers.state} countingUnit="offers" />
            <AnalyticsKpi label="Unique Placed Students" value={placementAnalytics.uniqueStudentsPlaced.value} state={placementAnalytics.uniqueStudentsPlaced.state} countingUnit="students" subtitle={`${placementAnalytics.multiOfferStudents.value ?? 0} with multiple offers`} />
            <AnalyticsKpi
              label="Placement Percentage"
              value={placementAnalytics.placementPercentage.value}
              state={placementAnalytics.placementPercentage.state}
              subtitle="Eligibility denominator unavailable"
              explanation={placementAnalytics.placementPercentage.explanation}
            />
            <AnalyticsKpi label="Distinct Recruiters" value={placementAnalytics.recruiterCount.value} state={placementAnalytics.recruiterCount.state} countingUnit="companies" />
            <AnalyticsKpi
              label="Median Package (LPA)"
              value={placementAnalytics.packageStatsLpa.value?.median ?? null}
              state={placementAnalytics.packageStatsLpa.state}
              countingUnit="LPA"
              subtitle={`Qualifying: ${placementAnalytics.packageStatsLpa.qualifyingCount ?? 0} · Excluded: ${placementAnalytics.packageStatsLpa.excludedCount ?? 0}`}
            />
            <AnalyticsKpi
              label="Average Package (LPA)"
              value={placementAnalytics.packageStatsLpa.value?.mean ?? null}
              state={placementAnalytics.packageStatsLpa.state}
              countingUnit="LPA"
              subtitle={`Highest: ${placementAnalytics.packageStatsLpa.value?.max ?? '—'} LPA`}
            />
            <AnalyticsKpi
              label="Higher Studies / Other"
              value={placementAnalytics.graduateOutcomes.higherStudies}
              subtitle={`Entrepreneurship: ${placementAnalytics.graduateOutcomes.entrepreneurship} · Alumni: ${placementAnalytics.graduateOutcomes.alumni}`}
            />
          </div>

          <AnalyticsHorizontalBarChart
            title="Department Placement Comparison"
            description="Offers received versus unique students holding accepted offers."
            primaryLabel="Total Offers"
            secondaryLabel="Unique Placed Students"
            data={placementAnalytics.byDepartment.map((d) => ({
              key: d.departmentCode,
              label: d.departmentCode,
              primaryValue: d.totalOffers,
              secondaryValue: d.uniqueStudentsPlaced,
              href: d.departmentId ? `/admin?tab=placements&departmentId=${encodeURIComponent(d.departmentId)}` : undefined,
            }))}
          />
        </div>
      )}

      {/* EVENTS & ENGAGEMENT TAB */}
      {activeTab === 'events' && eventAnalytics && hackathonAnalytics && (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <AnalyticsKpi label="Events Organized" value={eventAnalytics.totalEvents.value} state={eventAnalytics.totalEvents.state} subtitle={`Published: ${eventAnalytics.byStatus.published} · Completed: ${eventAnalytics.byStatus.completed}`} href="/admin/events" />
            <AnalyticsKpi label="Active Registrations" value={eventAnalytics.registrations.value} state={eventAnalytics.registrations.state} subtitle={`Cancelled: ${eventAnalytics.cancelledRegistrations}`} />
            <AnalyticsKpi label="Recorded Attendance" value={eventAnalytics.attended.value} state={eventAnalytics.attended.state} subtitle={`Confirmed: ${eventAnalytics.confirmedParticipations} · Winners: ${eventAnalytics.winners}`} />
            <AnalyticsKpi label="Attendance Conversion" value={eventAnalytics.attendanceConversionRate.value !== null ? `${eventAnalytics.attendanceConversionRate.value}%` : null} state={eventAnalytics.attendanceConversionRate.state} subtitle={`Unique students: ${eventAnalytics.uniqueStudentParticipants}`} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <AnalyticsHorizontalBarChart
              title="Organizing Department Breakdown"
              description="Events attributed to the hosting/organizing department."
              primaryLabel="Events Organized"
              data={eventAnalytics.byOrganizingDepartment.map((d) => ({
                key: d.departmentCode,
                label: d.departmentCode,
                primaryValue: d.eventCount,
              }))}
            />
            <AnalyticsHorizontalBarChart
              title="Participant Department Breakdown"
              description="Actual attendance attributed to the student's own department."
              primaryLabel="Attended Participations"
              secondaryLabel="Unique Students"
              data={eventAnalytics.byParticipantDepartment.map((d) => ({
                key: d.departmentCode,
                label: d.departmentCode,
                primaryValue: d.attendedCount,
                secondaryValue: d.uniqueStudents,
              }))}
            />
          </div>

          <section className="rounded-xl border border-border bg-card p-5">
            <h3 className="text-sm font-semibold text-foreground">Hackathon Insights (Deduplicated)</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Excludes {hackathonAnalytics.syncedDuplicatesExcluded} internally synchronized duplicate achievement(s).
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-4">
              <AnalyticsKpi label="Combined Total" value={hackathonAnalytics.combinedTotal} countingUnit="participations" />
              <AnalyticsKpi label="External Verified" value={hackathonAnalytics.externalAchievements} countingUnit="achievements" />
              <AnalyticsKpi label="Internal Confirmed" value={hackathonAnalytics.internalParticipations} countingUnit="participations" />
              <AnalyticsKpi label="Unique Students" value={hackathonAnalytics.uniqueStudents} countingUnit="students" />
            </div>
          </section>
        </div>
      )}

      {/* STUDENT DEVELOPMENT TAB */}
      {activeTab === 'students' && studentDevAnalytics && internshipAnalytics && (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <AnalyticsKpi label="Total Students" value={studentDevAnalytics.totalStudents} href={studentsHref} />
            <AnalyticsKpi label="Engaged Students" value={studentDevAnalytics.uniqueEngagedStudents} subtitle={`No qualifying engagement: ${studentDevAnalytics.studentsWithNoEngagement}`} />
            <AnalyticsKpi label="Certifications" value={studentDevAnalytics.certificationsCount} subtitle={`Unique certified: ${studentDevAnalytics.uniqueCertifiedStudents}`} />
            <AnalyticsKpi label="Internships" value={internshipAnalytics.totalInternships.value} subtitle={`Unique students: ${internshipAnalytics.uniqueStudents.value ?? 0} · Paid: ${internshipAnalytics.paidVsUnpaid.paidCount}`} />
            <AnalyticsKpi label="Achievements" value={studentDevAnalytics.achievementsCount} subtitle={`Sports/Cultural: ${studentDevAnalytics.sportsCulturalAchievementsCount}`} />
            <AnalyticsKpi label="Research Papers" value={studentDevAnalytics.researchPapersCount} />
            <AnalyticsKpi label="Patents" value={studentDevAnalytics.patentsCount} />
            <AnalyticsKpi label="Higher Studies" value={studentDevAnalytics.higherStudiesCount} />
          </div>

          <AnalyticsHorizontalBarChart
            title="Internship Participation by Department"
            description={studentDevAnalytics.dateSemanticsNote}
            primaryLabel="Total Internships"
            secondaryLabel="Unique Students"
            data={internshipAnalytics.byDepartment.map((d) => ({
              key: d.departmentCode,
              label: d.departmentCode,
              primaryValue: d.totalInternships,
              secondaryValue: d.uniqueStudents,
            }))}
          />
        </div>
      )}

      {/* FACULTY & RESEARCH TAB */}
      {activeTab === 'faculty' && facultyResearchAnalytics && (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <AnalyticsKpi label="Faculty Headcount" value={facultyResearchAnalytics.headcount} href={facultyHref} />
            <AnalyticsKpi label="Canonical Publications" value={facultyResearchAnalytics.canonicalPublications} subtitle="Deduplicated institution-wide" />
            <AnalyticsKpi label="FDP Programs" value={facultyResearchAnalytics.fdpCount} />
            <AnalyticsKpi label="Research Grants" value={facultyResearchAnalytics.researchGrantsCount} />
            <AnalyticsKpi label="Patents" value={facultyResearchAnalytics.patentsCount} />
            <AnalyticsKpi label="Consultancies" value={facultyResearchAnalytics.consultanciesCount} />
            <AnalyticsKpi label="Contributions" value={facultyResearchAnalytics.contributionsCount} />
          </div>

          <AnalyticsHorizontalBarChart
            title="Canonical Publications by Contributing Department"
            description="Non-additive across departments: co-authored cross-department papers count once per contributing department and once at institution level."
            primaryLabel="Unique Publications"
            data={facultyResearchAnalytics.canonicalPublicationsByDepartment.map((d) => ({
              key: d.departmentCode,
              label: d.departmentCode,
              primaryValue: d.uniquePublicationCount,
            }))}
          />
        </div>
      )}

      {/* DATA QUALITY TAB */}
      {activeTab === 'data-quality' && verificationAnalytics && (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <AnalyticsKpi label="Pending Review" value={verificationAnalytics.pendingCount} subtitle="Current operational queue" href={verifHref} />
            <AnalyticsKpi label="Overdue (>7 days)" value={verificationAnalytics.overduePending7dCount} href={overdueVerifHref} />
            <AnalyticsKpi label="Verified Records" value={verificationAnalytics.verifiedCount} subtitle="All 15 entity types" />
            <AnalyticsKpi label="Rejected Records" value={verificationAnalytics.rejectedCount} />
            <AnalyticsKpi label="Missing Evidence" value={verificationAnalytics.missingEvidenceCount} href={reportLink('DATA_QUALITY')} />
          </div>
          <p className="text-xs text-muted-foreground">{verificationAnalytics.scopeNote}</p>
          {systemHealth && <SystemHealthPanel health={systemHealth} />}
          {dataIntegrityAudit && (
            <DataIntegrityPanel audit={dataIntegrityAudit} departments={departments} />
          )}
        </div>
      )}
    </div>
  )
}
