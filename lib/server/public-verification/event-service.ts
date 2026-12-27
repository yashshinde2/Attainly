import 'server-only'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { prisma } from '@/lib/server/db'
import { ClientError } from '@/lib/server/api-error'
import type { AuthenticatedPrincipal } from '@/lib/server/authorization'
import { resolveTrustedPublicOrigin } from './origin'
import { isValidPublicTokenFormat } from '@/lib/public-verification/contracts'
import { computeEffectiveExpirationDate } from '@/lib/public-verification/policy'
import { evaluateInstitutionSharingPolicy, getActivePublicityGrants } from './policy-service'
import {
  isSafeHttpsExternalUrl,
  PUBLIC_EVENT_RECORD_TYPES,
  type AdminEventShareDTO,
  type AdminEventSharePreviewDTO,
  type EventRegistrationState,
  type PublicEventMediaItem,
  type PublicEventProjection,
  type PublicEventRecordType,
  type PublicEventStats,
  type PublicEventWinnerItem,
} from '@/lib/public-verification/event-sharing'

const eventRecordTypeSchema = z.enum(PUBLIC_EVENT_RECORD_TYPES)

export const enableEventShareSchema = z.object({
  eventId: z.string().trim().min(1).max(120),
  recordType: eventRecordTypeSchema,
  consentAccepted: z.literal(true, {
    error: 'Explicit consent is required before enabling public event sharing.',
  }),
  showInstitutionName: z.boolean().default(true),
  showDescription: z.boolean().default(true),
  showStats: z.boolean().default(true),
})

export const updateEventShareSchema = z.object({
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
  showInstitutionName: z.boolean().optional(),
  showDescription: z.boolean().optional(),
  showStats: z.boolean().optional(),
})

function buildPublicEventUrl(token: string): string {
  return `${resolveTrustedPublicOrigin()}/events/public/${encodeURIComponent(token)}`
}

function generateEventToken(): string {
  return randomBytes(32).toString('base64url')
}

function generateEventRef(): string {
  return `ATT-EVT-${randomBytes(5).toString('hex').toUpperCase()}`
}

function cleanText(raw: string | null | undefined): string | null {
  if (!raw) return null
  const c = raw.replace(/\s+([,.;:!?])/g, '$1').replace(/\s{2,}/g, ' ').trim()
  return c || null
}

function formatCategory(raw: string | null | undefined): string {
  if (!raw) return 'Institutional Event'
  return raw
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
}

/**
 * External event publicity requires:
 * - `institution:manage` (or explicit future `event:manage`), OR
 * - an active, non-expired, non-revoked delegated `EVENT_PUBLICITY_INSTITUTION` grant, OR
 * - an active delegated `EVENT_PUBLICITY_DEPARTMENT` grant matching the event's `departmentId`.
 * `event:create` alone MUST NOT grant unrestricted external publicity.
 */
async function assertEventSharePermission(
  principal: AuthenticatedPrincipal,
  eventDepartmentId?: string,
): Promise<void> {
  if (
    principal.permissions.includes('institution:manage') ||
    principal.permissions.includes('event:manage')
  ) {
    return
  }
  const grants = await getActivePublicityGrants(principal)
  if (grants.canPublishAllEvents) return
  if (eventDepartmentId && grants.allowedEventDepartmentIds.has(eventDepartmentId)) return
  throw new ClientError(
    'External public event sharing requires institution administrator or delegated publicity permission.',
    403,
  )
}

function computeRegistrationState(event: {
  status: string
  registrationDeadline: Date | null
  capacity: number | null
  endsAt: Date
}, activeRegistrations: number): EventRegistrationState {
  if (event.status === 'CANCELLED') return 'CANCELLED'
  if (event.status !== 'PUBLISHED') return 'CLOSED'
  const now = Date.now()
  if (event.endsAt.getTime() <= now) return 'CLOSED'
  if (event.registrationDeadline && event.registrationDeadline.getTime() <= now) return 'DEADLINE_PASSED'
  if (event.capacity !== null && event.capacity > 0 && activeRegistrations >= event.capacity) {
    return 'CAPACITY_REACHED'
  }
  return 'INSTITUTION_LOGIN_REQUIRED'
}

/**
 * Authoritative event statistics — single grouped query (no N+1, no double counting).
 * Strictly distinguishes registrations vs confirmed attendance vs unique participants vs teams vs winners.
 */
async function loadEventStats(institutionId: string, eventId: string): Promise<PublicEventStats> {
  const rows = await prisma.eventParticipation.findMany({
    where: { institutionId, eventId },
    select: {
      userId: true,
      registrationStatus: true,
      attendanceStatus: true,
      teamName: true,
      position: true,
    },
  })
  let registrations = 0
  let confirmedAttendance = 0
  const attendedUsers = new Set<string>()
  const teams = new Set<string>()
  const confirmedTeams = new Set<string>()
  let winnersCount = 0

  for (const r of rows) {
    const teamKey = r.teamName?.trim().toLowerCase() || ''
    if (r.registrationStatus !== 'CANCELLED') {
      registrations += 1
      if (teamKey) teams.add(teamKey)
    }
    if (r.attendanceStatus === 'PRESENT' || r.attendanceStatus === 'CONFIRMED') {
      confirmedAttendance += 1
      attendedUsers.add(r.userId)
      if (teamKey) confirmedTeams.add(teamKey)
    }
    if (r.position?.trim()) {
      winnersCount += 1
    }
  }
  return {
    registrations,
    confirmedAttendance,
    uniqueParticipants: attendedUsers.size,
    teams: teams.size,
    confirmedTeams: confirmedTeams.size,
    winnersCount,
  }
}

function toShareDTO(row: {
  id: string
  recordType: string
  recordId: string
  publicToken: string
  verificationRef: string
  status: string
  showInstitutionName: boolean
  showDescription: boolean
  showRecipientName: boolean
  consentedAt: Date
}): AdminEventShareDTO {
  return {
    id: row.id,
    recordType: row.recordType as PublicEventRecordType,
    eventId: row.recordId,
    publicToken: row.publicToken,
    publicUrl: buildPublicEventUrl(row.publicToken),
    verificationRef: row.verificationRef,
    status: row.status as 'ACTIVE' | 'DISABLED' | 'REVOKED',
    showInstitutionName: row.showInstitutionName,
    showDescription: row.showDescription,
    showRecipientName: row.showRecipientName,
    consentedAt: row.consentedAt.toISOString(),
  }
}

export async function getAdminEventShareStateService(
  principal: AuthenticatedPrincipal,
  eventId: string,
  recordType: PublicEventRecordType,
): Promise<{ preview: AdminEventSharePreviewDTO; share: AdminEventShareDTO | null }> {
  const event = await prisma.event.findFirst({
    where: { institutionId: principal.institutionId, id: eventId },
    select: {
      id: true,
      departmentId: true,
      title: true,
      type: true,
      categoryCode: true,
      status: true,
      mode: true,
      venue: true,
      description: true,
      completionSummary: true,
      startsAt: true,
      endsAt: true,
      registrationDeadline: true,
      capacity: true,
      department: { select: { name: true } },
      institution: { select: { name: true } },
    },
  })
  if (!event) {
    await assertEventSharePermission(principal)
    throw new ClientError('Event not found.', 404)
  }
  await assertEventSharePermission(principal, event.departmentId)

  const stats = await loadEventStats(principal.institutionId, event.id)
  const registrationState = computeRegistrationState(event, stats.registrations)

  const { evaluation } = await evaluateInstitutionSharingPolicy(
    principal.institutionId,
    recordType,
  )
  let ineligibilityReason: string | null = null
  if (!evaluation.allowed) {
    ineligibilityReason = evaluation.reason
  } else if (event.status === 'DRAFT') {
    ineligibilityReason = 'Draft events cannot be shared publicly. Publish the event internally first.'
  } else if (recordType === 'ADMIN_EVENT_HIGHLIGHTS' && event.status !== 'COMPLETED') {
    ineligibilityReason = 'Event highlights can only be shared after the event is marked Completed.'
  }

  const existing = await prisma.publicVerification.findFirst({
    where: {
      institutionId: principal.institutionId,
      recordType,
      recordId: event.id,
      status: { in: ['ACTIVE', 'DISABLED'] },
    },
    orderBy: { createdAt: 'desc' },
  })

  return {
    preview: {
      eligible: ineligibilityReason === null,
      ineligibilityReason,
      recordType,
      eventId: event.id,
      eventStatus: event.status,
      title: event.title,
      categoryLabel: formatCategory(event.categoryCode || event.type),
      startsAtIso: event.startsAt.toISOString(),
      endsAtIso: event.endsAt.toISOString(),
      registrationDeadlineIso: event.registrationDeadline ? event.registrationDeadline.toISOString() : null,
      venue: cleanText(event.venue),
      mode: event.mode,
      description: cleanText(event.description),
      completionSummary: cleanText(event.completionSummary),
      departmentName: cleanText(event.department.name),
      institutionName: cleanText(event.institution.name) || 'Institution',
      registrationState,
      stats,
    },
    share: existing ? toShareDTO(existing) : null,
  }
}

export async function enableAdminEventShareService(
  principal: AuthenticatedPrincipal,
  rawInput: unknown,
): Promise<AdminEventShareDTO> {
  const data = enableEventShareSchema.parse(rawInput)
  const { preview, share } = await getAdminEventShareStateService(
    principal,
    data.eventId,
    data.recordType,
  )
  const { policy, evaluation } = await evaluateInstitutionSharingPolicy(
    principal.institutionId,
    data.recordType,
  )
  if (!evaluation.allowed) {
    throw new ClientError(evaluation.reason || 'Event publicity is disabled by institutional policy.', 403)
  }
  if (!preview.eligible) {
    throw new ClientError(preview.ineligibilityReason || 'Event is not eligible for public sharing.', 422)
  }
  if (share && share.status === 'ACTIVE') return share
  const expiresAt = computeEffectiveExpirationDate(policy)

  try {
    const created = await prisma.publicVerification.create({
      data: {
        institutionId: principal.institutionId,
        ownerUserId: principal.userId,
        recordType: data.recordType,
        recordId: data.eventId,
        sourceVersion: 1,
        publicToken: generateEventToken(),
        verificationRef: generateEventRef(),
        status: 'ACTIVE',
        showInstitutionName: policy.showInstitutionName ? data.showInstitutionName : false,
        showDescription: data.showDescription,
        showRecipientName: data.showStats,
        consentScope: 'PUBLIC_EVENT_PAGE',
        consentedAt: new Date(),
        expiresAt,
      },
    })
    return toShareDTO(created)
  } catch (err) {
    const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : ''
    if (code === 'P2002') {
      const winner = await prisma.publicVerification.findFirst({
        where: {
          institutionId: principal.institutionId,
          recordType: data.recordType,
          recordId: data.eventId,
          status: 'ACTIVE',
        },
      })
      if (winner) return toShareDTO(winner)
    }
    throw err
  }
}

export async function updateAdminEventShareService(
  principal: AuthenticatedPrincipal,
  shareId: string,
  rawInput: unknown,
): Promise<AdminEventShareDTO> {
  await assertEventSharePermission(principal)
  const data = updateEventShareSchema.parse(rawInput)
  const existing = await prisma.publicVerification.findFirst({
    where: {
      institutionId: principal.institutionId,
      id: shareId,
      recordType: { in: [...PUBLIC_EVENT_RECORD_TYPES] },
    },
  })
  if (!existing) throw new ClientError('Event share link not found.', 404)
  if (existing.status === 'REVOKED') {
    throw new ClientError('Revoked links remain permanently revoked. Replace the link to share again.', 409)
  }
  const updated = await prisma.publicVerification.update({
    where: { institutionId_id: { institutionId: principal.institutionId, id: existing.id } },
    data: {
      ...(data.status !== undefined ? { status: data.status } : {}),
      ...(data.showInstitutionName !== undefined ? { showInstitutionName: data.showInstitutionName } : {}),
      ...(data.showDescription !== undefined ? { showDescription: data.showDescription } : {}),
      ...(data.showStats !== undefined ? { showRecipientName: data.showStats } : {}),
    },
  })
  return toShareDTO(updated)
}

export async function revokeAdminEventShareService(
  principal: AuthenticatedPrincipal,
  shareId: string,
): Promise<AdminEventShareDTO> {
  await assertEventSharePermission(principal)
  const existing = await prisma.publicVerification.findFirst({
    where: {
      institutionId: principal.institutionId,
      id: shareId,
      recordType: { in: [...PUBLIC_EVENT_RECORD_TYPES] },
    },
  })
  if (!existing) throw new ClientError('Event share link not found.', 404)
  if (existing.status === 'REVOKED') return toShareDTO(existing)
  const updated = await prisma.publicVerification.update({
    where: { institutionId_id: { institutionId: principal.institutionId, id: existing.id } },
    data: {
      status: 'REVOKED',
      revokedAt: new Date(),
      revokedByUserId: principal.userId,
      revocationReason: 'Revoked by administrator.',
    },
  })
  return toShareDTO(updated)
}

export async function replaceAdminEventShareService(
  principal: AuthenticatedPrincipal,
  shareId: string,
): Promise<AdminEventShareDTO> {
  await assertEventSharePermission(principal)
  const existing = await prisma.publicVerification.findFirst({
    where: {
      institutionId: principal.institutionId,
      id: shareId,
      recordType: { in: [...PUBLIC_EVENT_RECORD_TYPES] },
    },
  })
  if (!existing) throw new ClientError('Event share link not found.', 404)

  const created = await prisma.$transaction(async (tx) => {
    await tx.publicVerification.updateMany({
      where: {
        institutionId: principal.institutionId,
        id: existing.id,
        status: { in: ['ACTIVE', 'DISABLED'] },
      },
      data: {
        status: 'REVOKED',
        revokedAt: new Date(),
        revokedByUserId: principal.userId,
        revocationReason: 'Replaced with a new public event link.',
      },
    })
    return tx.publicVerification.create({
      data: {
        institutionId: principal.institutionId,
        ownerUserId: principal.userId,
        recordType: existing.recordType,
        recordId: existing.recordId,
        sourceVersion: 1,
        publicToken: generateEventToken(),
        verificationRef: generateEventRef(),
        status: 'ACTIVE',
        showInstitutionName: existing.showInstitutionName,
        showDescription: existing.showDescription,
        showRecipientName: existing.showRecipientName,
        consentScope: 'PUBLIC_EVENT_PAGE',
        consentedAt: new Date(),
      },
    })
  })
  return toShareDTO(created)
}

/**
 * Unauthenticated public event resolver — strictly returns public fields only.
 * Never exposes supportingDocUrls, completionReportUrl, certificateUrl, private notes, or student PII.
 */
export async function resolvePublicEventByTokenService(
  publicToken: string,
): Promise<PublicEventProjection | { state: 'NOT_FOUND' }> {
  if (!isValidPublicTokenFormat(publicToken)) return { state: 'NOT_FOUND' }
  const share = await prisma.publicVerification.findUnique({
    where: { publicToken },
    select: {
      institutionId: true,
      recordType: true,
      recordId: true,
      verificationRef: true,
      status: true,
      showInstitutionName: true,
      showDescription: true,
      showRecipientName: true,
      expiresAt: true,
    },
  })
  if (!share || !(PUBLIC_EVENT_RECORD_TYPES as readonly string[]).includes(share.recordType)) {
    return { state: 'NOT_FOUND' }
  }
  const baseUnavailable = (state: PublicEventProjection['state']): PublicEventProjection => ({
    state,
    recordType: share.recordType as PublicEventRecordType,
    verificationRef: share.verificationRef,
    eventStatus: 'UNAVAILABLE',
    title: 'Event Unavailable',
    categoryLabel: 'Event',
    mode: 'OFFLINE',
    level: 'INSTITUTION',
    startsAtIso: '',
    endsAtIso: '',
    registrationDeadlineIso: null,
    registrationState: 'CLOSED',
    externalRegistrationUrl: null,
    venue: null,
    description: null,
    completionSummary: null,
    departmentName: null,
    institutionName: null,
    eligibilitySummary: '',
    stats: null,
    poster: null,
    photos: [],
    winners: [],
  })
  if (share.status === 'REVOKED') return baseUnavailable('REVOKED')
  if (share.status === 'DISABLED') return baseUnavailable('DISABLED')
  if (share.expiresAt && share.expiresAt.getTime() <= Date.now()) return baseUnavailable('EXPIRED')

  const { policy, evaluation } = await evaluateInstitutionSharingPolicy(
    share.institutionId,
    share.recordType,
  )
  if (!evaluation.allowed) return baseUnavailable('DISABLED')

  const event = await prisma.event.findFirst({
    where: { institutionId: share.institutionId, id: share.recordId },
    select: {
      id: true,
      title: true,
      type: true,
      categoryCode: true,
      status: true,
      mode: true,
      level: true,
      venue: true,
      description: true,
      completionSummary: true,
      startsAt: true,
      endsAt: true,
      registrationDeadline: true,
      capacity: true,
      eligibilityRoles: true,
      externalRegistrationUrl: true,
      externalRegistrationApproved: true,
      department: { select: { name: true } },
      institution: { select: { name: true } },
    },
  })
  if (!event || event.status === 'DRAFT') return baseUnavailable('UNAVAILABLE')

  const [stats, mediaRows, winnerRows] = await Promise.all([
    loadEventStats(share.institutionId, event.id),
    policy.futureControls.approvedEventPhotos
      ? prisma.eventPublicMedia.findMany({
          where: {
            institutionId: share.institutionId,
            eventId: event.id,
            approvalStatus: 'APPROVED',
          },
          orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
          select: { id: true, kind: true, mediaUrl: true, isCover: true, caption: true, altText: true },
        })
      : Promise.resolve([]),
    policy.futureControls.winnerNameDisclosure
      ? prisma.eventParticipation.findMany({
          where: {
            institutionId: share.institutionId,
            eventId: event.id,
            position: { not: null },
            publicRecognitionApproved: true,
          },
          orderBy: { position: 'asc' },
          select: {
            position: true,
            teamName: true,
            publicDisplayName: true,
            user: { select: { firstName: true, lastName: true } },
          },
        })
      : Promise.resolve([]),
  ])

  const baseRegState = computeRegistrationState(event, stats.registrations)
  const validExtReg =
    policy.futureControls.externalRegistrationUrls &&
    event.externalRegistrationApproved &&
    isSafeHttpsExternalUrl(event.externalRegistrationUrl)
      ? event.externalRegistrationUrl
      : null
  const registrationState: EventRegistrationState =
    baseRegState === 'INSTITUTION_LOGIN_REQUIRED' && validExtReg
      ? 'EXTERNAL_REGISTRATION'
      : baseRegState

  const posterRow = mediaRows.find((m) => m.kind === 'POSTER') || mediaRows.find((m) => m.isCover) || null
  const poster: PublicEventMediaItem | null = posterRow
    ? {
        id: posterRow.id,
        kind: posterRow.kind as 'POSTER' | 'PHOTO',
        mediaUrl: posterRow.mediaUrl,
        isCover: posterRow.isCover,
        caption: posterRow.caption,
        altText: posterRow.altText,
      }
    : null
  const photos: PublicEventMediaItem[] = mediaRows
    .filter((m) => m.kind === 'PHOTO')
    .map((m) => ({
      id: m.id,
      kind: 'PHOTO',
      mediaUrl: m.mediaUrl,
      isCover: m.isCover,
      caption: m.caption,
      altText: m.altText,
    }))
  const winners: PublicEventWinnerItem[] = winnerRows.map((w) => ({
    displayName: cleanText(w.publicDisplayName) || `${w.user.firstName} ${w.user.lastName}`.trim(),
    position: w.position || 'Recognized',
    teamName: cleanText(w.teamName),
    departmentName: cleanText(event.department.name),
  }))

  const eligibilitySummary =
    event.eligibilityRoles.length > 0
      ? `Open to authorized ${event.eligibilityRoles.map((r) => formatCategory(r)).join(', ')} members.`
      : 'Institution members only.'

  return {
    state: 'VALID',
    recordType: share.recordType as PublicEventRecordType,
    verificationRef: share.verificationRef,
    eventStatus: event.status,
    title: event.title,
    categoryLabel: formatCategory(event.categoryCode || event.type),
    mode: event.mode,
    level: event.level,
    startsAtIso: event.startsAt.toISOString(),
    endsAtIso: event.endsAt.toISOString(),
    registrationDeadlineIso: event.registrationDeadline ? event.registrationDeadline.toISOString() : null,
    registrationState,
    externalRegistrationUrl: baseRegState === 'INSTITUTION_LOGIN_REQUIRED' ? validExtReg : null,
    venue: event.mode === 'ONLINE' ? 'Online (access details provided after login)' : cleanText(event.venue),
    description: share.showDescription ? cleanText(event.description) : null,
    completionSummary: share.showDescription ? cleanText(event.completionSummary) : null,
    departmentName: cleanText(event.department.name),
    institutionName:
      share.showInstitutionName && evaluation.showInstitutionName
        ? cleanText(event.institution.name)
        : null,
    eligibilitySummary,
    stats: share.showRecipientName ? stats : null,
    poster,
    photos,
    winners,
  }
}
