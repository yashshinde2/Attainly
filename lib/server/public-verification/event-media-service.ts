import 'server-only'
import { z } from 'zod'
import { prisma } from '@/lib/server/db'
import { ClientError } from '@/lib/server/api-error'
import { logOperationalEvent } from '@/lib/server/logger'
import type { AuthenticatedPrincipal } from '@/lib/server/authorization'
import { isSafeHttpsExternalUrl } from '@/lib/public-verification/event-sharing'
import { getActivePublicityGrants, getInstitutionSharingPolicy } from './policy-service'

export const addEventMediaSchema = z.object({
  eventId: z.string().trim().min(1).max(120),
  mediaUrl: z.string().trim().min(1).max(500),
  documentId: z.string().trim().min(1).max(120).optional().nullable(),
  kind: z.enum(['POSTER', 'PHOTO']).default('PHOTO'),
  caption: z.string().trim().max(240).optional().nullable(),
  altText: z.string().trim().max(240).default(''),
  sortOrder: z.number().int().min(0).max(500).default(0),
})

export const approveEventMediaSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT', 'WITHDRAW', 'SET_COVER']),
  consentConfirmed: z.boolean().optional(),
  consentBasis: z.string().trim().max(240).optional(),
})

export const externalRegistrationSchema = z.object({
  eventId: z.string().trim().min(1).max(120),
  externalRegistrationUrl: z.string().trim().max(500).nullable(),
  externalRegistrationApproved: z.boolean().default(false),
})

export const winnerConsentSchema = z.object({
  participationId: z.string().trim().min(1).max(120),
  publicRecognitionApproved: z.boolean(),
  publicDisplayName: z.string().trim().max(120).optional().nullable(),
})

async function assertEventMediaManager(
  principal: AuthenticatedPrincipal,
  eventDepartmentId: string,
): Promise<void> {
  if (
    principal.permissions.includes('institution:manage') ||
    principal.permissions.includes('event:manage')
  ) {
    return
  }
  const grants = await getActivePublicityGrants(principal)
  if (grants.canPublishAllEvents || grants.allowedEventDepartmentIds.has(eventDepartmentId)) {
    return
  }
  throw new ClientError(
    'Media approval and publicity management require administrator or delegated event publicity permission.',
    403,
  )
}

function isSafeMediaUrl(url: string): boolean {
  const t = url.trim()
  if (t.startsWith('/')) return !t.startsWith('//')
  return isSafeHttpsExternalUrl(t)
}

export async function listEventMediaService(
  principal: AuthenticatedPrincipal,
  eventId: string,
) {
  const event = await prisma.event.findFirst({
    where: { institutionId: principal.institutionId, id: eventId },
    select: { id: true, departmentId: true, externalRegistrationUrl: true, externalRegistrationApproved: true },
  })
  if (!event) throw new ClientError('Event not found.', 404)
  await assertEventMediaManager(principal, event.departmentId)

  const [media, winners] = await Promise.all([
    prisma.eventPublicMedia.findMany({
      where: { institutionId: principal.institutionId, eventId: event.id },
      orderBy: [{ kind: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.eventParticipation.findMany({
      where: { institutionId: principal.institutionId, eventId: event.id, position: { not: null } },
      orderBy: { position: 'asc' },
      select: {
        id: true,
        position: true,
        teamName: true,
        publicRecognitionApproved: true,
        publicDisplayName: true,
        publicRecognitionConsentAt: true,
        user: { select: { firstName: true, lastName: true } },
      },
    }),
  ])
  return {
    event,
    media,
    winners: winners.map((w) => ({
      id: w.id,
      name: `${w.user.firstName} ${w.user.lastName}`.trim(),
      position: w.position || 'Recognized',
      teamName: w.teamName,
      publicRecognitionApproved: w.publicRecognitionApproved,
      publicDisplayName: w.publicDisplayName,
      publicRecognitionConsentAt: w.publicRecognitionConsentAt ? w.publicRecognitionConsentAt.toISOString() : null,
    })),
  }
}

/**
 * Adds a poster or photograph record. Always starts as PRIVATE (never auto-approved!).
 * Separate approval action with explicit consent confirmation is required before public display.
 */
export async function addEventMediaService(
  principal: AuthenticatedPrincipal,
  rawInput: unknown,
) {
  const data = addEventMediaSchema.parse(rawInput)
  if (!isSafeMediaUrl(data.mediaUrl)) {
    throw new ClientError('Media URL must be a valid relative path or HTTPS URL.', 400)
  }
  const event = await prisma.event.findFirst({
    where: { institutionId: principal.institutionId, id: data.eventId },
    select: { id: true, departmentId: true },
  })
  if (!event) throw new ClientError('Event not found.', 404)
  if (
    !principal.permissions.includes('event:create') &&
    !principal.permissions.includes('institution:manage')
  ) {
    await assertEventMediaManager(principal, event.departmentId)
  }

  return prisma.eventPublicMedia.create({
    data: {
      institutionId: principal.institutionId,
      eventId: event.id,
      documentId: data.documentId ?? null,
      mediaUrl: data.mediaUrl,
      kind: data.kind,
      isCover: false,
      sortOrder: data.sortOrder,
      caption: data.caption ?? null,
      altText: data.altText,
      approvalStatus: 'PRIVATE',
      consentConfirmed: false,
      uploadedByUserId: principal.userId,
    },
  })
}

export async function updateEventMediaStatusService(
  principal: AuthenticatedPrincipal,
  eventId: string,
  mediaId: string,
  rawInput: unknown,
) {
  const data = approveEventMediaSchema.parse(rawInput)
  const event = await prisma.event.findFirst({
    where: { institutionId: principal.institutionId, id: eventId },
    select: { id: true, departmentId: true },
  })
  if (!event) throw new ClientError('Event not found.', 404)
  await assertEventMediaManager(principal, event.departmentId)

  const media = await prisma.eventPublicMedia.findFirst({
    where: { institutionId: principal.institutionId, eventId: event.id, id: mediaId },
  })
  if (!media) throw new ClientError('Event media item not found.', 404)

  if (data.action === 'APPROVE') {
    if (!data.consentConfirmed || !data.consentBasis || data.consentBasis.trim().length < 5) {
      throw new ClientError(
        'Explicit confirmation that media permissions and participant consent have been obtained is required before approval.',
        422,
      )
    }
    const updated = await prisma.eventPublicMedia.update({
      where: { institutionId_id: { institutionId: principal.institutionId, id: media.id } },
      data: {
        approvalStatus: 'APPROVED',
        consentConfirmed: true,
        consentBasis: data.consentBasis.trim(),
        approvedByUserId: principal.userId,
        approvedAt: new Date(),
        withdrawnAt: null,
      },
    })
    logOperationalEvent('info', 'event_media.approved', {
      institutionId: principal.institutionId,
      eventId: event.id,
      mediaId: media.id,
      actorUserId: principal.userId,
    })
    return updated
  }

  if (data.action === 'SET_COVER') {
    if (media.approvalStatus !== 'APPROVED') {
      throw new ClientError('Only approved media can be selected as the public cover image.', 422)
    }
    return prisma.$transaction(async (tx) => {
      await tx.eventPublicMedia.updateMany({
        where: { institutionId: principal.institutionId, eventId: event.id, kind: media.kind },
        data: { isCover: false },
      })
      return tx.eventPublicMedia.update({
        where: { institutionId_id: { institutionId: principal.institutionId, id: media.id } },
        data: { isCover: true },
      })
    })
  }

  if (data.action === 'WITHDRAW') {
    const updated = await prisma.eventPublicMedia.update({
      where: { institutionId_id: { institutionId: principal.institutionId, id: media.id } },
      data: {
        approvalStatus: 'WITHDRAWN',
        isCover: false,
        withdrawnAt: new Date(),
      },
    })
    logOperationalEvent('warn', 'event_media.withdrawn', {
      institutionId: principal.institutionId,
      eventId: event.id,
      mediaId: media.id,
      actorUserId: principal.userId,
    })
    return updated
  }

  return prisma.eventPublicMedia.update({
    where: { institutionId_id: { institutionId: principal.institutionId, id: media.id } },
    data: { approvalStatus: 'REJECTED', isCover: false },
  })
}

export async function setExternalRegistrationUrlService(
  principal: AuthenticatedPrincipal,
  rawInput: unknown,
) {
  const data = externalRegistrationSchema.parse(rawInput)
  const event = await prisma.event.findFirst({
    where: { institutionId: principal.institutionId, id: data.eventId },
    select: { id: true, departmentId: true },
  })
  if (!event) throw new ClientError('Event not found.', 404)
  await assertEventMediaManager(principal, event.departmentId)

  if (data.externalRegistrationUrl) {
    if (!isSafeHttpsExternalUrl(data.externalRegistrationUrl)) {
      throw new ClientError(
        'External registration URL must be a valid public HTTPS URL (no http, javascript, data, credentials, or private hosts).',
        400,
      )
    }
    if (data.externalRegistrationApproved) {
      const policy = await getInstitutionSharingPolicy(principal.institutionId)
      if (!policy.futureControls.externalRegistrationUrls) {
        throw new ClientError(
          'External registration URLs are currently disabled by institutional sharing policy.',
          403,
        )
      }
    }
  }

  return prisma.event.update({
    where: { institutionId_id: { institutionId: principal.institutionId, id: event.id } },
    data: {
      externalRegistrationUrl: data.externalRegistrationUrl || null,
      externalRegistrationApproved: Boolean(data.externalRegistrationUrl && data.externalRegistrationApproved),
    },
    select: { id: true, externalRegistrationUrl: true, externalRegistrationApproved: true },
  })
}

/**
 * Per-participant winner disclosure consent.
 * One team member's approval NEVER authorizes another team member.
 */
export async function setParticipantWinnerConsentService(
  principal: AuthenticatedPrincipal,
  rawInput: unknown,
) {
  const data = winnerConsentSchema.parse(rawInput)
  const participation = await prisma.eventParticipation.findFirst({
    where: { institutionId: principal.institutionId, id: data.participationId },
    select: { id: true, eventId: true, userId: true, event: { select: { departmentId: true } } },
  })
  if (!participation) throw new ClientError('Participation record not found.', 404)

  const isOwner = participation.userId === principal.userId
  if (!isOwner) {
    await assertEventMediaManager(principal, participation.event.departmentId)
  }

  return prisma.eventParticipation.update({
    where: { institutionId_id: { institutionId: principal.institutionId, id: participation.id } },
    data: {
      publicRecognitionApproved: data.publicRecognitionApproved,
      publicDisplayName: data.publicDisplayName ?? null,
      publicRecognitionConsentAt: data.publicRecognitionApproved ? new Date() : null,
    },
    select: {
      id: true,
      publicRecognitionApproved: true,
      publicDisplayName: true,
      publicRecognitionConsentAt: true,
    },
  })
}
