import 'server-only'
import { z } from 'zod'
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/server/db'
import { ClientError } from '@/lib/server/api-error'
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
    const decision = await requireResourceAccess(
      principal,
      { resourceType: 'EVENT', eventId: input.eventId, capability: 'EVENT_ATTENDANCE_MARK' },
      tx,
    )

    const part = await tx.eventParticipation.findUnique({
      where: { institutionId_id: { institutionId: principal.institutionId, id: input.participationId } },
      select: {
        id: true,
        eventId: true,
        userId: true,
        registrationStatus: true,
        attendanceStatus: true,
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
