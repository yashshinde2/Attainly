import { redirect } from 'next/navigation'
import { PortalDashboard } from '@/components/portal-dashboard'
import { AccessManagementWorkspace } from '@/components/admin/access-management-workspace'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { prisma } from '@/lib/server/db'
import {
  canManageDelegations,
  getAccessGrantOverviewCounts,
  isDelegatedAccessEnabled,
  listAccessGrantAuditLogs,
  listInstitutionAccessGrants,
} from '@/lib/server/services/delegated-access'

const PAGE_SIZE = 25

export default async function AdminAccessManagementPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; q?: string; tab?: string; page?: string; auditPage?: string }>
}) {
  const principal = await getCurrentPrincipal()
  if (!canManageDelegations(principal)) {
    redirect('/admin')
  }

  const params = await searchParams
  const featureEnabled = isDelegatedAccessEnabled()
  const validStatuses = ['ALL', 'ACTIVE', 'SCHEDULED', 'EXPIRING_SOON', 'EXPIRED', 'REVOKED'] as const
  const statusFilter =
    params.status && (validStatuses as readonly string[]).includes(params.status)
      ? (params.status as (typeof validStatuses)[number])
      : 'ALL'
  const initialTab =
    params.tab === 'grant-new' || params.tab === 'audit' ? params.tab : 'grants'
  const page = Math.max(1, Number.parseInt(params.page ?? '1', 10) || 1)
  const auditPage = Math.max(1, Number.parseInt(params.auditPage ?? '1', 10) || 1)

  if (!featureEnabled) {
    return (
      <PortalDashboard
        portal="admin"
        content={
          <AccessManagementWorkspace
            featureEnabled={false}
            statusFilter={statusFilter}
            initialTab={initialTab}
            page={1}
            totalGrants={0}
            auditPage={1}
            totalAuditLogs={0}
            counts={{ active: 0, scheduled: 0, expiringSoon7d: 0, expired: 0, revoked: 0 }}
            grants={[]}
            auditLogs={[]}
            events={[]}
            departments={[]}
            academicYears={[]}
          />
        }
      />
    )
  }

  const [counts, grantList, auditList, events, departments, academicYears] = await Promise.all([
    getAccessGrantOverviewCounts(principal),
    listInstitutionAccessGrants(principal, {
      status: statusFilter,
      q: params.q,
      offset: (page - 1) * PAGE_SIZE,
      limit: PAGE_SIZE,
    }),
    listAccessGrantAuditLogs(principal, {
      offset: (auditPage - 1) * PAGE_SIZE,
      limit: PAGE_SIZE,
    }),
    prisma.event.findMany({
      where: { institutionId: principal.institutionId },
      select: { id: true, title: true, status: true },
      orderBy: [{ startsAt: 'desc' }],
      take: 250,
    }),
    prisma.department.findMany({
      where: { institutionId: principal.institutionId },
      select: { id: true, code: true, name: true },
      orderBy: { code: 'asc' },
    }),
    prisma.academicYear.findMany({
      where: { institutionId: principal.institutionId },
      select: { id: true, label: true },
      orderBy: { startDate: 'desc' },
    }),
  ])

  return (
    <PortalDashboard
      portal="admin"
      content={
        <AccessManagementWorkspace
          featureEnabled
          statusFilter={statusFilter}
          initialTab={initialTab}
          page={page}
          totalGrants={grantList.total}
          auditPage={auditPage}
          totalAuditLogs={auditList.total}
          counts={counts}
          grants={grantList.items}
          auditLogs={auditList.items}
          events={events}
          departments={departments}
          academicYears={academicYears}
        />
      }
    />
  )
}
