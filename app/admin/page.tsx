import { PortalDashboard } from '@/components/portal-dashboard'
import { AdminCommandOverviewClient, type AdminDashboardTab } from '@/components/admin/command-overview'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { PrismaDepartmentRepository } from '@/lib/server/repositories/department-repository'
import { listInstitutionDepartments } from '@/lib/server/services/department'
import { getAdminAttentionInsights } from '@/lib/server/services/reports'
import {
  getAdminCommandOverview,
  listAcademicYears,
  resolveDepartmentScope,
} from '@/lib/server/services/admin-command'
import { resolveAnalyticsScope } from '@/lib/server/services/analytics/scope'
import { getPlacementAnalytics } from '@/lib/server/services/analytics/placements'
import { getInternshipAnalytics } from '@/lib/server/services/analytics/internships'
import { getEventAnalytics, getHackathonAnalytics } from '@/lib/server/services/analytics/events'
import { getStudentDevelopmentAnalytics } from '@/lib/server/services/analytics/student-development'
import { getFacultyResearchAnalytics } from '@/lib/server/services/analytics/faculty-research'
import { getVerificationAnalytics } from '@/lib/server/services/analytics/verification'
import { runDataIntegrityAudit } from '@/lib/server/services/data-integrity'
import { getAdminSystemHealth } from '@/lib/server/services/system-health'
import {
  getAccessGrantOverviewCounts,
  canManageDelegations,
  isDelegatedAccessEnabled,
} from '@/lib/server/services/delegated-access'

const departmentRepository = new PrismaDepartmentRepository()

const VALID_TABS: readonly AdminDashboardTab[] = [
  'overview',
  'placements',
  'events',
  'students',
  'faculty',
  'data-quality',
]

export default async function AdminPortalPage({
  searchParams,
}: {
  searchParams: Promise<{
    tab?: string
    departmentId?: string
    academicYear?: string
    verificationMode?: string
  }>
}) {
  const params = await searchParams
  const principal = await getCurrentPrincipal()

  const activeTab: AdminDashboardTab =
    params.tab && (VALID_TABS as readonly string[]).includes(params.tab)
      ? (params.tab as AdminDashboardTab)
      : 'overview'

  const departmentId = params.departmentId?.trim() || undefined
  const academicYearLabel = params.academicYear?.trim() || undefined
  const verificationMode: 'VERIFIED_ONLY' | 'ALL_STATUSES' =
    params.verificationMode === 'ALL_STATUSES' ? 'ALL_STATUSES' : 'VERIFIED_ONLY'

  const allowedDeptIds = await resolveDepartmentScope(principal)
  const [departments, academicYears] = await Promise.all([
    principal.permissions.includes('department:manage')
      ? listInstitutionDepartments({ principal, repository: departmentRepository })
      : departmentRepository
          .listDepartments({ institutionId: principal.institutionId })
          .then((ds) => (allowedDeptIds ? ds.filter((d) => allowedDeptIds.includes(d.id)) : ds)),
    listAcademicYears(principal),
  ])

  let filterError: string | null = null
  let resolvedScope = null
  try {
    resolvedScope = await resolveAnalyticsScope(principal, {
      departmentId,
      academicYearLabel,
      verificationMode,
    })
  } catch (err) {
    filterError = err instanceof Error ? err.message : 'Invalid filter selection.'
  }

  // Run data integrity audit once and share it with System Health Center on the data-quality tab.
  const canViewSystemHealth =
    activeTab === 'data-quality' &&
    allowedDeptIds === null &&
    principal.permissions.includes('user:manage')

  // Lazy tab loading: fetch ONLY the active tab's analytics to keep TTFB fast and DB load bounded.
  const dataIntegrityAudit = canViewSystemHealth ? await runDataIntegrityAudit(principal) : null

  const [
    overview,
    attentionInsights,
    placementAnalytics,
    internshipAnalytics,
    eventAnalytics,
    hackathonAnalytics,
    studentDevAnalytics,
    facultyResearchAnalytics,
    verificationAnalytics,
    systemHealth,
    expiringDelegationsCount,
  ] = await Promise.all([
    activeTab === 'overview' && !filterError
      ? getAdminCommandOverview({ principal, departmentId, academicYearLabel })
      : Promise.resolve(null),
    activeTab === 'overview' || activeTab === 'data-quality'
      ? getAdminAttentionInsights({ principal })
      : Promise.resolve(null),
    activeTab === 'placements' && resolvedScope
      ? getPlacementAnalytics(resolvedScope)
      : Promise.resolve(null),
    (activeTab === 'placements' || activeTab === 'students') && resolvedScope
      ? getInternshipAnalytics(resolvedScope)
      : Promise.resolve(null),
    activeTab === 'events' && resolvedScope
      ? getEventAnalytics(resolvedScope)
      : Promise.resolve(null),
    activeTab === 'events' && resolvedScope
      ? getHackathonAnalytics(resolvedScope)
      : Promise.resolve(null),
    activeTab === 'students' && resolvedScope
      ? getStudentDevelopmentAnalytics(resolvedScope)
      : Promise.resolve(null),
    activeTab === 'faculty' && resolvedScope
      ? getFacultyResearchAnalytics(resolvedScope)
      : Promise.resolve(null),
    (activeTab === 'overview' || activeTab === 'data-quality') && resolvedScope
      ? getVerificationAnalytics(resolvedScope)
      : Promise.resolve(null),
    canViewSystemHealth && dataIntegrityAudit
      ? getAdminSystemHealth(principal, dataIntegrityAudit)
      : Promise.resolve(null),
    activeTab === 'overview' && isDelegatedAccessEnabled() && canManageDelegations(principal)
      ? getAccessGrantOverviewCounts(principal).then((c) => c.expiringSoon7d).catch(() => 0)
      : Promise.resolve(0),
  ])

  return (
    <PortalDashboard
      portal="admin"
      content={
        <AdminCommandOverviewClient
          activeTab={activeTab}
          overview={overview}
          attentionInsights={attentionInsights}
          placementAnalytics={placementAnalytics}
          internshipAnalytics={internshipAnalytics}
          eventAnalytics={eventAnalytics}
          hackathonAnalytics={hackathonAnalytics}
          studentDevAnalytics={studentDevAnalytics}
          facultyResearchAnalytics={facultyResearchAnalytics}
          verificationAnalytics={verificationAnalytics}
          dataIntegrityAudit={dataIntegrityAudit}
          systemHealth={systemHealth}
          expiringDelegationsCount={expiringDelegationsCount}
          showAccessManagementShortcut={isDelegatedAccessEnabled() && canManageDelegations(principal)}
          departments={departments}
          academicYears={academicYears}
          selectedDepartmentId={departmentId}
          selectedAcademicYear={academicYearLabel}
          selectedVerificationMode={verificationMode}
          filterError={filterError}
          generatedAtIso={new Date().toISOString()}
        />
      }
    />
  )
}
