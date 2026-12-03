import { PortalDashboard } from '@/components/portal-dashboard'
import { AdminFacultyDirectoryClient } from '@/components/admin/faculty-directory'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { PrismaDepartmentRepository } from '@/lib/server/repositories/department-repository'
import { listInstitutionDepartments } from '@/lib/server/services/department'
import { listAdminFacultyDirectory } from '@/lib/server/services/admin-command'
import { parseBoundedIntParam, parseBoundedPage, parseStringParam } from '@/lib/url-params'

const departmentRepository = new PrismaDepartmentRepository()

export default async function AdminFacultyPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const params = await searchParams
  const principal = await getCurrentPrincipal()
  const page = parseBoundedPage(params.page)

  const [directory, departments] = await Promise.all([
    listAdminFacultyDirectory({
      principal,
      q: parseStringParam(params.q),
      departmentId: parseStringParam(params.departmentId),
      designation: parseStringParam(params.designation),
      qualification: parseStringParam(params.qualification),
      employmentStatus: parseStringParam(params.employmentStatus),
      minExperience: parseBoundedIntParam(params.minExperience, 0, 80),
      hasContributions: parseStringParam(params.hasContributions) === '1',
      page,
      pageSize: 15,
    }),
    listInstitutionDepartments({ principal, repository: departmentRepository }),
  ])

  const cleanFilters: Record<string, string> = {}
  for (const [k, v] of Object.entries(params)) {
    const val = parseStringParam(v)
    if (val) cleanFilters[k] = val
  }

  return (
    <PortalDashboard
      portal="admin"
      content={
        <AdminFacultyDirectoryClient
          items={directory.items}
          total={directory.total}
          page={directory.page}
          pageSize={directory.pageSize}
          departments={departments}
          filters={cleanFilters}
        />
      }
    />
  )
}
