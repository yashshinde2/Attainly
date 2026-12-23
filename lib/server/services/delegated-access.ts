import 'server-only'
import { z } from 'zod'
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/server/db'
import { ClientError } from '@/lib/server/api-error'
import { escapeCsvCell } from '@/lib/csv'
import {
  AuthorizationError,
  type AuthenticatedPrincipal,
} from '@/lib/server/authorization'
import {
  DELEGATED_CAPABILITY_REGISTRY,
  DELEGATED_EVENT_CAPABILITIES,
  deriveGrantEffectiveState,
  isDelegatedCapabilityKey,
  type DelegatedCapabilityKey,
  type DelegationEffectiveState,
  type RecipientRoleCategory,
} from '@/lib/delegation/capabilities'

/**
 * Feature activation gate — defaults to DISABLED until schema migration is deployed
 * and explicitly enabled via ATTAINLY_DELEGATED_ACCESS_ENABLED=true.
 */
export function isDelegatedAccessEnabled(): boolean {
  return process.env.ATTAINLY_DELEGATED_ACCESS_ENABLED === 'true'
}

export function canManageDelegations(principal: AuthenticatedPrincipal): boolean {
  // Strictly institution-admin authority (`role:manage` or `institution:manage`).
  // Coordinators, faculty, and students cannot create or revoke delegations.
  return (
    principal.permissions.includes('role:manage') ||
    principal.permissions.includes('institution:manage')
  )
}

export interface ResourceAccessDecision {
  allowed: boolean
  source: 'RBAC' | 'DELEGATED_GRANT' | 'DENIED'
  grantId?: string
  visibility: 'FULL' | 'MINIMAL_FACULTY' | 'MINIMAL_STUDENT' | 'NONE'
  denialReason?: string
}

const createGrantSchema = z.object({
  recipientUserId: z.string().trim().min(1),
  eventId: z.string().trim().min(1),
  responsibilityName: z.string().trim().min(2).max(120),
  reason: z.string().trim().min(4).max(500),
  capabilities: z.array(z.string()).min(1).max(DELEGATED_EVENT_CAPABILITIES.length),
  validFrom: z.coerce.date(),
  expiresAt: z.coerce.date(),
})

const revokeGrantSchema = z.object({
  grantId: z.string().trim().min(1),
  expectedVersion: z.number().int().positive(),
  revocationReason: z.string().trim().min(3).max(500),
})

const attendanceMarkSchema = z.object({
  eventId: z.string().trim().min(1),
  participationId: z.string().trim().min(1),
  expectedVersion: z.number().int().positive().optional(),
  attendanceStatus: z.enum(['PRESENT', 'ABSENT']),
})

function mapRoleKeyToRecipientCategory(roleKey: string): RecipientRoleCategory | null {
  if (roleKey === 'FACULTY') return 'FACULTY'
  if (roleKey === 'STUDENT') return 'STUDENT'
  return null
}

function validateCapabilitySetForRecipient(
  rawCaps: readonly string[],
  recipientCategory: RecipientRoleCategory,
): DelegatedCapabilityKey[] {
  const unique = [...new Set(rawCaps.map((c) => c.trim()))]
  const validated: DelegatedCapabilityKey[] = []
  for (const raw of unique) {
    if (!isDelegatedCapabilityKey(raw)) {
      throw new ClientError(`Unsupported or non-delegatable capability: ${raw}`, 400)
    }
    const spec = DELEGATED_CAPABILITY_REGISTRY[raw]
    if (!spec.eligibleRecipientRoles.includes(recipientCategory)) {
      throw new ClientError(
        `Capability "${spec.key}" is not permitted for recipient role ${recipientCategory}.`,
        403,
      )
    }
    validated.push(raw)
  }
  const set = new Set(validated)
  for (const key of validated) {
    for (const prereq of DELEGATED_CAPABILITY_REGISTRY[key].requiresCapabilities) {
      if (!set.has(prereq)) {
        throw new ClientError(
          `Capability "${key}" requires prerequisite capability "${prereq}".`,
          400,
        )
      }
    }
  }
  return validated
}

/**
 * Core resource authorization resolver.
 * Precedence: permanent RBAC -> active unrevoked non-expired delegated grant -> DENY (fail closed).
 */
export async function authorizeResourceAction(
  principal: AuthenticatedPrincipal,
  req: {
    resourceType: 'EVENT'
    eventId: string
    capability: DelegatedCapabilityKey
  },
  tx: Prisma.TransactionClient | typeof prisma = prisma,
  now: Date = new Date(),
): Promise<ResourceAccessDecision> {
  if (!isDelegatedCapabilityKey(req.capability)) {
    return { allowed: false, source: 'DENIED', visibility: 'NONE', denialReason: 'UNKNOWN_CAPABILITY' }
  }

  // Only institution-wide admin authority bypasses event-level delegated grants here;
  // coordinators remain department-scoped in their existing services, and faculty/students
  // must hold an explicit active AccessGrant for delegated event operations.
  const hasInstitutionAdminRbac =
    principal.permissions.includes('institution:manage') ||
    principal.permissions.includes('role:manage')
  if (hasInstitutionAdminRbac) {
    return { allowed: true, source: 'RBAC', visibility: 'FULL' }
  }

  if (!isDelegatedAccessEnabled()) {
    return { allowed: false, source: 'DENIED', visibility: 'NONE', denialReason: 'FEATURE_DISABLED' }
  }

  try {
    const grant = await tx.accessGrant.findFirst({
      where: {
        institutionId: principal.institutionId,
        recipientUserId: principal.userId,
        resourceType: 'EVENT',
        eventId: req.eventId,
        revokedAt: null,
        validFrom: { lte: now },
        expiresAt: { gt: now },
        recipient: { isActive: true },
        capabilities: { some: { capability: req.capability } },
      },
      select: {
        id: true,
        recipient: { select: { role: { select: { key: true } } } },
      },
    })
    if (!grant) {
      return { allowed: false, source: 'DENIED', visibility: 'NONE', denialReason: 'NO_ACTIVE_GRANT' }
    }
    const roleCat = mapRoleKeyToRecipientCategory(grant.recipient.role.key)
    if (!roleCat) {
      return { allowed: false, source: 'DENIED', visibility: 'NONE', denialReason: 'INELIGIBLE_ROLE' }
    }
    const spec = DELEGATED_CAPABILITY_REGISTRY[req.capability]
    if (!spec.eligibleRecipientRoles.includes(roleCat)) {
      return { allowed: false, source: 'DENIED', visibility: 'NONE', denialReason: 'ROLE_CAPABILITY_MISMATCH' }
    }
    return {
      allowed: true,
      source: 'DELEGATED_GRANT',
      grantId: grant.id,
      visibility: roleCat === 'STUDENT' ? 'MINIMAL_STUDENT' : 'MINIMAL_FACULTY',
    }
  } catch {
    // Fail closed on any delegated authorization evaluation error.
    return { allowed: false, source: 'DENIED', visibility: 'NONE', denialReason: 'EVALUATION_ERROR' }
  }
}

export async function requireResourceAccess(
  principal: AuthenticatedPrincipal,
  req: { resourceType: 'EVENT'; eventId: string; capability: DelegatedCapabilityKey },
  tx: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<ResourceAccessDecision> {
  const decision = await authorizeResourceAction(principal, req, tx)
  if (!decision.allowed) {
    throw new AuthorizationError('You do not have permission to access this resource.')
  }
  return decision
}

export async function listMyActiveResponsibilities(
  principal: AuthenticatedPrincipal,
  now: Date = new Date(),
): Promise<
  Array<{
    grantId: string
    eventId: string
    eventTitle: string
    responsibilityName: string
    capabilities: string[]
    validFrom: Date
    expiresAt: Date
    state: DelegationEffectiveState
  }>
> {
  if (!isDelegatedAccessEnabled()) return []
  const rows = await prisma.accessGrant.findMany({
    where: {
      institutionId: principal.institutionId,
      recipientUserId: principal.userId,
      revokedAt: null,
      expiresAt: { gt: now },
      recipient: { isActive: true },
    },
    select: {
      id: true,
      eventId: true,
      responsibilityName: true,
      validFrom: true,
      expiresAt: true,
      revokedAt: true,
      event: { select: { title: true } },
      capabilities: { select: { capability: true } },
    },
    orderBy: [{ validFrom: 'asc' }, { id: 'asc' }],
    take: 50,
  })
  return rows.map((r) => ({
    grantId: r.id,
    eventId: r.eventId,
    eventTitle: r.event.title,
    responsibilityName: r.responsibilityName,
    capabilities: r.capabilities.map((c) => c.capability),
    validFrom: r.validFrom,
    expiresAt: r.expiresAt,
    state: deriveGrantEffectiveState(r, now),
  }))
}

export async function createEventAccessGrant(
  principal: AuthenticatedPrincipal,
  rawInput: unknown,
) {
  if (!canManageDelegations(principal)) {
    throw new AuthorizationError('Only institution administrators can manage delegated access.')
  }
  if (!isDelegatedAccessEnabled()) {
    throw new ClientError('Delegated access is currently disabled.', 403)
  }
  const input = createGrantSchema.parse(rawInput)
  if (input.recipientUserId === principal.userId) {
    throw new ClientError('Self-delegation is not permitted.', 400)
  }
  if (input.expiresAt.getTime() <= input.validFrom.getTime()) {
    throw new ClientError('expiresAt must be strictly after validFrom.', 400)
  }

  return prisma.$transaction(async (tx) => {
    const [recipient, event] = await Promise.all([
      tx.user.findUnique({
        where: { institutionId_id: { institutionId: principal.institutionId, id: input.recipientUserId } },
        select: { id: true, isActive: true, role: { select: { key: true } } },
      }),
      tx.event.findUnique({
        where: { institutionId_id: { institutionId: principal.institutionId, id: input.eventId } },
        select: { id: true, status: true },
      }),
    ])
    if (!recipient || !recipient.isActive) {
      throw new ClientError('Recipient not found or inactive in this institution.', 404)
    }
    const roleCat = mapRoleKeyToRecipientCategory(recipient.role.key)
    if (!roleCat) {
      throw new ClientError('Only active FACULTY or STUDENT accounts can receive event delegations.', 400)
    }
    if (!event) {
      throw new ClientError('Event not found in this institution.', 404)
    }
    const validatedCaps = validateCapabilitySetForRecipient(input.capabilities, roleCat)

    // Advisory lock scoped to (institution, recipient, event) prevents concurrent duplicate active grants.
    const lockKey = `${principal.institutionId}:${input.recipientUserId}:${input.eventId}`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`

    const overlap = await tx.accessGrant.findFirst({
      where: {
        institutionId: principal.institutionId,
        recipientUserId: input.recipientUserId,
        eventId: input.eventId,
        revokedAt: null,
        validFrom: { lt: input.expiresAt },
        expiresAt: { gt: input.validFrom },
      },
      select: { id: true },
    })
    if (overlap) {
      throw new ClientError('An overlapping active or scheduled grant already exists for this recipient and event.', 409)
    }

    const grant = await tx.accessGrant.create({
      data: {
        institutionId: principal.institutionId,
        recipientUserId: input.recipientUserId,
        grantedByUserId: principal.userId,
        resourceType: 'EVENT',
        eventId: input.eventId,
        responsibilityName: input.responsibilityName,
        reason: input.reason,
        validFrom: input.validFrom,
        expiresAt: input.expiresAt,
        capabilities: {
          create: validatedCaps.map((capability) => ({
            capability,
          })),
        },
      },
      include: { capabilities: { select: { capability: true } } },
    })

    await tx.accessGrantAuditLog.create({
      data: {
        institutionId: principal.institutionId,
        grantId: grant.id,
        actorUserId: principal.userId,
        recipientUserId: input.recipientUserId,
        eventId: input.eventId,
        action: 'GRANT_CREATED',
        reason: input.reason,
        metadata: {
          responsibilityName: input.responsibilityName,
          capabilities: validatedCaps,
          validFrom: input.validFrom.toISOString(),
          expiresAt: input.expiresAt.toISOString(),
        },
      },
    })

    return grant
  })
}

export async function revokeEventAccessGrant(
  principal: AuthenticatedPrincipal,
  rawInput: unknown,
) {
  if (!canManageDelegations(principal)) {
    throw new AuthorizationError('Only institution administrators can revoke delegated access.')
  }
  const input = revokeGrantSchema.parse(rawInput)
  const now = new Date()

  return prisma.$transaction(async (tx) => {
    const existing = await tx.accessGrant.findUnique({
      where: { institutionId_id: { institutionId: principal.institutionId, id: input.grantId } },
      select: { id: true, version: true, revokedAt: true, recipientUserId: true, eventId: true },
    })
    if (!existing) throw new ClientError('Grant not found.', 404)
    if (existing.revokedAt) throw new ClientError('Grant is already revoked.', 409)
    if (existing.version !== input.expectedVersion) {
      throw new ClientError('Grant was modified concurrently. Refresh and try again.', 409)
    }

    // Advisory lock serializes revocation against concurrent delegated mutations on the same grant.
    const lockKey = `grant:${principal.institutionId}:${existing.id}`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`

    const updated = await tx.accessGrant.updateMany({
      where: {
        institutionId: principal.institutionId,
        id: input.grantId,
        version: input.expectedVersion,
        revokedAt: null,
      },
      data: {
        revokedAt: now,
        revokedByUserId: principal.userId,
        revocationReason: input.revocationReason,
        version: { increment: 1 },
      },
    })
    if (updated.count !== 1) {
      throw new ClientError('Grant was modified concurrently. Refresh and try again.', 409)
    }

    await tx.accessGrantAuditLog.create({
      data: {
        institutionId: principal.institutionId,
        grantId: existing.id,
        actorUserId: principal.userId,
        recipientUserId: existing.recipientUserId,
        eventId: existing.eventId,
        action: 'GRANT_REVOKED',
        reason: input.revocationReason,
        metadata: { revokedAt: now.toISOString() },
      },
    })

    return { id: existing.id, revokedAt: now, state: 'REVOKED' as const }
  })
}

export async function getDelegatedEventSummary(
  principal: AuthenticatedPrincipal,
  eventId: string,
) {
  await requireResourceAccess(principal, {
    resourceType: 'EVENT',
    eventId,
    capability: 'EVENT_SUMMARY_VIEW',
  })
  const evt = await prisma.event.findUnique({
    where: { institutionId_id: { institutionId: principal.institutionId, id: eventId } },
    select: {
      id: true,
      title: true,
      categoryCode: true,
      subcategory: true,
      status: true,
      venue: true,
      mode: true,
      level: true,
      startsAt: true,
      endsAt: true,
    },
  })
  if (!evt) throw new ClientError('Event not found.', 404)
  return evt
}

export async function listDelegatedEventParticipants(
  principal: AuthenticatedPrincipal,
  eventId: string,
  options: { offset?: number; limit?: number } = {},
) {
  const decision = await requireResourceAccess(principal, {
    resourceType: 'EVENT',
    eventId,
    capability: 'EVENT_PARTICIPANTS_VIEW',
  })
  const take = Math.min(100, Math.max(1, options.limit ?? 50))
  const skip = Math.max(0, options.offset ?? 0)
  const isMinimalStudent = decision.visibility === 'MINIMAL_STUDENT'

  const where: Prisma.EventParticipationWhereInput = {
    institutionId: principal.institutionId,
    eventId,
  }
  const [total, rows] = await Promise.all([
    prisma.eventParticipation.count({ where }),
    prisma.eventParticipation.findMany({
      where,
      select: {
        id: true,
        role: true,
        registrationStatus: true,
        attendanceStatus: true,
        user: {
          select: {
            firstName: true,
            lastName: true,
            ...(isMinimalStudent
              ? {}
              : {
                  student: { select: { enrollmentNumber: true } },
                  faculty: { select: { employeeId: true } },
                }),
          },
        },
      },
      orderBy: [{ id: 'asc' }],
      skip,
      take,
    }),
  ])

  return {
    total,
    items: rows.map((r) => ({
      participationId: r.id,
      displayName: `${r.user.firstName} ${r.user.lastName}`.trim(),
      identifier: isMinimalStudent
        ? null
        : (r.user as { student?: { enrollmentNumber?: string | null }; faculty?: { employeeId?: string | null } }).student?.enrollmentNumber ??
          (r.user as { faculty?: { employeeId?: string | null } }).faculty?.employeeId ??
          null,
      role: r.role,
      registrationStatus: r.registrationStatus,
      attendanceStatus: r.attendanceStatus,
    })),
  }
}

/**
 * Narrow attendance-only mutation:
 * - Re-checks active grant INSIDE the transaction (protects against concurrent revocation/expiry).
 * - Blocks self-attendance marking.
 * - Rejects cancelled registrations.
 * - Never confirms participation, issues certificates, modifies winner status, or syncs achievements.
 */
export async function markDelegatedEventAttendance(
  principal: AuthenticatedPrincipal,
  rawInput: unknown,
) {
  const input = attendanceMarkSchema.parse(rawInput)
  return prisma.$transaction(async (tx) => {
    // Re-check active grant INSIDE the transaction.
    const initialDecision = await requireResourceAccess(
      principal,
      { resourceType: 'EVENT', eventId: input.eventId, capability: 'EVENT_ATTENDANCE_MARK' },
      tx,
    )
    if (initialDecision.source === 'DELEGATED_GRANT' && initialDecision.grantId) {
      const lockKey = `grant:${principal.institutionId}:${initialDecision.grantId}`
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`
      // Re-verify AFTER acquiring the lock so a committed concurrent revocation always wins.
      await requireResourceAccess(
        principal,
        { resourceType: 'EVENT', eventId: input.eventId, capability: 'EVENT_ATTENDANCE_MARK' },
        tx,
      )
    }
    const decision = initialDecision

    const evt = await tx.event.findUnique({
      where: { institutionId_id: { institutionId: principal.institutionId, id: input.eventId } },
      select: { id: true, status: true },
    })
    if (!evt) {
      throw new ClientError('Event not found.', 404)
    }
    if (decision.source === 'DELEGATED_GRANT' && (evt.status === 'COMPLETED' || evt.status === 'CANCELLED')) {
      throw new ClientError('This event is closed. This record requires administrator review.', 409)
    }

    const part = await tx.eventParticipation.findUnique({
      where: { institutionId_id: { institutionId: principal.institutionId, id: input.participationId } },
      select: {
        id: true,
        eventId: true,
        userId: true,
        registrationStatus: true,
        attendanceStatus: true,
        confirmedAt: true,
        certificateUrl: true,
        certificateRef: true,
        syncedAchievementId: true,
        syncedContributionId: true,
      },
    })
    if (!part || part.eventId !== input.eventId) {
      throw new ClientError('Participation record not found for this event.', 404)
    }
    if (part.userId === principal.userId && decision.source === 'DELEGATED_GRANT') {
      throw new AuthorizationError('Delegated users cannot mark or modify their own attendance.')
    }
    if (part.registrationStatus === 'CANCELLED') {
      throw new ClientError('Cancelled registrations are read-only and cannot be marked.', 409)
    }
    if (
      decision.source === 'DELEGATED_GRANT' &&
      (part.confirmedAt !== null ||
        part.certificateUrl !== null ||
        part.certificateRef !== null ||
        part.syncedAchievementId !== null ||
        part.syncedContributionId !== null)
    ) {
      throw new ClientError('This record requires administrator review.', 409)
    }

    const updated = await tx.eventParticipation.update({
      where: { institutionId_id: { institutionId: principal.institutionId, id: part.id } },
      data: {
        // Narrow attendance-only write: never confirms participation, issues certificates,
        // modifies winner status, or syncs achievements. Audit trail lives in AccessGrantAuditLog.
        attendanceStatus: input.attendanceStatus,
      },
      select: { id: true, registrationStatus: true, attendanceStatus: true },
    })

    if (decision.source === 'DELEGATED_GRANT' && decision.grantId) {
      await tx.accessGrantAuditLog.create({
        data: {
          institutionId: principal.institutionId,
          grantId: decision.grantId,
          actorUserId: principal.userId,
          recipientUserId: principal.userId,
          eventId: input.eventId,
          action: 'DELEGATED_ATTENDANCE_UPDATED',
          capability: 'EVENT_ATTENDANCE_MARK',
          metadata: {
            participationId: part.id,
            previousAttendance: part.attendanceStatus,
            nextAttendance: input.attendanceStatus,
          },
        },
      })
    }

    return updated
  })
}

export async function getDelegatedEventReport(
  principal: AuthenticatedPrincipal,
  eventId: string,
) {
  const decision = await requireResourceAccess(principal, {
    resourceType: 'EVENT',
    eventId,
    capability: 'EVENT_REPORT_VIEW',
  })

  const rows = await prisma.eventParticipation.findMany({
    where: { institutionId: principal.institutionId, eventId },
    select: {
      registrationStatus: true,
      attendanceStatus: true,
      confirmedAt: true,
      role: true,
      certificateUrl: true,
    },
  })

  let cancelled = 0
  let confirmed = 0
  let attended = 0
  let absent = 0
  let pending = 0
  let winners = 0
  let certificates = 0
  for (const r of rows) {
    if (r.registrationStatus === 'CANCELLED') {
      cancelled++
      continue
    }
    if (r.confirmedAt !== null) confirmed++
    if (r.attendanceStatus === 'PRESENT' || r.attendanceStatus === 'ATTENDED') attended++
    else if (r.attendanceStatus === 'ABSENT') absent++
    else pending++
    if (r.role === 'WINNER') winners++
    if (r.certificateUrl) certificates++
  }

  if (decision.source === 'DELEGATED_GRANT' && decision.grantId) {
    await prisma.accessGrantAuditLog.create({
      data: {
        institutionId: principal.institutionId,
        grantId: decision.grantId,
        actorUserId: principal.userId,
        recipientUserId: principal.userId,
        eventId,
        action: 'DELEGATED_REPORT_VIEWED',
        capability: 'EVENT_REPORT_VIEW',
      },
    })
  }

  return {
    eventId,
    registered: rows.length - cancelled,
    confirmed,
    attended,
    absent,
    pending,
    cancelled,
    winners,
    certificates,
  }
}

// ────────────────────────────────────────────────────────────
// Sprint 3.1: Admin Overview, Listing, Recipient Search, Audit & Aggregate Export
// ────────────────────────────────────────────────────────────

export async function getAccessGrantOverviewCounts(
  principal: AuthenticatedPrincipal,
  now: Date = new Date(),
) {
  if (!canManageDelegations(principal)) {
    throw new AuthorizationError('Only institution administrators can view delegation counts.')
  }
  if (!isDelegatedAccessEnabled()) {
    return { active: 0, scheduled: 0, expiringSoon7d: 0, expired: 0, revoked: 0 }
  }
  const sevenDaysOut = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)
  const inst = principal.institutionId
  const [active, scheduled, expiringSoon7d, expired, revoked] = await Promise.all([
    prisma.accessGrant.count({
      where: { institutionId: inst, revokedAt: null, validFrom: { lte: now }, expiresAt: { gt: now } },
    }),
    prisma.accessGrant.count({
      where: { institutionId: inst, revokedAt: null, validFrom: { gt: now } },
    }),
    prisma.accessGrant.count({
      where: {
        institutionId: inst,
        revokedAt: null,
        validFrom: { lte: now },
        expiresAt: { gt: now, lte: sevenDaysOut },
      },
    }),
    prisma.accessGrant.count({
      where: { institutionId: inst, revokedAt: null, expiresAt: { lte: now } },
    }),
    prisma.accessGrant.count({
      where: { institutionId: inst, revokedAt: { not: null } },
    }),
  ])
  return { active, scheduled, expiringSoon7d, expired, revoked }
}

export async function listInstitutionAccessGrants(
  principal: AuthenticatedPrincipal,
  options: {
    status?: 'ALL' | 'ACTIVE' | 'SCHEDULED' | 'EXPIRED' | 'REVOKED'
    eventId?: string
    q?: string
    offset?: number
    limit?: number
  } = {},
  now: Date = new Date(),
) {
  if (!canManageDelegations(principal)) {
    throw new AuthorizationError('Only institution administrators can list delegated grants.')
  }
  if (!isDelegatedAccessEnabled()) return { total: 0, items: [] }

  const take = Math.min(50, Math.max(1, options.limit ?? 25))
  const skip = Math.max(0, options.offset ?? 0)
  const where: Prisma.AccessGrantWhereInput = {
    institutionId: principal.institutionId,
    ...(options.eventId ? { eventId: options.eventId } : {}),
  }
  if (options.status === 'ACTIVE') {
    where.revokedAt = null
    where.validFrom = { lte: now }
    where.expiresAt = { gt: now }
  } else if (options.status === 'SCHEDULED') {
    where.revokedAt = null
    where.validFrom = { gt: now }
  } else if (options.status === 'EXPIRED') {
    where.revokedAt = null
    where.expiresAt = { lte: now }
  } else if (options.status === 'REVOKED') {
    where.revokedAt = { not: null }
  }
  const q = options.q?.trim()
  if (q) {
    where.OR = [
      { responsibilityName: { contains: q, mode: 'insensitive' } },
      { event: { title: { contains: q, mode: 'insensitive' } } },
      { recipient: { firstName: { contains: q, mode: 'insensitive' } } },
      { recipient: { lastName: { contains: q, mode: 'insensitive' } } },
    ]
  }

  const [total, rows] = await Promise.all([
    prisma.accessGrant.count({ where }),
    prisma.accessGrant.findMany({
      where,
      select: {
        id: true,
        responsibilityName: true,
        reason: true,
        validFrom: true,
        expiresAt: true,
        revokedAt: true,
        revocationReason: true,
        version: true,
        createdAt: true,
        updatedAt: true,
        eventId: true,
        event: { select: { title: true } },
        recipient: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            role: { select: { key: true } },
            student: { select: { department: { select: { code: true } } } },
            faculty: { select: { department: { select: { code: true } } } },
          },
        },
        grantedBy: { select: { firstName: true, lastName: true } },
        capabilities: { select: { capability: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip,
      take,
    }),
  ])

  return {
    total,
    items: rows.map((r) => ({
      id: r.id,
      responsibilityName: r.responsibilityName,
      reason: r.reason,
      eventId: r.eventId,
      eventTitle: r.event.title,
      recipientId: r.recipient.id,
      recipientName: `${r.recipient.firstName} ${r.recipient.lastName}`.trim(),
      recipientRole: r.recipient.role.key,
      recipientDepartment:
        r.recipient.student?.department?.code ?? r.recipient.faculty?.department?.code ?? null,
      grantedByName: `${r.grantedBy.firstName} ${r.grantedBy.lastName}`.trim(),
      capabilities: r.capabilities.map((c) => c.capability),
      validFrom: r.validFrom,
      expiresAt: r.expiresAt,
      revokedAt: r.revokedAt,
      revocationReason: r.revocationReason,
      version: r.version,
      state: deriveGrantEffectiveState(r, now),
    })),
  }
}

export async function searchEligibleDelegationRecipients(
  principal: AuthenticatedPrincipal,
  rawQuery: string,
) {
  if (!canManageDelegations(principal)) {
    throw new AuthorizationError('Only institution administrators can search delegation recipients.')
  }
  const q = rawQuery.trim()
  if (q.length < 2) return []
  const rows = await prisma.user.findMany({
    where: {
      institutionId: principal.institutionId,
      isActive: true,
      id: { not: principal.userId },
      role: { key: { in: ['FACULTY', 'STUDENT'] } },
      OR: [
        { firstName: { contains: q, mode: 'insensitive' } },
        { lastName: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        { faculty: { employeeId: { contains: q, mode: 'insensitive' } } },
        { student: { enrollmentNumber: { contains: q, mode: 'insensitive' } } },
      ],
    },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      role: { select: { key: true } },
      faculty: { select: { employeeId: true, department: { select: { code: true } } } },
      student: { select: { enrollmentNumber: true, department: { select: { code: true } } } },
    },
    take: 15,
    orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
  })
  return rows.map((u) => ({
    id: u.id,
    name: `${u.firstName} ${u.lastName}`.trim(),
    roleKey: u.role.key as RecipientRoleCategory,
    departmentCode: u.faculty?.department?.code ?? u.student?.department?.code ?? null,
    identifier: u.faculty?.employeeId ?? u.student?.enrollmentNumber ?? null,
  }))
}

export async function listAccessGrantAuditLogs(
  principal: AuthenticatedPrincipal,
  options: { grantId?: string; eventId?: string; action?: string; offset?: number; limit?: number } = {},
) {
  if (!canManageDelegations(principal)) {
    throw new AuthorizationError('Only institution administrators can view delegation audit logs.')
  }
  if (!isDelegatedAccessEnabled()) return { total: 0, items: [] }
  const take = Math.min(50, Math.max(1, options.limit ?? 25))
  const skip = Math.max(0, options.offset ?? 0)
  const where: Prisma.AccessGrantAuditLogWhereInput = {
    institutionId: principal.institutionId,
    ...(options.grantId ? { grantId: options.grantId } : {}),
    ...(options.eventId ? { eventId: options.eventId } : {}),
    ...(options.action ? { action: options.action } : {}),
  }
  const [total, items] = await Promise.all([
    prisma.accessGrantAuditLog.count({ where }),
    prisma.accessGrantAuditLog.findMany({
      where,
      select: {
        id: true,
        grantId: true,
        actorUserId: true,
        recipientUserId: true,
        eventId: true,
        action: true,
        capability: true,
        reason: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip,
      take,
    }),
  ])
  return { total, items }
}

/**
 * Dedicated aggregate-only CSV export requiring explicit EVENT_REPORT_EXPORT capability.
 * Never exports identifiable participant records and neutralizes spreadsheet formula injection.
 */
export async function getDelegatedEventAggregateExportCsv(
  principal: AuthenticatedPrincipal,
  eventId: string,
): Promise<string> {
  const decision = await requireResourceAccess(principal, {
    resourceType: 'EVENT',
    eventId,
    capability: 'EVENT_REPORT_EXPORT',
  })

  const [event, report] = await Promise.all([
    prisma.event.findUnique({
      where: { institutionId_id: { institutionId: principal.institutionId, id: eventId } },
      select: { title: true },
    }),
    getDelegatedEventReport(principal, eventId),
  ])

  if (decision.source === 'DELEGATED_GRANT' && decision.grantId) {
    await prisma.accessGrantAuditLog.create({
      data: {
        institutionId: principal.institutionId,
        grantId: decision.grantId,
        actorUserId: principal.userId,
        recipientUserId: principal.userId,
        eventId,
        action: 'DELEGATED_REPORT_EXPORTED',
        capability: 'EVENT_REPORT_EXPORT',
      },
    })
  }

  const headers = ['Event Title', 'Registered', 'Confirmed', 'Attended', 'Absent', 'Pending', 'Cancelled', 'Winners', 'Certificates']
  const values = [
    event?.title ?? eventId,
    report.registered,
    report.confirmed,
    report.attended,
    report.absent,
    report.pending,
    report.cancelled,
    report.winners,
    report.certificates,
  ]
  return [
    headers.map((h) => escapeCsvCell(h)).join(','),
    values.map((v) => escapeCsvCell(v)).join(','),
  ].join('\n')
}
