import { PortalDashboard } from '@/components/portal-dashboard'
import { UserManagement } from '@/components/admin-workspace'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { PrismaInstitutionUserRepository } from '@/lib/server/repositories/institution-user-repository'
import { PrismaDepartmentRepository } from '@/lib/server/repositories/department-repository'
import { listInstitutionUsersPaged, listInstitutionRoles } from '@/lib/server/services/institution-user'
import { listInstitutionDepartments, listInstitutionCourses } from '@/lib/server/services/department'
import { parseBoundedPage, parseStringParam } from '@/lib/url-params'

const userRepository = new PrismaInstitutionUserRepository()
const departmentRepository = new PrismaDepartmentRepository()

export default async function AdminPeoplePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const params = await searchParams
  const principal = await getCurrentPrincipal()
  const page = parseBoundedPage(params.page)
  const q = parseStringParam(params.q)
  const roleKey = parseStringParam(params.roleKey)
  const statusRaw = parseStringParam(params.status)
  const status = statusRaw === 'active' || statusRaw === 'inactive' ? statusRaw : 'all'

  const [usersPage, roles, departments, courses] = await Promise.all([
    listInstitutionUsersPaged({
      principal,
      repository: userRepository,
      q,
      roleKey,
      status,
      page,
      pageSize: 25,
    }),
    listInstitutionRoles({ principal, repository: userRepository }),
    listInstitutionDepartments({ principal, repository: departmentRepository }),
    listInstitutionCourses({ principal, repository: departmentRepository }),
  ])

  return (
    <PortalDashboard
      portal="admin"
      content={
        <UserManagement
          users={usersPage.items}
          totalUsers={usersPage.total}
          page={usersPage.page}
          pageSize={usersPage.pageSize}
          initialFilters={{ q: q ?? '', roleKey: roleKey ?? '', status }}
          roles={roles}
          departments={departments}
          courses={courses}
        />
      }
    />
  )
}
