import { PortalDashboard } from '@/components/portal-dashboard'
import { AdminEventsWorkspace } from '@/components/admin-events-workspace'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { PrismaEventRepository } from '@/lib/server/repositories/event-repository'
import {
  getEventReportsSummary,
  listEventCategories,
  listInstitutionEvents,
} from '@/lib/server/services/event'
import {
  listAcademicYears,
  listAuthorizedScopedDepartments,
  listAuthorizedScopedUsersForWorkspace,
} from '@/lib/server/services/admin-command'

const eventRepository = new PrismaEventRepository()

export default async function AdminEventsPage({
  searchParams,
}: {
  searchParams: Promise<{ departmentId?: string; academicYearId?: string }>
}) {
  const params = await searchParams
  const principal = await getCurrentPrincipal()
  const [departments, events, users, categories, academicYears, reports] = await Promise.all([
    listAuthorizedScopedDepartments(principal),
    listInstitutionEvents({ principal, repository: eventRepository, includeParticipants: false }),
    listAuthorizedScopedUsersForWorkspace(principal, { nonStudentsOnly: true }),
    listEventCategories(principal),
    listAcademicYears(principal),
    getEventReportsSummary(principal, {
      departmentId: params.departmentId,
      academicYearId: params.academicYearId,
    }),
  ])

  return (
    <PortalDashboard
      portal="admin"
      content={
        <AdminEventsWorkspace
          departments={departments}
          events={events}
          users={users}
          categories={categories}
          academicYears={academicYears}
          reports={reports}
          activeDepartmentFilter={params.departmentId ?? ''}
          activeAcademicYearFilter={params.academicYearId ?? ''}
        />
      }
    />
  )
}
