import { PortalDashboard } from '@/components/portal-dashboard'
import { DocumentVaultClient } from '@/components/admin/document-vault'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { listAuthorizedScopedDepartments } from '@/lib/server/services/admin-command'
import {
  VALID_DOCUMENT_OWNER_ROLES,
  listDocumentVault,
  type DocumentVaultOwnerRole,
} from '@/lib/server/services/document-vault'
import { parseBoundedPage, parseStringParam } from '@/lib/url-params'

export default async function AdminDocumentsPage({
  searchParams,
}: {
  searchParams: Promise<{
    search?: string | string[]
    departmentId?: string | string[]
    ownerRole?: string | string[]
    entityType?: string | string[]
    page?: string | string[]
  }>
}) {
  const params = await searchParams
  const search = parseStringParam(params.search)?.slice(0, 120) ?? ''
  const departmentId = parseStringParam(params.departmentId)?.slice(0, 80) ?? ''
  const rawRole = parseStringParam(params.ownerRole) ?? ''
  const ownerRole: DocumentVaultOwnerRole = VALID_DOCUMENT_OWNER_ROLES.has(rawRole)
    ? (rawRole as DocumentVaultOwnerRole)
    : ''
  const entityType = parseStringParam(params.entityType)?.slice(0, 80) ?? ''
  const page = parseBoundedPage(params.page)

  const principal = await getCurrentPrincipal()
  const [vault, departments] = await Promise.all([
    listDocumentVault(principal, {
      search: search || undefined,
      departmentId: departmentId || undefined,
      ownerRole,
      entityType: entityType || undefined,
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
            search,
            departmentId,
            ownerRole,
            entityType,
          }}
        />
      }
    />
  )
}
