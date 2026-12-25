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
  const requestedPage = Math.max(1, Number.parseInt(params.page ?? '1', 10) || 1)
  const departmentId = params.departmentId || undefined
  const academicYear = params.academicYear || undefined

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

  const queueQuery = {
    principal,
    itemType: params.itemType || undefined,
    departmentId,
    academicYear,
    overdueOnly: params.overdueOnly === '1',
    assignedToMe: params.assignedToMe === '1',
    unassignedOnly: params.unassignedOnly === '1',
    missingEvidenceOnly: params.missingEvidenceOnly === '1',
    limit: PAGE_SIZE,
  }

  const baseCountScope = {
    principal,
    itemType: params.itemType || undefined,
    departmentId,
    academicYear,
    limit: 1,
    offset: 0,
  }

  let [
    queueResult,
    history,
    reviewerUsers,
    allPendingCountRes,
    unassignedCountRes,
    assignedCountRes,
    overdueCountRes,
    missingEvidenceCountRes,
  ] = await Promise.all([
    listVerificationCenterQueuePaged({
      ...queueQuery,
      offset: (requestedPage - 1) * PAGE_SIZE,
    }),
    listVerificationHistory({ principal, limit: 20 }),
    prisma.user.findMany({
      where: {
        institutionId: principal.institutionId,
        isActive: true,
        role: {
          rolePermissions: { some: { permission: { key: 'record:verify' } } },
        },
        ...(effectiveDepts
          ? {
              OR: [
                { role: { key: 'INSTITUTION_ADMIN' } },
                ...(coordUserIds.length > 0 ? [{ id: { in: coordUserIds } }] : []),
              ],
            }
          : {}),
      },
      select: { id: true, firstName: true, lastName: true },
      orderBy: { firstName: 'asc' },
    }),
    listVerificationCenterQueuePaged({ ...baseCountScope, overdueOnly: false, assignedToMe: false }),
    listVerificationCenterQueuePaged({ ...baseCountScope, overdueOnly: false, assignedToMe: false, unassignedOnly: true }),
    listVerificationCenterQueuePaged({ ...baseCountScope, overdueOnly: false, assignedToMe: true }),
    listVerificationCenterQueuePaged({ ...baseCountScope, overdueOnly: true, assignedToMe: false }),
    listVerificationCenterQueuePaged({ ...baseCountScope, overdueOnly: false, assignedToMe: false, missingEvidenceOnly: true }),
  ])

  const quickViewCounts = {
    allPending: allPendingCountRes.totalCount,
    unassigned: unassignedCountRes.totalCount,
    assignedToMe: assignedCountRes.totalCount,
    overdue: overdueCountRes.totalCount,
    missingEvidence: missingEvidenceCountRes.totalCount,
  }

  const totalPages = Math.max(1, Math.ceil(queueResult.totalCount / PAGE_SIZE))
  if (requestedPage > totalPages) {
    queueResult = await listVerificationCenterQueuePaged({
      ...queueQuery,
      offset: (totalPages - 1) * PAGE_SIZE,
    })
  }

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
          quickViewCounts={quickViewCounts}
        />
      }
    />
  )
}
