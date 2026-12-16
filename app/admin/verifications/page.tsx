import { PortalDashboard } from '@/components/portal-dashboard'
import { AdminVerificationCenterClient } from '@/components/admin/verification-center'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { prisma } from '@/lib/server/db'
import { resolveDepartmentScope } from '@/lib/server/services/admin-command'
import { listVerificationCenterQueuePaged, listVerificationHistory } from '@/lib/server/services/verification'

const PAGE_SIZE = 50

export default async function AdminVerificationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const params = await searchParams
  const principal = await getCurrentPrincipal()
  const page = Math.max(1, Number.parseInt(params.page ?? '1', 10) || 1)
  const offset = (page - 1) * PAGE_SIZE
  const departmentId = params.departmentId || undefined

  const allowedDepts = await resolveDepartmentScope(principal)
  const effectiveDepts = departmentId ? [departmentId] : allowedDepts

  const coordDepts = effectiveDepts
    ? await prisma.department.findMany({
        where: {
          institutionId: principal.institutionId,
          id: { in: effectiveDepts },
          coordinatorUserId: { not: null },
        },
        select: { coordinatorUserId: true },
      })
    : []
  const coordUserIds = coordDepts
    .map((d) => d.coordinatorUserId)
    .filter((id): id is string => Boolean(id))

  const [queueResult, history, reviewerUsers] = await Promise.all([
    listVerificationCenterQueuePaged({
      principal,
      itemType: params.itemType || undefined,
      departmentId,
      overdueOnly: params.overdueOnly === '1',
      assignedToMe: params.assignedToMe === '1',
      limit: PAGE_SIZE,
      offset,
    }),
    listVerificationHistory({ principal, limit: 20 }),
    prisma.user.findMany({
      where: {
        institutionId: principal.institutionId,
        isActive: true,
        ...(effectiveDepts
          ? {
              OR: [
                { role: { key: 'INSTITUTION_ADMIN' } },
                ...(coordUserIds.length > 0 ? [{ id: { in: coordUserIds } }] : []),
                { role: { key: 'FACULTY' }, faculty: { departmentId: { in: effectiveDepts } } },
              ],
            }
          : {
              role: { key: { in: ['INSTITUTION_ADMIN', 'DEPARTMENT_COORDINATOR', 'FACULTY'] } },
            }),
      },
      select: { id: true, firstName: true, lastName: true },
      orderBy: { firstName: 'asc' },
    }),
  ])

  const reviewers = reviewerUsers.map((u) => ({
    id: u.id,
    name: `${u.firstName} ${u.lastName}`.trim(),
  }))

  const cleanFilters: Record<string, string> = {}
  for (const [k, v] of Object.entries(params)) {
    if (v) cleanFilters[k] = v
  }

  return (
    <PortalDashboard
      portal="admin"
      content={
        <AdminVerificationCenterClient
          items={queueResult.items}
          totalCount={queueResult.totalCount}
          page={queueResult.page}
          pageSize={queueResult.pageSize}
          reviewers={reviewers}
          history={history}
          filters={cleanFilters}
        />
      }
    />
  )
}
