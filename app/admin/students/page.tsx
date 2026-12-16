import { PortalDashboard } from '@/components/portal-dashboard'
import { AdminStudentDirectoryClient } from '@/components/admin/student-directory'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { PrismaDepartmentRepository } from '@/lib/server/repositories/department-repository'
import { listInstitutionCourses, listInstitutionDepartments } from '@/lib/server/services/department'
import { listAdminStudentsDirectory, resolveDepartmentScope } from '@/lib/server/services/admin-command'
import { parseBoundedIntParam, parseBoundedPage, parseStringParam } from '@/lib/url-params'

const departmentRepository = new PrismaDepartmentRepository()

export default async function AdminStudentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const params = await searchParams
  const principal = await getCurrentPrincipal()
  const page = parseBoundedPage(params.page)

  const allowedDeptIds = await resolveDepartmentScope(principal)
  const [directory, departments, courses] = await Promise.all([
    listAdminStudentsDirectory({
      principal,
      q: parseStringParam(params.q),
      departmentId: parseStringParam(params.departmentId),
      courseId: parseStringParam(params.courseId),
      batchYear: parseBoundedIntParam(params.batchYear, 1990, 2100),
      semester: parseBoundedIntParam(params.semester, 1, 12),
      academicStatus: parseStringParam(params.academicStatus),
      placementStatus: parseStringParam(params.placementStatus),
      academicYear: parseStringParam(params.academicYear),
      completenessBand: parseStringParam(params.completenessBand),
      page,
      pageSize: 15,
    }),
    principal.permissions.includes('department:manage')
      ? listInstitutionDepartments({ principal, repository: departmentRepository })
      : departmentRepository
          .listDepartments({ institutionId: principal.institutionId })
          .then((ds) => (allowedDeptIds ? ds.filter((d) => allowedDeptIds.includes(d.id)) : ds)),
    principal.permissions.includes('department:manage')
      ? listInstitutionCourses({ principal, repository: departmentRepository })
      : departmentRepository.listCourses({
          institutionId: principal.institutionId,
          allowedDepartmentIds: allowedDeptIds ?? undefined,
        }),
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
        <AdminStudentDirectoryClient
          items={directory.items}
          total={directory.total}
          page={directory.page}
          pageSize={directory.pageSize}
          departments={departments}
          courses={courses}
          filters={cleanFilters}
        />
      }
    />
  )
}
