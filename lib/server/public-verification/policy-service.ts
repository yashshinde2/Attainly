import 'server-only'
import { z } from 'zod'
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/server/db'
import { ClientError } from '@/lib/server/api-error'
import { logOperationalEvent } from '@/lib/server/logger'
import type { AuthenticatedPrincipal } from '@/lib/server/authorization'
import {
  DEFAULT_PUBLIC_SHARING_POLICY,
  evaluatePublicSharingPolicy,
  normalizePublicSharingPolicy,
  publicSharingPolicyPatchSchema,
  recordTypeToPolicyCategory,
  type PolicyEvaluationResult,
  type PublicSharingPolicy,
} from '@/lib/public-verification/policy'

export const ADMIN_REVOKED_SCOPE = 'ADMIN_REVOKED'
export const ADMIN_REVOKED_PREFIX = 'ADMIN_REVOKED:'

let policyColCache: { checkedAt: number; exists: boolean } | null = null

async function hasPublicSharingPolicyColumn(): Promise<boolean> {
  if (policyColCache && policyColCache.exists) return true
  if (policyColCache && Date.now() - policyColCache.checkedAt < 30_000) return policyColCache.exists
  try {
    const rows = await prisma.$queryRaw<Array<{ exists: boolean }>>`
      SELECT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'InstitutionConfig'
          AND column_name = 'publicSharingPolicyJson'
      ) AS "exists"
    `
    const exists = rows[0]?.exists === true
    policyColCache = { checkedAt: Date.now(), exists }
    return exists
  } catch {
    return false
  }
}

export function assertPublicSharingAdminPermission(principal: AuthenticatedPrincipal): void {
  const allowed =
    principal.permissions.includes('institution:manage') ||
    principal.permissions.includes('public_sharing:manage')
  if (!allowed) {
    throw new ClientError('Institution administrator permission is required to manage public sharing governance.', 403)
  }
}

export async function getInstitutionSharingPolicy(institutionId: string): Promise<PublicSharingPolicy> {
  if (!(await hasPublicSharingPolicyColumn())) {
    return DEFAULT_PUBLIC_SHARING_POLICY
  }
  const row = await prisma.institutionConfig.findUnique({
    where: { institutionId },
    select: { publicSharingPolicyJson: true },
  })
  return normalizePublicSharingPolicy(row?.publicSharingPolicyJson ?? null)
}

export async function evaluateInstitutionSharingPolicy(
  institutionId: string,
  recordType: string,
): Promise<{ policy: PublicSharingPolicy; evaluation: PolicyEvaluationResult }> {
  const policy = await getInstitutionSharingPolicy(institutionId)
  return { policy, evaluation: evaluatePublicSharingPolicy(policy, recordType) }
}

export async function updateInstitutionSharingPolicyService(
  principal: AuthenticatedPrincipal,
  rawPatch: unknown,
): Promise<PublicSharingPolicy> {
  assertPublicSharingAdminPermission(principal)
  if (!(await hasPublicSharingPolicyColumn())) {
    throw new ClientError(
      'Public sharing policy storage is not migrated in this database yet.',
      409,
    )
  }
  const patch = publicSharingPolicyPatchSchema.parse(rawPatch)
  const current = await getInstitutionSharingPolicy(principal.institutionId)

  const nextMax =
    patch.maxLinkExpirationDays !== undefined ? patch.maxLinkExpirationDays : current.maxLinkExpirationDays
  const rawDefault =
    patch.defaultLinkExpirationDays !== undefined
      ? patch.defaultLinkExpirationDays
      : current.defaultLinkExpirationDays
  const nextDefault = nextMax && rawDefault ? Math.min(rawDefault, nextMax) : rawDefault

  const next: PublicSharingPolicy = {
    emergencySuspended: patch.emergencySuspended ?? current.emergencySuspended,
    categories: {
      ...current.categories,
      ...(patch.categories ?? {}),
    },
    showInstitutionName: patch.showInstitutionName ?? current.showInstitutionName,
    showInstitutionLogo: patch.showInstitutionLogo ?? current.showInstitutionLogo,
    defaultLinkExpirationDays: nextDefault,
    maxLinkExpirationDays: nextMax,
    futureControls: {
      approvedEventPhotos: false,
      winnerNameDisclosure: false,
      externalRegistrationUrls: false,
    },
    updatedAt: new Date().toISOString(),
    updatedByUserId: principal.userId,
  }

  await prisma.institutionConfig.upsert({
    where: { institutionId: principal.institutionId },
    update: { publicSharingPolicyJson: next as unknown as Prisma.InputJsonValue },
    create: {
      institutionId: principal.institutionId,
      publicSharingPolicyJson: next as unknown as Prisma.InputJsonValue,
    },
  })

  // Structured audit event — never logs tokens, drafts, or documents.
  logOperationalEvent('info', 'public_sharing.policy_updated', {
    institutionId: principal.institutionId,
    actorUserId: principal.userId,
    emergencySuspended: next.emergencySuspended,
    defaultLinkExpirationDays: next.defaultLinkExpirationDays,
    maxLinkExpirationDays: next.maxLinkExpirationDays,
  })

  return next
}

export interface GovernanceSummaryDTO {
  totalActive: number
  totalPaused: number
  totalRevoked: number
  totalExpired: number
  byGroup: {
    student: number
    faculty: number
    eventAnnouncements: number
    eventHighlights: number
  }
  byCategory: Record<string, number>
}

export async function getPublicSharingGovernanceSummaryService(
  principal: AuthenticatedPrincipal,
): Promise<GovernanceSummaryDTO> {
  assertPublicSharingAdminPermission(principal)
  const now = new Date()
  const rows = await prisma.publicVerification.findMany({
    where: { institutionId: principal.institutionId },
    select: { recordType: true, status: true, expiresAt: true },
  })
  const summary: GovernanceSummaryDTO = {
    totalActive: 0,
    totalPaused: 0,
    totalRevoked: 0,
    totalExpired: 0,
    byGroup: { student: 0, faculty: 0, eventAnnouncements: 0, eventHighlights: 0 },
    byCategory: {},
  }
  for (const r of rows) {
    const expired = r.expiresAt !== null && r.expiresAt.getTime() <= now.getTime()
    if (r.status === 'REVOKED') summary.totalRevoked += 1
    else if (r.status === 'DISABLED') summary.totalPaused += 1
    else if (expired) summary.totalExpired += 1
    else summary.totalActive += 1

    if (r.status === 'ACTIVE' && !expired) {
      const cat = recordTypeToPolicyCategory(r.recordType)
      if (cat) summary.byCategory[cat] = (summary.byCategory[cat] ?? 0) + 1
      if (r.recordType.startsWith('STUDENT_')) summary.byGroup.student += 1
      else if (r.recordType.startsWith('FACULTY_')) summary.byGroup.faculty += 1
      else if (r.recordType === 'ADMIN_EVENT_ANNOUNCEMENT') summary.byGroup.eventAnnouncements += 1
      else if (r.recordType === 'ADMIN_EVENT_HIGHLIGHTS') summary.byGroup.eventHighlights += 1
    }
  }
  return summary
}

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(15),
  status: z.enum(['ALL', 'ACTIVE', 'DISABLED', 'REVOKED', 'EXPIRED']).default('ALL'),
  recordType: z.string().trim().max(64).optional(),
  search: z.string().trim().max(100).optional(),
})

export interface GovernanceRecordRowDTO {
  id: string
  recordType: string
  recordId: string
  verificationRef: string
  tokenMasked: string
  status: 'ACTIVE' | 'DISABLED' | 'REVOKED' | 'EXPIRED'
  ownerName: string
  ownerEmail: string
  adminRevoked: boolean
  revocationReason: string | null
  createdAt: string
  expiresAt: string | null
  revokedAt: string | null
}

/**
 * Paginated management list. Never exposes raw publicToken values.
 */
export async function listPublicSharingRecordsService(
  principal: AuthenticatedPrincipal,
  rawQuery: unknown,
): Promise<{
  items: GovernanceRecordRowDTO[]
  total: number
  page: number
  pageSize: number
  summary: GovernanceSummaryDTO
}> {
  assertPublicSharingAdminPermission(principal)
  const q = listQuerySchema.parse(rawQuery)
  const now = new Date()

  const where: Prisma.PublicVerificationWhereInput = {
    institutionId: principal.institutionId,
    ...(q.recordType && q.recordType !== 'ALL' ? { recordType: q.recordType } : {}),
    ...(q.status === 'ACTIVE'
      ? { status: 'ACTIVE', OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }
      : q.status === 'DISABLED'
        ? { status: 'DISABLED' }
        : q.status === 'REVOKED'
          ? { status: 'REVOKED' }
          : q.status === 'EXPIRED'
            ? { status: 'ACTIVE', expiresAt: { lte: now } }
            : {}),
    ...(q.search
      ? {
          OR: [
            { verificationRef: { contains: q.search, mode: 'insensitive' } },
            { recordType: { contains: q.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  }

  const [rows, total, summary] = await Promise.all([
    prisma.publicVerification.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      select: {
        id: true,
        recordType: true,
        recordId: true,
        verificationRef: true,
        publicToken: true,
        status: true,
        consentScope: true,
        revocationReason: true,
        createdAt: true,
        expiresAt: true,
        revokedAt: true,
        owner: { select: { firstName: true, lastName: true, email: true } },
      },
    }),
    prisma.publicVerification.count({ where }),
    getPublicSharingGovernanceSummaryService(principal),
  ])

  const items: GovernanceRecordRowDTO[] = rows.map((r) => {
    const expired = r.status === 'ACTIVE' && r.expiresAt !== null && r.expiresAt.getTime() <= now.getTime()
    return {
      id: r.id,
      recordType: r.recordType,
      recordId: r.recordId,
      verificationRef: r.verificationRef,
      tokenMasked: `${r.publicToken.slice(0, 4)}••••${r.publicToken.slice(-4)}`,
      status: expired ? 'EXPIRED' : (r.status as 'ACTIVE' | 'DISABLED' | 'REVOKED'),
      ownerName: `${r.owner.firstName} ${r.owner.lastName}`.trim() || r.owner.email,
      ownerEmail: r.owner.email,
      adminRevoked: r.consentScope === ADMIN_REVOKED_SCOPE,
      revocationReason: r.revocationReason,
      createdAt: r.createdAt.toISOString(),
      expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
      revokedAt: r.revokedAt ? r.revokedAt.toISOString() : null,
    }
  })

  return { items, total, page: q.page, pageSize: q.pageSize, summary }
}

const adminRevokeSchema = z.object({
  reason: z.string().trim().min(5, 'Please provide a brief revocation reason (at least 5 characters).').max(240),
})

/**
 * Administrative revocation — marks the link permanently REVOKED with ADMIN_REVOKED scope
 * so the owner cannot bypass it by immediately generating a replacement link.
 * Never deletes the underlying academic record or evidence.
 */
export async function adminRevokePublicLinkService(
  principal: AuthenticatedPrincipal,
  shareId: string,
  rawBody: unknown,
): Promise<{ id: string; status: 'REVOKED'; verificationRef: string }> {
  assertPublicSharingAdminPermission(principal)
  const { reason } = adminRevokeSchema.parse(rawBody)

  const existing = await prisma.publicVerification.findFirst({
    where: { institutionId: principal.institutionId, id: shareId },
    select: { id: true, verificationRef: true, ownerUserId: true, recordType: true, status: true },
  })
  if (!existing) throw new ClientError('Public link not found.', 404)

  const updated = await prisma.publicVerification.update({
    where: { institutionId_id: { institutionId: principal.institutionId, id: existing.id } },
    data: {
      status: 'REVOKED',
      consentScope: ADMIN_REVOKED_SCOPE,
      revokedAt: new Date(),
      revokedByUserId: principal.userId,
      revocationReason: `${ADMIN_REVOKED_PREFIX} ${reason}`,
    },
    select: { id: true, status: true, verificationRef: true },
  })

  logOperationalEvent('warn', 'public_sharing.admin_revoked', {
    institutionId: principal.institutionId,
    actorUserId: principal.userId,
    ownerUserId: existing.ownerUserId,
    verificationRef: existing.verificationRef,
    recordType: existing.recordType,
  })

  return { id: updated.id, status: 'REVOKED', verificationRef: updated.verificationRef }
}

export async function isRecordAdminRevocationLocked(
  institutionId: string,
  recordType: string,
  recordId: string,
): Promise<boolean> {
  const latest = await prisma.publicVerification.findFirst({
    where: { institutionId, recordType, recordId },
    orderBy: { createdAt: 'desc' },
    select: { status: true, consentScope: true },
  })
  return Boolean(latest && latest.status === 'REVOKED' && latest.consentScope === ADMIN_REVOKED_SCOPE)
}
