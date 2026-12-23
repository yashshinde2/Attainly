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

export default async function AdminAccessManagementPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; q?: string }>
}) {
  const principal = await getCurrentPrincipal()
  if (!canManageDelegations(principal)) {
    redirect('/admin')
  }

  const params = await searchParams
  const featureEnabled = isDelegatedAccessEnabled()
  const statusFilter =
    params.status && ['ALL', 'ACTIVE', 'SCHEDULED', 'EXPIRED', 'REVOKED'].includes(params.status)
      ? (params.status as 'ALL' | 'ACTIVE' | 'SCHEDULED' | 'EXPIRED' | 'REVOKED')
      : 'ALL'

  if (!featureEnabled) {
    return (
      <PortalDashboard
        portal="admin"
        content={
          <AccessManagementWorkspace
            featureEnabled={false}
            statusFilter={statusFilter}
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
    listInstitutionAccessGrants(principal, { status: statusFilter, q: params.q, limit: 25 }),
    listAccessGrantAuditLogs(principal, { limit: 30 }),
    prisma.event.findMany({
      where: { institutionId: principal.institutionId },
      select: { id: true, title: true, status: true },
      orderBy: [{ startsAt: 'desc' }],
      take: 100,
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
