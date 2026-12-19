import 'server-only'
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/server/db'
import { requirePermission, type AuthenticatedPrincipal } from '../authorization'
import { assertDepartmentAccess, resolveDepartmentScope } from './admin-command'

export type DocumentVaultOwnerRole =
  | 'STUDENT'
  | 'FACULTY'
  | 'INSTITUTION_ADMIN'
  | 'DEPARTMENT_COORDINATOR'
  | ''

export const VALID_DOCUMENT_OWNER_ROLES = new Set<string>([
  'STUDENT',
  'FACULTY',
  'INSTITUTION_ADMIN',
  'DEPARTMENT_COORDINATOR',
])

export interface DocumentVaultFilters {
  search?: string
  departmentId?: string
  ownerRole?: DocumentVaultOwnerRole
  entityType?: string
  page?: number
  pageSize?: number
}

const DOCUMENT_VAULT_SELECT = {
  id: true,
  originalFilename: true,
  pathname: true,
  mimeType: true,
  sizeBytes: true,
  sha256: true,
  entityType: true,
  entityId: true,
  version: true,
  parentDocumentId: true,
  createdAt: true,
  owner: {
    select: {
      firstName: true,
      lastName: true,
      email: true,
      role: { select: { key: true } },
      student: { select: { department: { select: { code: true, name: true } } } },
      faculty: { select: { department: { select: { code: true, name: true } } } },
    },
  },
} as const

export async function listDocumentVault(
  principal: AuthenticatedPrincipal,
  filters: DocumentVaultFilters = {},
) {
  requirePermission(principal, 'report:view')
  const { institutionId } = principal
  const allowedDepts = await resolveDepartmentScope(principal)
  const departmentId = filters.departmentId?.trim() || undefined
  if (departmentId) assertDepartmentAccess(allowedDepts, departmentId)

  const pageSizeRaw = Number(filters.pageSize ?? 25)
  const pageSize = Number.isFinite(pageSizeRaw) ? Math.min(Math.max(Math.floor(pageSizeRaw), 1), 100) : 25
  const pageRaw = Number(filters.page ?? 1)
  const requestedPage = Number.isFinite(pageRaw) ? Math.max(Math.floor(pageRaw), 1) : 1
  const search = filters.search?.trim().slice(0, 120) || undefined
  const entityType = filters.entityType?.trim().slice(0, 80) || undefined
  const ownerRole =
    filters.ownerRole && VALID_DOCUMENT_OWNER_ROLES.has(filters.ownerRole)
      ? filters.ownerRole
      : undefined

  const ownerFilter: Prisma.UserWhereInput = {
    ...(ownerRole ? { role: { key: ownerRole } } : {}),
    ...(departmentId
      ? {
          OR: [
            { student: { is: { departmentId } } },
            { faculty: { is: { departmentId } } },
          ],
        }
      : allowedDepts
        ? {
            OR: [
              { student: { is: { departmentId: { in: allowedDepts } } } },
              { faculty: { is: { departmentId: { in: allowedDepts } } } },
            ],
          }
        : {}),
  }

  const where: Prisma.DocumentWhereInput = {
    institutionId,
    ...(entityType ? { entityType } : {}),
    ...(search
      ? {
          OR: [
            { originalFilename: { contains: search, mode: 'insensitive' } },
            { entityType: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {}),
    ...(Object.keys(ownerFilter).length > 0 ? { owner: { is: ownerFilter } } : {}),
  }

  const total = await prisma.document.count({ where })
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(requestedPage, totalPages)

  const docs =
    total === 0
      ? []
      : await prisma.document.findMany({
          where,
          select: DOCUMENT_VAULT_SELECT,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        })

  const items = docs.map((d) => {
    const dept = d.owner.student?.department ?? d.owner.faculty?.department ?? null
    return {
      id: d.id,
      originalFilename: d.originalFilename,
      pathname: d.pathname,
      mimeType: d.mimeType,
      sizeBytes: d.sizeBytes,
      sha256: d.sha256,
      entityType: d.entityType ?? 'GENERAL',
      entityId: d.entityId,
      version: d.version,
      parentDocumentId: d.parentDocumentId,
      createdAt: d.createdAt,
      ownerName: `${d.owner.firstName} ${d.owner.lastName}`,
      ownerEmail: d.owner.email,
      ownerRole: d.owner.role.key,
      departmentCode: dept?.code ?? 'Unassigned',
      departmentName: dept?.name ?? 'Unassigned',
    }
  })

  return { items, total, page, pageSize }
}
