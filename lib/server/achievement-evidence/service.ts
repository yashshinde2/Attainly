import 'server-only'
import { z } from 'zod'
import { prisma } from '@/lib/server/db'
import { ClientError } from '@/lib/server/api-error'
import {
  AuthorizationError,
  requirePermission,
  type AuthenticatedPrincipal,
} from '@/lib/server/authorization'
import {
  ACHIEVEMENT_MAX_EVENT_PHOTOS,
  ALLOWED_CERTIFICATE_MIME_TYPES,
  ALLOWED_EVENT_PHOTO_MIME_TYPES,
} from './config'
import type {
  AchievementEvidenceStatusKind,
  AchievementEvidenceType,
} from './contracts'
import { hasAchievementEvidenceSchema } from './schema'
import { mapConfigToLegacyCategory } from '@/lib/classification'
import { normalizeAchievementCategorySelection } from '@/lib/server/services/classifications'

export const draftEventPhotoSchema = z.object({
  documentId: z.string().trim().min(1).max(120),
  displayOrder: z.number().int().min(0).max(100),
  isCover: z.boolean().default(false),
  caption: z.string().trim().max(240).nullable().optional(),
})

export const saveAchievementDraftSchema = z.object({
  draftId: z.string().trim().min(1).max(120).optional(),
  clientDraftId: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{12,64}$/, 'Invalid client draft identifier.')
    .optional(),
  expectedVersion: z.number().int().positive().optional(),
  targetAchievementId: z.string().trim().min(1).max(120).nullable().optional(),
  title: z.string().trim().max(180).default(''),
  category: z.enum(['TECHNICAL', 'NON_TECHNICAL', 'SPORTS', 'CULTURAL']).default('TECHNICAL'),
  categoryCode: z.string().trim().max(60).nullable().optional(),
  subcategory: z.string().trim().max(120).nullable().optional(),
  status: z.enum(['PARTICIPATION', 'WINNER']).default('PARTICIPATION'),
  participationLevel: z.string().trim().max(60).nullable().optional(),
  teamType: z.string().trim().max(40).nullable().optional(),
  teamName: z.string().trim().max(120).nullable().optional(),
  result: z.string().trim().max(120).nullable().optional(),
  organizer: z.string().trim().max(180).nullable().optional(),
  role: z.string().trim().max(120).nullable().optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  awardedAt: z.coerce.date().nullable().optional(),
  primaryCertificateDocumentId: z.string().trim().min(1).max(120).nullable().optional(),
  eventPhotos: z.array(draftEventPhotoSchema).max(ACHIEVEMENT_MAX_EVENT_PHOTOS).default([]),
  supportingDocumentIds: z.array(z.string().trim().min(1).max(120)).max(5).default([]),
})

export type SaveAchievementDraftInput = z.infer<typeof saveAchievementDraftSchema>

export interface DuplicateEvidenceWarning {
  kind: 'SAME_USER_CERTIFICATE' | 'SIMILAR_ACHIEVEMENT' | 'CROSS_USER_HASH_MATCH'
  message: string
  relatedAchievementId?: string
  relatedTitle?: string
}

export interface AchievementEvidenceDTO {
  id: string
  documentId: string
  pathname: string
  originalFilename: string
  mimeType: string
  sizeBytes: number
  sha256: string | null
  scanStatus: string
  evidenceType: AchievementEvidenceType
  displayOrder: number
  isCover: boolean
  caption: string | null
  archivedAt: string | null
  createdAt: string
}

const QUARANTINED_SCAN_STATES = new Set(['INFECTED', 'QUARANTINED', 'REJECTED', 'MALICIOUS'])

function assertDocumentAllowedForEvidenceType(
  doc: { mimeType: string; scanStatus: string },
  evidenceType: AchievementEvidenceType,
): void {
  if (QUARANTINED_SCAN_STATES.has((doc.scanStatus || '').toUpperCase())) {
    throw new ClientError(
      'This document is quarantined or failed security scanning and cannot be used as evidence.',
      422,
    )
  }
  const mime = (doc.mimeType || '').toLowerCase()
  if (evidenceType === 'EVENT_PHOTO') {
    if (!ALLOWED_EVENT_PHOTO_MIME_TYPES.has(mime)) {
      throw new ClientError('Event photographs must be JPEG, PNG, or WebP images.', 422)
    }
  } else if (evidenceType === 'CERTIFICATE') {
    if (!ALLOWED_CERTIFICATE_MIME_TYPES.has(mime)) {
      throw new ClientError('Primary certificates must be PDF, JPEG, PNG, or WebP files.', 422)
    }
  } else if (mime === 'image/svg+xml' || mime === 'text/html') {
    throw new ClientError('Executable, HTML, and SVG files are not permitted as evidence.', 422)
  }
}

export async function validateEvidenceDocumentForOwner(input: {
  institutionId: string
  ownerUserId: string
  documentId: string
  evidenceType: AchievementEvidenceType
}) {
  const doc = await prisma.document.findUnique({
    where: {
      institutionId_id: {
        institutionId: input.institutionId,
        id: input.documentId,
      },
    },
    select: {
      id: true,
      institutionId: true,
      ownerUserId: true,
      pathname: true,
      originalFilename: true,
      mimeType: true,
      sizeBytes: true,
      sha256: true,
      scanStatus: true,
    },
  })
  if (!doc) {
    throw new ClientError('Referenced document was not found.', 404)
  }
  if (doc.institutionId !== input.institutionId || doc.ownerUserId !== input.ownerUserId) {
    throw new AuthorizationError('Referenced document does not belong to your account.')
  }
  assertDocumentAllowedForEvidenceType(doc, input.evidenceType)
  return doc
}

export function classifyAchievementEvidenceState(input: {
  sourceEventId: string | null
  hasActiveCertificate: boolean
  certificateScanStatus?: string | null
  legacyDocumentUrls: string[]
}): AchievementEvidenceStatusKind {
  if (input.hasActiveCertificate) {
    const scan = (input.certificateScanStatus ?? '').toUpperCase()
    if (QUARANTINED_SCAN_STATES.has(scan)) return 'QUARANTINED'
    if (scan === 'PENDING' || scan === 'SCANNING') return 'PENDING_SCAN'
    return 'VALID_CERTIFICATE'
  }
  if (input.sourceEventId) return 'EVENT_GENERATED_EXEMPT'
  if (input.legacyDocumentUrls.some((u) => Boolean(u?.trim()))) return 'LEGACY_UNCLASSIFIED'
  return 'MISSING_CERTIFICATE'
}

export async function listAchievementEvidenceForRecord(input: {
  institutionId: string
  achievementId: string
  includeArchived?: boolean
}): Promise<AchievementEvidenceDTO[]> {
  if (!(await hasAchievementEvidenceSchema())) return []
  const rows = await prisma.achievementEvidence.findMany({
    where: {
      institutionId: input.institutionId,
      achievementId: input.achievementId,
      ...(input.includeArchived ? {} : { archivedAt: null }),
    },
    include: {
      document: {
        select: {
          pathname: true,
          originalFilename: true,
          mimeType: true,
          sizeBytes: true,
          sha256: true,
          scanStatus: true,
        },
      },
    },
    orderBy: [{ evidenceType: 'asc' }, { displayOrder: 'asc' }, { createdAt: 'asc' }],
  })
  return rows.map((r) => ({
    id: r.id,
    documentId: r.documentId,
    pathname: r.document.pathname,
    originalFilename: r.document.originalFilename,
    mimeType: r.document.mimeType,
    sizeBytes: r.document.sizeBytes,
    sha256: r.document.sha256,
    scanStatus: r.document.scanStatus,
    evidenceType: r.evidenceType as AchievementEvidenceType,
    displayOrder: r.displayOrder,
    isCover: r.isCover,
    caption: r.caption,
    archivedAt: r.archivedAt ? r.archivedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
  }))
}

export async function detectDuplicateEvidenceWarnings(input: {
  principal: AuthenticatedPrincipal
  studentProfileId: string
  title?: string
  organizer?: string | null
  certificateSha256?: string | null
  excludeAchievementId?: string
  isReviewerContext?: boolean
  allowedDepartmentIds?: string[] | null
}): Promise<DuplicateEvidenceWarning[]> {
  const warnings: DuplicateEvidenceWarning[] = []
  const { institutionId, userId } = input.principal
  const ready = await hasAchievementEvidenceSchema()

  if (ready && input.certificateSha256) {
    // Same-user duplicate certificate warning (never leaks other users' records)
    const ownMatches = await prisma.achievementEvidence.findMany({
      where: {
        institutionId,
        archivedAt: null,
        evidenceType: 'CERTIFICATE',
        document: { sha256: input.certificateSha256, ownerUserId: userId },
        achievement: {
          studentProfileId: input.studentProfileId,
          ...(input.excludeAchievementId ? { id: { not: input.excludeAchievementId } } : {}),
        },
      },
      select: { achievement: { select: { id: true, title: true } } },
      take: 3,
    })
    for (const m of ownMatches) {
      warnings.push({
        kind: 'SAME_USER_CERTIFICATE',
        message: `This certificate appears to be already attached to "${m.achievement.title}".`,
        relatedAchievementId: m.achievement.id,
        relatedTitle: m.achievement.title,
      })
    }

    // Cross-user duplicate hash check ONLY for authorized reviewers within department scope
    if (input.isReviewerContext && input.principal.permissions.includes('record:verify')) {
      const otherMatches = await prisma.achievementEvidence.findMany({
        where: {
          institutionId,
          archivedAt: null,
          evidenceType: 'CERTIFICATE',
          document: { sha256: input.certificateSha256 },
          achievement: {
            studentProfileId: { not: input.studentProfileId },
            ...(Array.isArray(input.allowedDepartmentIds)
              ? { studentProfile: { departmentId: { in: input.allowedDepartmentIds } } }
              : {}),
            ...(input.excludeAchievementId ? { id: { not: input.excludeAchievementId } } : {}),
          },
        },
        select: { achievement: { select: { id: true, title: true } } },
        take: 3,
      })
      if (otherMatches.length > 0) {
        warnings.push({
          kind: 'CROSS_USER_HASH_MATCH',
          message: `This certificate file hash matches ${otherMatches.length} other achievement record${otherMatches.length === 1 ? '' : 's'} (may be a legitimate team certificate).`,
          relatedAchievementId: otherMatches[0].achievement.id,
          relatedTitle: otherMatches[0].achievement.title,
        })
      }
    }
  }

  if (input.title?.trim()) {
    const similar = await prisma.achievement.findFirst({
      where: {
        institutionId,
        studentProfileId: input.studentProfileId,
        title: { equals: input.title.trim(), mode: 'insensitive' },
        ...(input.excludeAchievementId ? { id: { not: input.excludeAchievementId } } : {}),
        ...(input.organizer?.trim()
          ? { organizer: { equals: input.organizer.trim(), mode: 'insensitive' } }
          : {}),
      },
      select: { id: true, title: true },
    })
    if (similar) {
      warnings.push({
        kind: 'SIMILAR_ACHIEVEMENT',
        message: `A similar achievement titled "${similar.title}" already exists on your profile.`,
        relatedAchievementId: similar.id,
        relatedTitle: similar.title,
      })
    }
  }

  return warnings
}

export function resolveAuthoritativeAchievementCertificate(input: {
  activeStructuredCertPathname?: string | null
  legacyDocumentUrls?: string[] | null
}): string | null {
  if (input.activeStructuredCertPathname?.trim()) {
    return input.activeStructuredCertPathname.trim()
  }
  const firstLegacy = (input.legacyDocumentUrls ?? []).find((u) => Boolean(u?.trim()))
  return firstLegacy?.trim() ?? null
}

export async function attachOrReplaceAchievementCertificate(input: {
  principal: AuthenticatedPrincipal
  achievementId: string
  documentId: string
  expectedVersion: number
  isResubmission?: boolean
}) {
  if (!(await hasAchievementEvidenceSchema())) {
    throw new ClientError('Achievement evidence schema is not yet enabled.', 503)
  }
  const perm = input.principal.permissions.includes('achievement:edit_own')
    ? 'achievement:edit_own'
    : 'student_profile:edit_own'
  requirePermission(input.principal, perm)

  const doc = await validateEvidenceDocumentForOwner({
    institutionId: input.principal.institutionId,
    ownerUserId: input.principal.userId,
    documentId: input.documentId,
    evidenceType: 'CERTIFICATE',
  })

  return prisma.$transaction(async (tx) => {
    const lockKey = `attainly:ach:${input.principal.institutionId}:${input.achievementId}`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`

    const ach = await tx.achievement.findFirst({
      where: {
        institutionId: input.principal.institutionId,
        id: input.achievementId,
        studentProfile: { userId: input.principal.userId },
      },
      select: { id: true, version: true, verificationStatus: true, documentUrls: true },
    })
    if (!ach) {
      throw new ClientError('Achievement not found.', 404)
    }
    if (ach.version !== input.expectedVersion) {
      throw new ClientError(
        'This achievement was modified in another session. Refresh and try again.',
        409,
      )
    }

    const existingActiveCert = await tx.achievementEvidence.findFirst({
      where: {
        institutionId: input.principal.institutionId,
        achievementId: ach.id,
        evidenceType: 'CERTIFICATE',
        archivedAt: null,
      },
      select: { id: true, documentId: true },
    })

    if (existingActiveCert?.documentId === doc.id) {
      throw new ClientError('This certificate is already attached to this achievement.', 409)
    }

    const now = new Date()
    if (existingActiveCert) {
      await tx.achievementEvidence.update({
        where: {
          institutionId_id: {
            institutionId: input.principal.institutionId,
            id: existingActiveCert.id,
          },
        },
        data: { archivedAt: now },
        select: { id: true },
      })
    }

    const created = await tx.achievementEvidence.create({
      data: {
        institutionId: input.principal.institutionId,
        achievementId: ach.id,
        documentId: doc.id,
        evidenceType: 'CERTIFICATE',
        displayOrder: 0,
        isCover: false,
      },
      select: { id: true },
    })

    // A06: Keep Achievement.documentUrls consistent with the active structured certificate
    // while preserving any unrelated legacy attachments.
    const prevCertDoc = existingActiveCert
      ? await tx.document.findUnique({
          where: {
            institutionId_id: {
              institutionId: input.principal.institutionId,
              id: existingActiveCert.documentId,
            },
          },
          select: { pathname: true },
        })
      : null
    const nextDocumentUrls = [
      doc.pathname,
      ...ach.documentUrls.filter(
        (u) => u !== doc.pathname && (!prevCertDoc || u !== prevCertDoc.pathname),
      ),
    ]

    // Material change to a VERIFIED or REJECTED achievement moves it back to PENDING for re-verification.
    const nextVerificationStatus =
      ach.verificationStatus === 'VERIFIED' || input.isResubmission || ach.verificationStatus === 'REJECTED'
        ? 'PENDING'
        : ach.verificationStatus

    const updated = await tx.achievement.updateMany({
      where: {
        institutionId: input.principal.institutionId,
        id: ach.id,
        version: input.expectedVersion,
      },
      data: {
        documentUrls: nextDocumentUrls,
        verificationStatus: nextVerificationStatus,
        ...(nextVerificationStatus === 'PENDING' && ach.verificationStatus !== 'PENDING'
          ? { verifiedAt: null, verifiedByUserId: null, rejectionReason: null }
          : {}),
        version: { increment: 1 },
      },
    })
    if (updated.count !== 1) {
      throw new ClientError('Achievement changed concurrently. Please refresh and retry.', 409)
    }

    await tx.achievementEvidenceAuditLog.create({
      data: {
        institutionId: input.principal.institutionId,
        achievementId: ach.id,
        evidenceId: created.id,
        documentId: doc.id,
        action: existingActiveCert ? 'CERT_REPLACED' : 'CERT_ATTACHED',
        actorUserId: input.principal.userId,
        metadata: {
          previousEvidenceId: existingActiveCert?.id ?? null,
          previousStatus: ach.verificationStatus,
          nextStatus: nextVerificationStatus,
          isResubmission: Boolean(input.isResubmission),
        },
      },
    })

    return {
      evidenceId: created.id,
      version: input.expectedVersion + 1,
      verificationStatus: nextVerificationStatus,
      replaced: Boolean(existingActiveCert),
    }
  })
}

export async function addAchievementEventPhoto(input: {
  principal: AuthenticatedPrincipal
  achievementId: string
  documentId: string
  caption?: string | null
  isCover?: boolean
  expectedVersion: number
}) {
  if (!(await hasAchievementEvidenceSchema())) {
    throw new ClientError('Achievement evidence schema is not yet enabled.', 503)
  }
  const perm = input.principal.permissions.includes('achievement:edit_own')
    ? 'achievement:edit_own'
    : 'student_profile:edit_own'
  requirePermission(input.principal, perm)

  const doc = await validateEvidenceDocumentForOwner({
    institutionId: input.principal.institutionId,
    ownerUserId: input.principal.userId,
    documentId: input.documentId,
    evidenceType: 'EVENT_PHOTO',
  })

  return prisma.$transaction(async (tx) => {
    const lockKey = `attainly:ach:${input.principal.institutionId}:${input.achievementId}`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`

    const ach = await tx.achievement.findFirst({
      where: {
        institutionId: input.principal.institutionId,
        id: input.achievementId,
        studentProfile: { userId: input.principal.userId },
      },
      select: { id: true, version: true },
    })
    if (!ach) {
      throw new ClientError('Achievement not found.', 404)
    }
    if (ach.version !== input.expectedVersion) {
      throw new ClientError(
        'This achievement was modified in another session. Refresh and try again.',
        409,
      )
    }

    const activePhotos = await tx.achievementEvidence.findMany({
      where: {
        institutionId: input.principal.institutionId,
        achievementId: ach.id,
        evidenceType: 'EVENT_PHOTO',
        archivedAt: null,
      },
      select: { id: true, documentId: true, displayOrder: true, isCover: true },
      orderBy: { displayOrder: 'asc' },
    })

    if (activePhotos.some((p) => p.documentId === doc.id)) {
      throw new ClientError('This photograph is already attached to this achievement.', 409)
    }
    if (activePhotos.length >= ACHIEVEMENT_MAX_EVENT_PHOTOS) {
      throw new ClientError(
        `Maximum of ${ACHIEVEMENT_MAX_EVENT_PHOTOS} event photographs allowed per achievement.`,
        422,
      )
    }

    const nextOrder =
      activePhotos.length === 0 ? 0 : Math.max(...activePhotos.map((p) => p.displayOrder)) + 1

    const wantsCover = Boolean(input.isCover)
    if (wantsCover) {
      await tx.achievementEvidence.updateMany({
        where: {
          institutionId: input.principal.institutionId,
          achievementId: ach.id,
          isCover: true,
          archivedAt: null,
        },
        data: { isCover: false },
      })
    }

    const created = await tx.achievementEvidence.create({
      data: {
        institutionId: input.principal.institutionId,
        achievementId: ach.id,
        documentId: doc.id,
        evidenceType: 'EVENT_PHOTO',
        displayOrder: nextOrder,
        isCover: wantsCover,
        caption: input.caption?.trim().slice(0, 240) || null,
      },
      select: { id: true, displayOrder: true, isCover: true },
    })

    // Increment parent achievement version atomically so stale reviewer decisions cannot slip past
    const bumped = await tx.achievement.updateMany({
      where: {
        institutionId: input.principal.institutionId,
        id: ach.id,
        version: input.expectedVersion,
      },
      data: { version: { increment: 1 } },
    })
    if (bumped.count !== 1) {
      throw new ClientError('This achievement was modified or reviewed in another session. Refresh and try again.', 409)
    }

    await tx.achievementEvidenceAuditLog.create({
      data: {
        institutionId: input.principal.institutionId,
        achievementId: ach.id,
        evidenceId: created.id,
        documentId: doc.id,
        action: 'PHOTO_ADDED',
        actorUserId: input.principal.userId,
        metadata: { displayOrder: created.displayOrder, isCover: created.isCover },
      },
    })

    return created
  })
}

export async function removeAchievementEventPhoto(input: {
  principal: AuthenticatedPrincipal
  achievementId: string
  evidenceId: string
  expectedVersion: number
}) {
  if (!(await hasAchievementEvidenceSchema())) {
    throw new ClientError('Achievement evidence schema is not yet enabled.', 503)
  }
  const perm = input.principal.permissions.includes('achievement:edit_own')
    ? 'achievement:edit_own'
    : 'student_profile:edit_own'
  requirePermission(input.principal, perm)

  return prisma.$transaction(async (tx) => {
    const lockKey = `attainly:ach:${input.principal.institutionId}:${input.achievementId}`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`

    const ach = await tx.achievement.findFirst({
      where: {
        institutionId: input.principal.institutionId,
        id: input.achievementId,
        studentProfile: { userId: input.principal.userId },
      },
      select: { id: true, version: true },
    })
    if (!ach) throw new ClientError('Achievement not found.', 404)
    if (ach.version !== input.expectedVersion) {
      throw new ClientError(
        'This achievement was modified in another session. Refresh and try again.',
        409,
      )
    }

    const ev = await tx.achievementEvidence.findFirst({
      where: {
        institutionId: input.principal.institutionId,
        id: input.evidenceId,
        achievementId: input.achievementId,
        evidenceType: 'EVENT_PHOTO',
        archivedAt: null,
        achievement: { studentProfile: { userId: input.principal.userId } },
      },
      select: { id: true, documentId: true },
    })
    if (!ev) throw new ClientError('Event photograph not found.', 404)

    await tx.achievementEvidence.update({
      where: { institutionId_id: { institutionId: input.principal.institutionId, id: ev.id } },
      data: { archivedAt: new Date(), isCover: false },
      select: { id: true },
    })

    // Increment parent achievement version atomically so stale reviewer decisions cannot slip past
    const bumped = await tx.achievement.updateMany({
      where: {
        institutionId: input.principal.institutionId,
        id: input.achievementId,
        version: input.expectedVersion,
      },
      data: { version: { increment: 1 } },
    })
    if (bumped.count !== 1) {
      throw new ClientError('This achievement was modified or reviewed in another session. Refresh and try again.', 409)
    }

    await tx.achievementEvidenceAuditLog.create({
      data: {
        institutionId: input.principal.institutionId,
        achievementId: input.achievementId,
        evidenceId: ev.id,
        documentId: ev.documentId,
        action: 'PHOTO_REMOVED',
        actorUserId: input.principal.userId,
        metadata: {},
      },
    })

    return { removed: true, version: ach.version + 1 }
  })
}

export async function updateAchievementEventPhoto(input: {
  principal: AuthenticatedPrincipal
  achievementId: string
  evidenceId: string
  caption?: string | null
  isCover?: boolean
  displayOrder?: number
  expectedVersion: number
}) {
  if (!(await hasAchievementEvidenceSchema())) {
    throw new ClientError('Achievement evidence schema is not yet enabled.', 503)
  }
  const perm = input.principal.permissions.includes('achievement:edit_own')
    ? 'achievement:edit_own'
    : 'student_profile:edit_own'
  requirePermission(input.principal, perm)

  return prisma.$transaction(async (tx) => {
    const lockKey = `attainly:ach:${input.principal.institutionId}:${input.achievementId}`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`

    const ach = await tx.achievement.findFirst({
      where: {
        institutionId: input.principal.institutionId,
        id: input.achievementId,
        studentProfile: { userId: input.principal.userId },
      },
      select: { id: true, version: true },
    })
    if (!ach) throw new ClientError('Achievement not found.', 404)
    if (ach.version !== input.expectedVersion) {
      throw new ClientError(
        'This achievement was modified in another session. Refresh and try again.',
        409,
      )
    }

    const ev = await tx.achievementEvidence.findFirst({
      where: {
        institutionId: input.principal.institutionId,
        id: input.evidenceId,
        achievementId: ach.id,
        evidenceType: 'EVENT_PHOTO',
        archivedAt: null,
      },
      select: { id: true, documentId: true },
    })
    if (!ev) throw new ClientError('Event photograph not found.', 404)

    if (input.isCover === true) {
      await tx.achievementEvidence.updateMany({
        where: {
          institutionId: input.principal.institutionId,
          achievementId: ach.id,
          isCover: true,
          archivedAt: null,
        },
        data: { isCover: false },
      })
    }

    const updatedEv = await tx.achievementEvidence.update({
      where: { institutionId_id: { institutionId: input.principal.institutionId, id: ev.id } },
      data: {
        ...(input.caption !== undefined ? { caption: input.caption?.trim().slice(0, 240) || null } : {}),
        ...(input.isCover !== undefined ? { isCover: input.isCover } : {}),
        ...(input.displayOrder !== undefined ? { displayOrder: input.displayOrder } : {}),
      },
      select: { id: true, displayOrder: true, isCover: true, caption: true },
    })

    const bumped = await tx.achievement.updateMany({
      where: {
        institutionId: input.principal.institutionId,
        id: ach.id,
        version: input.expectedVersion,
      },
      data: { version: { increment: 1 } },
    })
    if (bumped.count !== 1) {
      throw new ClientError('Achievement changed concurrently. Refresh and try again.', 409)
    }

    return { ...updatedEv, version: input.expectedVersion + 1 }
  })
}

export async function saveAchievementDraftService(
  principal: AuthenticatedPrincipal,
  rawInput: unknown,
) {
  if (!(await hasAchievementEvidenceSchema())) {
    throw new ClientError('Achievement drafts are not yet enabled in this environment.', 503)
  }
  requirePermission(principal, 'achievement:create_own')
  const data = saveAchievementDraftSchema.parse(rawInput)

  const profile = await prisma.studentProfile.findUnique({
    where: {
      institutionId_userId: {
        institutionId: principal.institutionId,
        userId: principal.userId,
      },
    },
    select: { id: true },
  })
  if (!profile) throw new ClientError('Student profile not found.', 404)

  // Validate any attached document references belong to this student and pass MIME/scan rules.
  if (data.primaryCertificateDocumentId) {
    await validateEvidenceDocumentForOwner({
      institutionId: principal.institutionId,
      ownerUserId: principal.userId,
      documentId: data.primaryCertificateDocumentId,
      evidenceType: 'CERTIFICATE',
    })
  }

  const seenPhotoIds = new Set<string>()
  let coverCount = 0
  for (const p of data.eventPhotos) {
    if (seenPhotoIds.has(p.documentId)) {
      throw new ClientError('Duplicate event photograph in draft.', 422)
    }
    seenPhotoIds.add(p.documentId)
    if (p.isCover) coverCount++
    if (coverCount > 1) {
      throw new ClientError('Only one event photograph can be marked as cover.', 422)
    }
    await validateEvidenceDocumentForOwner({
      institutionId: principal.institutionId,
      ownerUserId: principal.userId,
      documentId: p.documentId,
      evidenceType: 'EVENT_PHOTO',
    })
  }

  const now = new Date()
  if (data.draftId) {
    if (data.expectedVersion === undefined) {
      throw new ClientError('Draft version is required to update an existing draft. Refresh and try again.', 422)
    }
    const updated = await prisma.achievementDraft.updateMany({
      where: {
        institutionId: principal.institutionId,
        id: data.draftId,
        studentProfileId: profile.id,
        workflowState: 'DRAFT',
        version: data.expectedVersion,
      },
      data: {
        title: data.title,
        category: data.category,
        categoryCode: data.categoryCode ?? null,
        subcategory: data.subcategory ?? null,
        status: data.status,
        participationLevel: data.participationLevel ?? null,
        teamType: data.teamType ?? null,
        teamName: data.teamName ?? null,
        result: data.result ?? null,
        organizer: data.organizer ?? null,
        role: data.role ?? null,
        description: data.description ?? null,
        awardedAt: data.awardedAt ?? null,
        primaryCertificateDocumentId: data.primaryCertificateDocumentId ?? null,
        eventPhotosJson: data.eventPhotos as unknown as object,
        supportingDocsJson: data.supportingDocumentIds as unknown as object,
        version: { increment: 1 },
        lastSavedAt: now,
      },
    })
    if (updated.count !== 1) {
      throw new ClientError('Draft not found or modified in another tab. Refresh and try again.', 409)
    }
    return prisma.achievementDraft.findUniqueOrThrow({
      where: { institutionId_id: { institutionId: principal.institutionId, id: data.draftId } },
    })
  }

  const createData = {
    ...(data.clientDraftId ? { id: data.clientDraftId } : {}),
    institutionId: principal.institutionId,
    studentProfileId: profile.id,
    targetAchievementId: data.targetAchievementId ?? null,
    title: data.title,
    category: data.category,
    categoryCode: data.categoryCode ?? null,
    subcategory: data.subcategory ?? null,
    status: data.status,
    participationLevel: data.participationLevel ?? null,
    teamType: data.teamType ?? null,
    teamName: data.teamName ?? null,
    result: data.result ?? null,
    organizer: data.organizer ?? null,
    role: data.role ?? null,
    description: data.description ?? null,
    awardedAt: data.awardedAt ?? null,
    primaryCertificateDocumentId: data.primaryCertificateDocumentId ?? null,
    eventPhotosJson: data.eventPhotos as unknown as object,
    supportingDocsJson: data.supportingDocumentIds as unknown as object,
    workflowState: 'DRAFT',
    lastSavedAt: now,
  }

  if (data.clientDraftId) {
    // Idempotent create: prevent duplicate drafts on timeout-after-commit or repeated clicks
    const existing = await prisma.achievementDraft.findUnique({
      where: {
        institutionId_id: {
          institutionId: principal.institutionId,
          id: data.clientDraftId,
        },
      },
    })
    if (existing) {
      if (existing.studentProfileId !== profile.id) {
        throw new ClientError('Draft identifier conflicts with another record.', 409)
      }
      if (existing.workflowState !== 'DRAFT') {
        throw new ClientError(
          'This achievement draft has already been submitted or discarded. Reload Achievements to continue.',
          409,
        )
      }
      return existing
    }
    try {
      return await prisma.achievementDraft.create({ data: createData })
    } catch (err) {
      const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : ''
      if (code === 'P2002') {
        const raced = await prisma.achievementDraft.findUnique({
          where: {
            institutionId_id: {
              institutionId: principal.institutionId,
              id: data.clientDraftId,
            },
          },
        })
        if (raced && raced.studentProfileId === profile.id && raced.workflowState === 'DRAFT') {
          return raced
        }
        throw new ClientError('Draft identifier conflicts with an existing record.', 409)
      }
      throw err
    }
  }

  return prisma.achievementDraft.create({ data: createData })
}

export async function getOwnAchievementDraftByIdService(
  principal: AuthenticatedPrincipal,
  draftId: string,
) {
  if (!(await hasAchievementEvidenceSchema())) {
    throw new ClientError('Achievement drafts are not yet enabled.', 503)
  }
  requirePermission(principal, 'achievement:read_own')
  const draft = await prisma.achievementDraft.findFirst({
    where: {
      institutionId: principal.institutionId,
      id: draftId,
      studentProfile: { userId: principal.userId },
      workflowState: 'DRAFT',
    },
  })
  if (!draft) {
    throw new ClientError('Draft not found or no longer active.', 404)
  }

  const rawPhotos = Array.isArray(draft.eventPhotosJson) ? draft.eventPhotosJson : []
  const parsedPhotos = z.array(draftEventPhotoSchema).safeParse(rawPhotos)
  const photoSpecs = parsedPhotos.success ? parsedPhotos.data : []

  const docIds = [
    ...(draft.primaryCertificateDocumentId ? [draft.primaryCertificateDocumentId] : []),
    ...photoSpecs.map((p) => p.documentId),
  ]
  const docs =
    docIds.length > 0
      ? await prisma.document.findMany({
          where: {
            institutionId: principal.institutionId,
            ownerUserId: principal.userId,
            id: { in: docIds },
          },
          select: {
            id: true,
            pathname: true,
            originalFilename: true,
            mimeType: true,
            sizeBytes: true,
            scanStatus: true,
          },
        })
      : []
  const docById = new Map(docs.map((d) => [d.id, d]))

  const primaryCertificate = draft.primaryCertificateDocumentId
    ? docById.get(draft.primaryCertificateDocumentId) ?? null
    : null
  const eventPhotos = photoSpecs
    .sort((a, b) => a.displayOrder - b.displayOrder)
    .map((p, idx) => {
      const d = docById.get(p.documentId)
      if (!d) return null
      return {
        documentId: d.id,
        pathname: d.pathname,
        originalFilename: d.originalFilename,
        mimeType: d.mimeType,
        sizeBytes: d.sizeBytes,
        displayOrder: idx,
        isCover: Boolean(p.isCover),
        caption: p.caption ?? '',
      }
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))

  return {
    id: draft.id,
    title: draft.title,
    category: draft.category,
    categoryCode: draft.categoryCode,
    subcategory: draft.subcategory,
    status: draft.status,
    participationLevel: draft.participationLevel,
    teamType: draft.teamType,
    teamName: draft.teamName,
    result: draft.result,
    organizer: draft.organizer,
    role: draft.role,
    description: draft.description,
    awardedAt: draft.awardedAt ? draft.awardedAt.toISOString().slice(0, 10) : '',
    version: draft.version,
    lastSavedAt: draft.lastSavedAt.toISOString(),
    primaryCertificate,
    eventPhotos,
  }
}

export async function listOwnAchievementDraftsService(principal: AuthenticatedPrincipal) {
  if (!(await hasAchievementEvidenceSchema())) return []
  requirePermission(principal, 'achievement:read_own')
  return prisma.achievementDraft.findMany({
    where: {
      institutionId: principal.institutionId,
      studentProfile: { userId: principal.userId },
      workflowState: 'DRAFT',
    },
    orderBy: { lastSavedAt: 'desc' },
    take: 25,
  })
}

export async function discardAchievementDraftService(
  principal: AuthenticatedPrincipal,
  draftId: string,
  expectedVersion: number,
) {
  if (!(await hasAchievementEvidenceSchema())) {
    throw new ClientError('Achievement drafts are not yet enabled.', 503)
  }
  requirePermission(principal, 'achievement:create_own')
  const updated = await prisma.achievementDraft.updateMany({
    where: {
      institutionId: principal.institutionId,
      id: draftId,
      studentProfile: { userId: principal.userId },
      workflowState: 'DRAFT',
      version: expectedVersion,
    },
    data: { workflowState: 'DISCARDED', version: { increment: 1 } },
  })
  if (updated.count !== 1) {
    throw new ClientError('Draft not found, already submitted, or modified in another session.', 409)
  }
  return { discarded: true }
}

/**
 * Idempotently submits a valid achievement draft:
 * - Requires title, organizer, awardedAt, valid category, and ONE valid primary certificate.
 * - Creates exactly one Achievement + AchievementEvidence rows inside a single transaction.
 * - Prevents duplicate submissions on retries using atomic workflowState check.
 */
export async function submitAchievementDraftService(
  principal: AuthenticatedPrincipal,
  draftId: string,
  expectedVersion: number,
) {
  if (!(await hasAchievementEvidenceSchema())) {
    throw new ClientError('Achievement evidence schema is not yet enabled.', 503)
  }
  requirePermission(principal, 'achievement:create_own')

  const profile = await prisma.studentProfile.findUnique({
    where: {
      institutionId_userId: {
        institutionId: principal.institutionId,
        userId: principal.userId,
      },
    },
    select: { id: true, departmentId: true, courseId: true },
  })
  if (!profile) throw new ClientError('Student profile not found.', 404)

  // Read draft before transaction to validate external document & taxonomy rules
  const preDraft = await prisma.achievementDraft.findFirst({
    where: {
      institutionId: principal.institutionId,
      id: draftId,
      studentProfileId: profile.id,
    },
  })
  if (!preDraft) throw new ClientError('Draft not found.', 404)
  if (preDraft.workflowState === 'SUBMITTED' && preDraft.submittedAchievementId) {
    return {
      achievementId: preDraft.submittedAchievementId,
      alreadySubmitted: true,
    }
  }
  if (preDraft.workflowState !== 'DRAFT') {
    throw new ClientError('This draft has been discarded.', 409)
  }
  if (!preDraft.title.trim()) {
    throw new ClientError('Achievement title is required before submission.', 422)
  }
  if (!preDraft.organizer?.trim()) {
    throw new ClientError('Organizer is required before submission.', 422)
  }
  if (!preDraft.awardedAt) {
    throw new ClientError('Achievement date is required before submission.', 422)
  }
  if (!preDraft.primaryCertificateDocumentId) {
    throw new ClientError('A valid primary certificate is required before submitting an external achievement.', 422)
  }

  let resolvedCategory = preDraft.category as 'TECHNICAL' | 'NON_TECHNICAL' | 'SPORTS' | 'CULTURAL'
  let resolvedCategoryCode = preDraft.categoryCode
  let resolvedSubcategory = preDraft.subcategory?.trim() || null
  if (preDraft.categoryCode?.trim()) {
    const norm = await normalizeAchievementCategorySelection(
      principal.institutionId,
      preDraft.categoryCode.trim(),
      preDraft.subcategory,
    )
    if (!norm.valid) {
      throw new ClientError(norm.reason ?? 'Invalid achievement category selection.', 400)
    }
    resolvedCategoryCode = norm.categoryCode
    resolvedSubcategory = norm.subcategory
    resolvedCategory = mapConfigToLegacyCategory(resolvedCategoryCode)
  }

  const certDoc = await validateEvidenceDocumentForOwner({
    institutionId: principal.institutionId,
    ownerUserId: principal.userId,
    documentId: preDraft.primaryCertificateDocumentId,
    evidenceType: 'CERTIFICATE',
  })

  const rawPhotos = Array.isArray(preDraft.eventPhotosJson) ? preDraft.eventPhotosJson : []
  const photos = z.array(draftEventPhotoSchema).max(ACHIEVEMENT_MAX_EVENT_PHOTOS).parse(rawPhotos)
  const photoDocs: Array<{
    spec: z.infer<typeof draftEventPhotoSchema>
    doc: Awaited<ReturnType<typeof validateEvidenceDocumentForOwner>>
  }> = []
  for (const p of photos) {
    const d = await validateEvidenceDocumentForOwner({
      institutionId: principal.institutionId,
      ownerUserId: principal.userId,
      documentId: p.documentId,
      evidenceType: 'EVENT_PHOTO',
    })
    photoDocs.push({ spec: p, doc: d })
  }

  const result = await prisma.$transaction(async (tx) => {
    const lockKey = `attainly:draft:${principal.institutionId}:${draftId}`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`

    const lockedDraft = await tx.achievementDraft.findUnique({
      where: { institutionId_id: { institutionId: principal.institutionId, id: draftId } },
    })
    if (!lockedDraft) throw new ClientError('Draft not found.', 404)
    if (lockedDraft.workflowState === 'SUBMITTED' && lockedDraft.submittedAchievementId) {
      return { achievementId: lockedDraft.submittedAchievementId, alreadySubmitted: true }
    }
    if (lockedDraft.workflowState !== 'DRAFT') {
      throw new ClientError('This draft has been discarded.', 409)
    }
    if (lockedDraft.version !== expectedVersion) {
      throw new ClientError('Draft was modified in another session. Please review and resubmit.', 409)
    }
    if (lockedDraft.version !== preDraft.version) {
      throw new ClientError('Draft changed while validating submission. Please review and resubmit.', 409)
    }

    const createdAch = await tx.achievement.create({
      data: {
        institutionId: principal.institutionId,
        studentProfileId: profile.id,
        departmentId: profile.departmentId,
        courseId: profile.courseId,
        title: lockedDraft.title.trim(),
        category: resolvedCategory,
        categoryCode: resolvedCategoryCode,
        subcategory: resolvedSubcategory,
        status: lockedDraft.status === 'WINNER' ? 'WINNER' : 'PARTICIPATION',
        participationLevel: lockedDraft.participationLevel,
        teamType: lockedDraft.teamType,
        teamName: lockedDraft.teamName,
        result: lockedDraft.result,
        organizer: lockedDraft.organizer!.trim(),
        role: lockedDraft.role,
        description: lockedDraft.description,
        awardedAt: lockedDraft.awardedAt,
        documentUrls: [certDoc.pathname],
        verificationStatus: 'PENDING',
      },
      select: { id: true },
    })

    const certEvidence = await tx.achievementEvidence.create({
      data: {
        institutionId: principal.institutionId,
        achievementId: createdAch.id,
        documentId: certDoc.id,
        evidenceType: 'CERTIFICATE',
        displayOrder: 0,
        isCover: false,
      },
      select: { id: true },
    })

    for (let i = 0; i < photoDocs.length; i++) {
      const { spec, doc } = photoDocs[i]
      await tx.achievementEvidence.create({
        data: {
          institutionId: principal.institutionId,
          achievementId: createdAch.id,
          documentId: doc.id,
          evidenceType: 'EVENT_PHOTO',
          displayOrder: i,
          isCover: Boolean(spec.isCover),
          caption: spec.caption ?? null,
        },
        select: { id: true },
      })
    }

    const draftTransition = await tx.achievementDraft.updateMany({
      where: {
        institutionId: principal.institutionId,
        id: draftId,
        studentProfileId: profile.id,
        workflowState: 'DRAFT',
        version: expectedVersion,
      },
      data: {
        workflowState: 'SUBMITTED',
        submittedAchievementId: createdAch.id,
        version: { increment: 1 },
      },
    })
    if (draftTransition.count !== 1) {
      throw new ClientError('Draft was modified, submitted, or discarded in another session. Please refresh and retry.', 409)
    }

    await tx.achievementEvidenceAuditLog.create({
      data: {
        institutionId: principal.institutionId,
        achievementId: createdAch.id,
        evidenceId: certEvidence.id,
        documentId: certDoc.id,
        action: 'SUBMITTED',
        actorUserId: principal.userId,
        metadata: { draftId, photoCount: photoDocs.length },
      },
    })

    return { achievementId: createdAch.id, alreadySubmitted: false }
  })

  return result
}
