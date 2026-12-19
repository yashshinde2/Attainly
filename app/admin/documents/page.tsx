import { PortalDashboard } from '@/components/portal-dashboard'
import { DocumentVaultClient } from '@/components/admin/document-vault'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { listAuthorizedScopedDepartments } from '@/lib/server/services/admin-command'
import { listDocumentVault } from '@/lib/server/services/document-vault'

const VALID_OWNER_ROLES = new Set(['STUDENT', 'FACULTY', 'ADMIN'])

export default async function AdminDocumentsPage({
  searchParams,
}: {
  searchParams: Promise<{ search?: string; departmentId?: string; ownerRole?: string; entityType?: string; page?: string }>
}) {
  const params = await searchParams
  const rawRole = params.ownerRole?.trim() ?? ''
  const ownerRole = VALID_OWNER_ROLES.has(rawRole) ? (rawRole as 'STUDENT' | 'FACULTY' | 'ADMIN') : ''
  const parsedPage = Number.parseInt(params.page ?? '1', 10)
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1

  const principal = await getCurrentPrincipal()
  const [vault, departments] = await Promise.all([
    listDocumentVault(principal, {
      search: params.search,
      departmentId: params.departmentId,
      ownerRole,
      entityType: params.entityType,
      page,
    }),
    listAuthorizedScopedDepartments(principal),
  ])

  return (
    <PortalDashboard
      portal="admin"
      content={
        <DocumentVaultClient
          vault={vault}
          departments={departments}
          initialFilters={{
            search: params.search?.trim() ?? '',
            departmentId: params.departmentId?.trim() ?? '',
            ownerRole,
            entityType: params.entityType?.trim() ?? '',
          }}
        />
      }
    />
  )
}
