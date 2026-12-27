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
export const ADMIN_RESTORED_SCOPE = 'ADMIN_RESTORED'
export const ADMIN_REVOKED_PREFIX = 'ADMIN_REVOKED:'

export const PUBLICITY_CAPABILITIES = [
  'PUBLIC_SHARING_REVIEW',
  'PUBLIC_LINK_REVOKE',
  'EVENT_PUBLICITY_INSTITUTION',
  'EVENT_PUBLICITY_DEPARTMENT',
] as const

export type PublicityCapability = (typeof PUBLICITY_CAPABILITIES)[number]

const FAIL_CLOSED_POLICY: PublicSharingPolicy = {
  ...DEFAULT_PUBLIC_SHARING_POLICY,
  emergencySuspended: true,
}

let policyColCache: { checkedAt: number; exists: boolean } | null = null

async function hasPublicSharingPolicyColumn(): Promise<boolean | 'ERROR'> {
  if (policyColCache && policyColCache.exists) return true
  if (policyColCache && Date.now() - policyColCache.checkedAt < 15_000) return policyColCache.exists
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
  } catch (err) {
    logOperationalEvent('error', 'public_sharing.policy_column_check_failed', {
      error: err instanceof Error ? err.message : 'unknown',
    })
    return 'ERROR'
  }
}

export function assertPublicSharingAdminPermission(principal: AuthenticatedPrincipal): void {
  const allowed =
    principal.permissions.includes('institution:manage') ||
    principal.permissions.includes('public_sharing:manage')
  if (!allowed) {
    throw new ClientError(
      'Institution administrator permission is required to manage public sharing governance.',
      403,
    )
  }
}

/**
 * Checks live active, non-revoked, non-expired AccessGrant capabilities for publicity delegation.
 */
export async function getActivePublicityGrants(principal: AuthenticatedPrincipal): Promise<{
  canReview: boolean
  canRevoke: boolean
  canPublishAllEvents: boolean
  allowedEventDepartmentIds: Set<string>
}> {
  const isFullAdmin =
    principal.permissions.includes('institution:manage') ||
    principal.permissions.includes('public_sharing:manage')
  if (isFullAdmin) {
    return {
      canReview: true,
      canRevoke: true,
      canPublishAllEvents: true,
      allowedEventDepartmentIds: new Set(),
    }
  }
  const now = new Date()
  const grants = await prisma.accessGrant.findMany({
    where: {
      institutionId: principal.institutionId,
      recipientUserId: principal.userId,
      revokedAt: null,
      validFrom: { lte: now },
      expiresAt: { gt: now },
    },
    select: {
      departmentId: true,
      capabilities: { select: { capability: true } },
    },
  })
  let canReview = false
  let canRevoke = false
  let canPublishAllEvents = false
  const allowedEventDepartmentIds = new Set<string>()
  for (const g of grants) {
    for (const c of g.capabilities) {
      if (c.capability === 'PUBLIC_SHARING_REVIEW') canReview = true
      if (c.capability === 'PUBLIC_LINK_REVOKE') canRevoke = true
      if (c.capability === 'EVENT_PUBLICITY_INSTITUTION') canPublishAllEvents = true
      if (c.capability === 'EVENT_PUBLICITY_DEPARTMENT' && g.departmentId) {
        allowedEventDepartmentIds.add(g.departmentId)
      }
    }
  }
  return { canReview, canRevoke, canPublishAllEvents, allowedEventDepartmentIds }
}

/**
 * Fail-closed policy loader:
 * - Confirmed pre-migration missing column => safe DEFAULT_PUBLIC_SHARING_POLICY
 * - Missing InstitutionConfig row => safe DEFAULT_PUBLIC_SHARING_POLICY
 * - Invalid JSON / DB connection error / unexpected error => FAIL CLOSED (emergencySuspended: true)
 */
export async function getInstitutionSharingPolicy(institutionId: string): Promise<PublicSharingPolicy> {
  const colState = await hasPublicSharingPolicyColumn()
  if (colState === false) return DEFAULT_PUBLIC_SHARING_POLICY
  if (colState === 'ERROR') return FAIL_CLOSED_POLICY

  try {
    const row = await prisma.institutionConfig.findUnique({
      where: { institutionId },
      select: { publicSharingPolicyJson: true },
    })
    if (!row || row.publicSharingPolicyJson === null || row.publicSharingPolicyJson === undefined) {
      return DEFAULT_PUBLIC_SHARING_POLICY
    }
    if (typeof row.publicSharingPolicyJson !== 'object' || Array.isArray(row.publicSharingPolicyJson)) {
      logOperationalEvent('error', 'public_sharing.invalid_policy_json', { institutionId })
      return FAIL_CLOSED_POLICY
    }
    return normalizePublicSharingPolicy(row.publicSharingPolicyJson)
  } catch (err) {
    logOperationalEvent('error', 'public_sharing.policy_read_failed', {
      institutionId,
      error: err instanceof Error ? err.message : 'unknown',
    })
    return FAIL_CLOSED_POLICY
  }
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
  const colState = await hasPublicSharingPolicyColumn()
  if (colState !== true) {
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
      approvedEventPhotos: patch.futureControls?.approvedEventPhotos ?? current.futureControls.approvedEventPhotos,
      winnerNameDisclosure: patch.futureControls?.winnerNameDisclosure ?? current.futureControls.winnerNameDisclosure,
      externalRegistrationUrls: patch.futureControls?.externalRegistrationUrls ?? current.futureControls.externalRegistrationUrls,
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
  effectivelyActive: number
  totalPaused: number
  totalRevoked: number
  totalExpired: number
  totalAdminRevoked: number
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
  const grants = await getActivePublicityGrants(principal)
  if (!grants.canReview && !grants.canRevoke) {
    throw new ClientError('You do not have permission to review public sharing records.', 403)
  }
  const [policy, rows] = await Promise.all([
    getInstitutionSharingPolicy(principal.institutionId),
    prisma.publicVerification.findMany({
      where: { institutionId: principal.institutionId },
      select: { recordType: true, status: true, consentScope: true, expiresAt: true },
    }),
  ])
  const now = new Date()
  const summary: GovernanceSummaryDTO = {
    totalActive: 0,
    effectivelyActive: 0,
    totalPaused: 0,
    totalRevoked: 0,
    totalExpired: 0,
    totalAdminRevoked: 0,
    byGroup: { student: 0, faculty: 0, eventAnnouncements: 0, eventHighlights: 0 },
    byCategory: {},
  }
  for (const r of rows) {
    const expired = r.expiresAt !== null && r.expiresAt.getTime() <= now.getTime()
    if (r.status === 'REVOKED') {
      summary.totalRevoked += 1
      if (r.consentScope === ADMIN_REVOKED_SCOPE) summary.totalAdminRevoked += 1
    } else if (r.status === 'DISABLED') {
      summary.totalPaused += 1
    } else if (expired) {
      summary.totalExpired += 1
    } else {
      summary.totalActive += 1
      const ev = evaluatePublicSharingPolicy(policy, r.recordType)
      if (ev.allowed) summary.effectivelyActive += 1
    }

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
  status: z.enum(['ALL', 'ACTIVE', 'DISABLED', 'REVOKED', 'EXPIRED', 'ADMIN_REVOKED']).default('ALL'),
  recordType: z.string().trim().max(64).optional(),
  search: z.string().trim().max(100).optional(),
})

export type EffectiveLinkStatus =
  | 'ACTIVE'
  | 'PAUSED_BY_OWNER'
  | 'SUSPENDED_BY_POLICY'
  | 'CATEGORY_DISABLED'
  | 'EXPIRED'
  | 'ADMIN_REVOKED'
  | 'ADMIN_RESTORED'
  | 'REVOKED'

export interface GovernanceRecordRowDTO {
  id: string
  recordType: string
  recordId: string
  verificationRef: string
  tokenMasked: string
  status: 'ACTIVE' | 'DISABLED' | 'REVOKED' | 'EXPIRED'
  effectiveStatus: EffectiveLinkStatus
  ownerName: string
  ownerEmail: string
  adminRevoked: boolean
  adminRestored: boolean
  revocationReason: string | null
  createdAt: string
  expiresAt: string | null
  revokedAt: string | null
}

export interface GovernanceAuditEntryDTO {
  verificationRef: string
  recordType: string
  action: 'ADMIN_REVOKED' | 'ADMIN_RESTORED' | 'OWNER_REVOKED'
  timestamp: string
  actorUserId: string | null
  note: string | null
}

export async function listPublicSharingRecordsService(
  principal: AuthenticatedPrincipal,
  rawQuery: unknown,
): Promise<{
  items: GovernanceRecordRowDTO[]
  total: number
  page: number
  pageSize: number
  summary: GovernanceSummaryDTO
  auditHistory: GovernanceAuditEntryDTO[]
}> {
  const grants = await getActivePublicityGrants(principal)
  if (!grants.canReview && !grants.canRevoke) {
    throw new ClientError('You do not have permission to review public sharing records.', 403)
  }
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
          : q.status === 'ADMIN_REVOKED'
            ? { status: 'REVOKED', consentScope: ADMIN_REVOKED_SCOPE }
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

  const [policy, rows, total, summary, recentRevocations] = await Promise.all([
    getInstitutionSharingPolicy(principal.institutionId),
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
    prisma.publicVerification.findMany({
      where: { institutionId: principal.institutionId, status: 'REVOKED' },
      orderBy: { updatedAt: 'desc' },
      take: 10,
      select: {
        verificationRef: true,
        recordType: true,
        consentScope: true,
        revokedAt: true,
        updatedAt: true,
        revokedByUserId: true,
        revocationReason: true,
      },
    }),
  ])

  const items: GovernanceRecordRowDTO[] = rows.map((r) => {
    const expired = r.status === 'ACTIVE' && r.expiresAt !== null && r.expiresAt.getTime() <= now.getTime()
    const evalRes = evaluatePublicSharingPolicy(policy, r.recordType)
    let effectiveStatus: EffectiveLinkStatus = 'ACTIVE'
    if (r.status === 'REVOKED') {
      effectiveStatus =
        r.consentScope === ADMIN_REVOKED_SCOPE
          ? 'ADMIN_REVOKED'
          : r.consentScope === ADMIN_RESTORED_SCOPE
            ? 'ADMIN_RESTORED'
            : 'REVOKED'
    } else if (r.status === 'DISABLED') {
      effectiveStatus = 'PAUSED_BY_OWNER'
    } else if (expired) {
      effectiveStatus = 'EXPIRED'
    } else if (evalRes.institutionSuspended) {
      effectiveStatus = 'SUSPENDED_BY_POLICY'
    } else if (evalRes.categoryDisabled) {
      effectiveStatus = 'CATEGORY_DISABLED'
    }
    return {
      id: r.id,
      recordType: r.recordType,
      recordId: r.recordId,
      verificationRef: r.verificationRef,
      tokenMasked: `${r.publicToken.slice(0, 4)}••••${r.publicToken.slice(-4)}`,
      status: expired ? 'EXPIRED' : (r.status as 'ACTIVE' | 'DISABLED' | 'REVOKED'),
      effectiveStatus,
      ownerName: `${r.owner.firstName} ${r.owner.lastName}`.trim() || r.owner.email,
      ownerEmail: r.owner.email,
      adminRevoked: r.consentScope === ADMIN_REVOKED_SCOPE,
      adminRestored: r.consentScope === ADMIN_RESTORED_SCOPE,
      revocationReason: r.revocationReason,
      createdAt: r.createdAt.toISOString(),
      expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
      revokedAt: r.revokedAt ? r.revokedAt.toISOString() : null,
    }
  })

  const auditHistory: GovernanceAuditEntryDTO[] = recentRevocations.map((a) => ({
    verificationRef: a.verificationRef,
    recordType: a.recordType,
    action:
      a.consentScope === ADMIN_REVOKED_SCOPE
        ? 'ADMIN_REVOKED'
        : a.consentScope === ADMIN_RESTORED_SCOPE
          ? 'ADMIN_RESTORED'
          : 'OWNER_REVOKED',
    timestamp: (a.revokedAt ?? a.updatedAt).toISOString(),
    actorUserId: a.revokedByUserId,
    note: a.revocationReason,
  }))

  return { items, total, page: q.page, pageSize: q.pageSize, summary, auditHistory }
}

const adminReasonSchema = z.object({
  reason: z.string().trim().min(5, 'Please provide a brief reason (at least 5 characters).').max(240),
})

export async function adminRevokePublicLinkService(
  principal: AuthenticatedPrincipal,
  shareId: string,
  rawBody: unknown,
): Promise<{ id: string; status: 'REVOKED'; verificationRef: string }> {
  const grants = await getActivePublicityGrants(principal)
  if (!grants.canRevoke) {
    throw new ClientError('You do not have permission to administratively revoke public links.', 403)
  }
  const { reason } = adminReasonSchema.parse(rawBody)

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

/**
 * Administrative restoration — clears the ADMIN_REVOKED lock so the owner MAY create
 * a fresh link with NEW consent and a NEW token. The previously revoked URL remains
 * permanently REVOKED and nothing is automatically published.
 */
export async function adminRestorePublicRecordService(
  principal: AuthenticatedPrincipal,
  shareId: string,
  rawBody: unknown,
): Promise<{ id: string; verificationRef: string; restored: true }> {
  const grants = await getActivePublicityGrants(principal)
  if (!grants.canRevoke) {
    throw new ClientError('You do not have permission to restore administratively restricted records.', 403)
  }
  const { reason } = adminReasonSchema.parse(rawBody)

  const res = await prisma.publicVerification.updateMany({
    where: {
      institutionId: principal.institutionId,
      id: shareId,
      status: 'REVOKED',
      consentScope: ADMIN_REVOKED_SCOPE,
    },
    data: {
      consentScope: ADMIN_RESTORED_SCOPE,
      revocationReason: `ADMIN_RESTORED: ${reason}`,
    },
  })
  if (res.count === 0) {
    throw new ClientError(
      'Link is not currently administratively restricted or was modified concurrently.',
      409,
    )
  }

  const row = await prisma.publicVerification.findFirstOrThrow({
    where: { institutionId: principal.institutionId, id: shareId },
    select: { id: true, verificationRef: true, ownerUserId: true, recordType: true },
  })

  logOperationalEvent('info', 'public_sharing.admin_restored', {
    institutionId: principal.institutionId,
    actorUserId: principal.userId,
    ownerUserId: row.ownerUserId,
    verificationRef: row.verificationRef,
    recordType: row.recordType,
  })

  return { id: row.id, verificationRef: row.verificationRef, restored: true }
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

export interface OwnerSharingNotificationDTO {
  id: string
  kind: 'ADMIN_REVOKED' | 'ADMIN_RESTORED' | 'LINK_EXPIRED'
  recordType: string
  recordId: string
  verificationRef: string
  title: string
  message: string
  timestamp: string
}

/**
 * Idempotently derived owner notifications from authoritative PublicVerification state.
 * Zero duplicate rows, zero policy-change notification floods, zero confidential admin notes leaked.
 */
export async function getOwnerSharingNotificationsService(
  institutionId: string,
  ownerUserId: string,
): Promise<OwnerSharingNotificationDTO[]> {
  const now = new Date()
  const rows = await prisma.publicVerification.findMany({
    where: {
      institutionId,
      ownerUserId,
      OR: [
        { consentScope: { in: [ADMIN_REVOKED_SCOPE, ADMIN_RESTORED_SCOPE] } },
        { status: 'ACTIVE', expiresAt: { lte: now } },
      ],
    },
    orderBy: { updatedAt: 'desc' },
    take: 20,
    select: {
      id: true,
      recordType: true,
      recordId: true,
      verificationRef: true,
      consentScope: true,
      status: true,
      expiresAt: true,
      revokedAt: true,
      updatedAt: true,
    },
  })

  return rows.map((r) => {
    if (r.consentScope === ADMIN_REVOKED_SCOPE) {
      return {
        id: `pv_notif_rev_${r.id}`,
        kind: 'ADMIN_REVOKED',
        recordType: r.recordType,
        recordId: r.recordId,
        verificationRef: r.verificationRef,
        title: `Public link restricted (${r.verificationRef})`,
        message: 'An administrator revoked this public link. Your academic record remains intact. Contact your administrator to request restoration.',
        timestamp: (r.revokedAt ?? r.updatedAt).toISOString(),
      }
    }
    if (r.consentScope === ADMIN_RESTORED_SCOPE) {
      return {
        id: `pv_notif_res_${r.id}`,
        kind: 'ADMIN_RESTORED',
        recordType: r.recordType,
        recordId: r.recordId,
        verificationRef: r.verificationRef,
        title: `Sharing eligibility restored (${r.verificationRef})`,
        message: 'The administrative restriction has been cleared. The old URL stays revoked; provide fresh consent to generate a new link.',
        timestamp: r.updatedAt.toISOString(),
      }
    }
    return {
      id: `pv_notif_exp_${r.id}`,
      kind: 'LINK_EXPIRED',
      recordType: r.recordType,
      recordId: r.recordId,
      verificationRef: r.verificationRef,
      title: `Public link expired (${r.verificationRef})`,
      message: 'This public sharing link has reached its institutional expiration date. Create a new link to share again.',
      timestamp: (r.expiresAt ?? r.updatedAt).toISOString(),
    }
  })
}
