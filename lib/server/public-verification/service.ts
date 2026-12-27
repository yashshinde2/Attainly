import 'server-only'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { prisma } from '@/lib/server/db'
import { ClientError } from '@/lib/server/api-error'
import { requirePermission, type AuthenticatedPrincipal } from '@/lib/server/authorization'
import {
  isValidPublicTokenFormat,
  SUPPORTED_PUBLIC_VERIFICATION_RECORD_TYPES,
  type OwnerShareRecordDTO,
  type PublicCredentialProjection,
  type PublicVerificationRecordType,
  type PublicVerificationStatus,
  type SharePreviewDTO,
  type VerificationAuthorityKind,
} from '@/lib/public-verification/contracts'
import { buildPublicVerificationUrl } from './origin'

const recordTypeSchema = z.enum(SUPPORTED_PUBLIC_VERIFICATION_RECORD_TYPES)

export const enableShareSchema = z.object({
  recordType: recordTypeSchema,
  recordId: z.string().trim().min(1).max(120),
  consentAccepted: z.literal(true, {
    error: 'Explicit consent is required before enabling public sharing.',
  }),
  showRecipientName: z.boolean().default(true),
  showDescription: z.boolean().default(true),
  showInstitutionName: z.boolean().default(true),
})

export const previewShareSchema = z.object({
  recordType: recordTypeSchema,
  recordId: z.string().trim().min(1).max(120),
})

export const updateShareSchema = z.object({
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
  showRecipientName: z.boolean().optional(),
  showDescription: z.boolean().optional(),
  showInstitutionName: z.boolean().optional(),
})

export const revokeShareSchema = z.object({
  reason: z.string().trim().max(240).optional(),
})

interface AuthoritativeRecordData {
  ownerUserId: string
  ownerActive: boolean
  sourceVersion: number
  verificationStatus: string
  recordTypeLabel: string
  authorityKind: VerificationAuthorityKind
  authorityLabel: string
  authorityExplanation: string
  title: string
  issuingOrganization: string | null
  categoryLabel: string | null
  statusBadge: string | null
  awardedAt: Date | null
  verifiedAt: Date | null
  expiresAt?: Date | null
  issuerCredentialId?: string | null
  recipientName: string
  description: string | null
  institutionName: string
}

function generatePublicToken(): string {
  // 32 bytes = 256 bits of cryptographic entropy (URL-safe base64, 43 chars)
  return randomBytes(32).toString('base64url')
}

function generateVerificationRef(): string {
  // Human-readable non-sequential verification code
  const code = randomBytes(5).toString('hex').toUpperCase()
  return `ATT-VRF-${code}`
}

function toIsoDate(value: Date | null): string | null {
  if (!value || Number.isNaN(value.getTime())) return null
  return value.toISOString().slice(0, 10)
}

function formatCategoryLabel(raw: string | null | undefined): string | null {
  if (!raw) return null
  return raw
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
}

function truncateDescription(text: string | null | undefined): string | null {
  if (!text) return null
  const clean = text.trim()
  if (!clean) return null
  return clean.length > 500 ? `${clean.slice(0, 497)}…` : clean
}

function toOwnerDTO(row: {
  id: string
  recordType: string
  recordId: string
  sourceVersion: number
  publicToken: string
  verificationRef: string
  status: string
  showRecipientName: boolean
  showDescription: boolean
  showInstitutionName: boolean
  consentedAt: Date
  revokedAt: Date | null
  expiresAt: Date | null
}): OwnerShareRecordDTO {
  return {
    id: row.id,
    recordType: row.recordType as PublicVerificationRecordType,
    recordId: row.recordId,
    sourceVersion: row.sourceVersion,
    publicToken: row.publicToken,
    publicUrl: buildPublicVerificationUrl(row.publicToken),
    verificationRef: row.verificationRef,
    status: row.status as PublicVerificationStatus,
    showRecipientName: row.showRecipientName,
    showDescription: row.showDescription,
    showInstitutionName: row.showInstitutionName,
    consentedAt: row.consentedAt.toISOString(),
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
  }
}

/**
 * Explicit allowlisted loader — NEVER builds dynamic prisma[model] queries.
 * Returns only fields permitted for preview/public projection (never PRN, email, phone, address, DOB, or document paths).
 */
async function loadAuthoritativeRecord(params: {
  institutionId: string
  recordType: PublicVerificationRecordType
  recordId: string
  expectedOwnerUserId?: string
}): Promise<AuthoritativeRecordData | null> {
  switch (params.recordType) {
    case 'STUDENT_ACHIEVEMENT': {
      const ach = await prisma.achievement.findFirst({
        where: {
          institutionId: params.institutionId,
          id: params.recordId,
          ...(params.expectedOwnerUserId
            ? { studentProfile: { userId: params.expectedOwnerUserId } }
            : {}),
        },
        select: {
          title: true,
          category: true,
          categoryCode: true,
          status: true,
          participationLevel: true,
          result: true,
          organizer: true,
          description: true,
          awardedAt: true,
          sourceEventId: true,
          verificationStatus: true,
          verifiedAt: true,
          version: true,
          institution: { select: { name: true } },
          studentProfile: {
            select: {
              userId: true,
              user: { select: { firstName: true, lastName: true, isActive: true } },
            },
          },
        },
      })
      if (!ach) return null

      const isInstitutionalEvent = Boolean(ach.sourceEventId)
      return {
        ownerUserId: ach.studentProfile.userId,
        ownerActive: ach.studentProfile.user.isActive,
        sourceVersion: ach.version,
        verificationStatus: ach.verificationStatus,
        recordTypeLabel: 'Student Achievement',
        authorityKind: isInstitutionalEvent ? 'ISSUED_BY_INSTITUTION' : 'VERIFIED_BY_INSTITUTION',
        authorityLabel: isInstitutionalEvent
          ? 'Issued & Verified by Institution'
          : 'Verified by Institution',
        authorityExplanation: isInstitutionalEvent
          ? 'This achievement record was generated from an institutional event and verified by an authorized reviewer.'
          : 'This achievement was submitted with supporting evidence and verified by an authorized institutional reviewer. It was not originally issued by Attainly.',
        title: ach.title,
        issuingOrganization: ach.organizer ?? null,
        categoryLabel: formatCategoryLabel(ach.categoryCode || ach.category),
        statusBadge: ach.result || formatCategoryLabel(ach.participationLevel || ach.status),
        awardedAt: ach.awardedAt,
        verifiedAt: ach.verifiedAt,
        recipientName: `${ach.studentProfile.user.firstName} ${ach.studentProfile.user.lastName}`.trim(),
        description: truncateDescription(ach.description),
        institutionName: ach.institution.name,
      }
    }

    case 'STUDENT_CERTIFICATION': {
      const cert = await prisma.studentCertification.findFirst({
        where: {
          institutionId: params.institutionId,
          id: params.recordId,
          ...(params.expectedOwnerUserId
            ? { studentProfile: { userId: params.expectedOwnerUserId } }
            : {}),
        },
        select: {
          name: true,
          issuer: true,
          credentialId: true,
          duration: true,
          skillsEarned: true,
          issuedAt: true,
          expiresAt: true,
          verificationStatus: true,
          verifiedAt: true,
          version: true,
          institution: { select: { name: true } },
          studentProfile: {
            select: {
              userId: true,
              user: { select: { firstName: true, lastName: true, isActive: true } },
            },
          },
        },
      })
      if (!cert) return null

      const skillsSummary =
        cert.skillsEarned.length > 0 ? `Skills: ${cert.skillsEarned.slice(0, 8).join(', ')}` : null
      return {
        ownerUserId: cert.studentProfile.userId,
        ownerActive: cert.studentProfile.user.isActive,
        sourceVersion: cert.version,
        verificationStatus: cert.verificationStatus,
        recordTypeLabel: 'Student Certification',
        authorityKind: 'EXTERNALLY_ISSUED_VERIFIED',
        authorityLabel: 'Issued Externally · Verified by Institution',
        authorityExplanation:
          'This certification was issued by the external organization listed above and independently reviewed and verified by the institution. Attainly and the institution did not originally issue this credential.',
        title: cert.name,
        issuingOrganization: cert.issuer ?? null,
        categoryLabel: 'Certification',
        statusBadge: cert.duration ? `Duration: ${cert.duration}` : null,
        awardedAt: cert.issuedAt,
        verifiedAt: cert.verifiedAt,
        expiresAt: cert.expiresAt,
        issuerCredentialId: cert.credentialId ?? null,
        recipientName: `${cert.studentProfile.user.firstName} ${cert.studentProfile.user.lastName}`.trim(),
        description: truncateDescription(skillsSummary),
        institutionName: cert.institution.name,
      }
    }
  }
}

function getEligibilityReason(record: AuthoritativeRecordData): string | null {
  if (!record.ownerActive) return 'Account is inactive and cannot share records publicly.'
  if (record.verificationStatus === 'PENDING') {
    return 'Institutional verification is required before this record can be shared publicly.'
  }
  if (record.verificationStatus === 'REJECTED') {
    return 'Rejected records cannot be shared as publicly verified credentials.'
  }
  if (record.verificationStatus !== 'VERIFIED') {
    return 'Only institution-verified records are eligible for public verification links.'
  }
  return null
}

function requiredReadPermission(recordType: PublicVerificationRecordType): string {
  switch (recordType) {
    case 'STUDENT_ACHIEVEMENT':
      return 'achievement:read_own'
    case 'STUDENT_CERTIFICATION':
      return 'achievement:read_own'
  }
}

export async function previewPublicVerificationService(
  principal: AuthenticatedPrincipal,
  rawInput: unknown,
): Promise<SharePreviewDTO> {
  const data = previewShareSchema.parse(rawInput)
  requirePermission(principal, requiredReadPermission(data.recordType))

  const record = await loadAuthoritativeRecord({
    institutionId: principal.institutionId,
    recordType: data.recordType,
    recordId: data.recordId,
    expectedOwnerUserId: principal.userId,
  })
  if (!record) {
    throw new ClientError('Record not found or outside your ownership scope.', 404)
  }

  const ineligibilityReason = getEligibilityReason(record)
  return {
    eligible: ineligibilityReason === null,
    ineligibilityReason,
    recordType: data.recordType,
    recordId: data.recordId,
    sourceVersion: record.sourceVersion,
    recordTypeLabel: record.recordTypeLabel,
    authorityKind: record.authorityKind,
    authorityLabel: record.authorityLabel,
    authorityExplanation: record.authorityExplanation,
    title: record.title,
    issuingOrganization: record.issuingOrganization,
    categoryLabel: record.categoryLabel,
    statusBadge: record.statusBadge,
    awardedAt: toIsoDate(record.awardedAt),
    verifiedAt: toIsoDate(record.verifiedAt),
    expiresAt: toIsoDate(record.expiresAt ?? null),
    issuerCredentialId: record.issuerCredentialId ?? null,
    recipientName: record.recipientName,
    description: record.description,
    institutionName: record.institutionName,
  }
}

export async function getOwnPublicVerificationStateService(
  principal: AuthenticatedPrincipal,
  rawInput: unknown,
): Promise<{ preview: SharePreviewDTO; share: OwnerShareRecordDTO | null }> {
  const preview = await previewPublicVerificationService(principal, rawInput)
  const latest = await prisma.publicVerification.findFirst({
    where: {
      institutionId: principal.institutionId,
      ownerUserId: principal.userId,
      recordType: preview.recordType,
      recordId: preview.recordId,
      status: { in: ['ACTIVE', 'DISABLED'] },
    },
    orderBy: { createdAt: 'desc' },
  })
  return {
    preview,
    share: latest ? toOwnerDTO(latest) : null,
  }
}

export async function enablePublicVerificationService(
  principal: AuthenticatedPrincipal,
  rawInput: unknown,
): Promise<OwnerShareRecordDTO> {
  const data = enableShareSchema.parse(rawInput)
  requirePermission(principal, requiredReadPermission(data.recordType))

  const record = await loadAuthoritativeRecord({
    institutionId: principal.institutionId,
    recordType: data.recordType,
    recordId: data.recordId,
    expectedOwnerUserId: principal.userId,
  })
  if (!record) {
    throw new ClientError('Record not found or outside your ownership scope.', 404)
  }
  const reason = getEligibilityReason(record)
  if (reason) {
    throw new ClientError(reason, 422)
  }

  // Idempotent: if an ACTIVE link already exists for this exact record & version, return it
  const existing = await prisma.publicVerification.findFirst({
    where: {
      institutionId: principal.institutionId,
      ownerUserId: principal.userId,
      recordType: data.recordType,
      recordId: data.recordId,
      status: 'ACTIVE',
    },
  })
  if (existing && existing.sourceVersion === record.sourceVersion) {
    return toOwnerDTO(existing)
  }

  try {
    const created = await prisma.$transaction(async (tx) => {
      // If an older version's ACTIVE link exists, revoke it before issuing a fresh link
      if (existing && existing.sourceVersion !== record.sourceVersion) {
        await tx.publicVerification.updateMany({
          where: {
            institutionId: principal.institutionId,
            id: existing.id,
            status: 'ACTIVE',
          },
          data: {
            status: 'REVOKED',
            revokedAt: new Date(),
            revokedByUserId: principal.userId,
            revocationReason: 'Replaced after source record update.',
          },
        })
      }

      return tx.publicVerification.create({
        data: {
          institutionId: principal.institutionId,
          ownerUserId: principal.userId,
          recordType: data.recordType,
          recordId: data.recordId,
          sourceVersion: record.sourceVersion,
          publicToken: generatePublicToken(),
          verificationRef: generateVerificationRef(),
          status: 'ACTIVE',
          showRecipientName: data.showRecipientName,
          showDescription: data.showDescription,
          showInstitutionName: data.showInstitutionName,
          consentScope: 'PUBLIC_CREDENTIAL_SUMMARY',
          consentedAt: new Date(),
        },
      })
    })
    return toOwnerDTO(created)
  } catch (err) {
    // Handle concurrent creation race enforced by PostgreSQL partial unique index
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : ''
    if (code === 'P2002') {
      const winner = await prisma.publicVerification.findFirst({
        where: {
          institutionId: principal.institutionId,
          ownerUserId: principal.userId,
          recordType: data.recordType,
          recordId: data.recordId,
          status: 'ACTIVE',
        },
      })
      if (winner) return toOwnerDTO(winner)
    }
    throw err
  }
}

export async function updatePublicVerificationSettingsService(
  principal: AuthenticatedPrincipal,
  shareId: string,
  rawInput: unknown,
): Promise<OwnerShareRecordDTO> {
  const data = updateShareSchema.parse(rawInput)
  const existing = await prisma.publicVerification.findFirst({
    where: {
      institutionId: principal.institutionId,
      id: shareId,
      ownerUserId: principal.userId,
    },
  })
  if (!existing) {
    throw new ClientError('Verification link not found.', 404)
  }
  if (existing.status === 'REVOKED') {
    throw new ClientError(
      'Revoked links remain permanently revoked. Generate a replacement link to share again.',
      409,
    )
  }

  if (data.status === 'ACTIVE') {
    const record = await loadAuthoritativeRecord({
      institutionId: principal.institutionId,
      recordType: existing.recordType as PublicVerificationRecordType,
      recordId: existing.recordId,
      expectedOwnerUserId: principal.userId,
    })
    if (!record) throw new ClientError('Source record no longer exists.', 404)
    const reason = getEligibilityReason(record)
    if (reason) throw new ClientError(reason, 422)
    if (record.sourceVersion !== existing.sourceVersion) {
      throw new ClientError(
        'The source record changed since this link was created. Generate a replacement link.',
        409,
      )
    }
  }

  const updated = await prisma.publicVerification.update({
    where: { institutionId_id: { institutionId: principal.institutionId, id: existing.id } },
    data: {
      ...(data.status !== undefined ? { status: data.status } : {}),
      ...(data.showRecipientName !== undefined ? { showRecipientName: data.showRecipientName } : {}),
      ...(data.showDescription !== undefined ? { showDescription: data.showDescription } : {}),
      ...(data.showInstitutionName !== undefined ? { showInstitutionName: data.showInstitutionName } : {}),
    },
  })
  return toOwnerDTO(updated)
}

export async function revokePublicVerificationService(
  principal: AuthenticatedPrincipal,
  shareId: string,
  rawInput: unknown,
): Promise<OwnerShareRecordDTO> {
  const data = revokeShareSchema.parse(rawInput ?? {})
  const existing = await prisma.publicVerification.findFirst({
    where: {
      institutionId: principal.institutionId,
      id: shareId,
      ownerUserId: principal.userId,
    },
  })
  if (!existing) {
    throw new ClientError('Verification link not found.', 404)
  }
  if (existing.status === 'REVOKED') {
    return toOwnerDTO(existing)
  }

  const updated = await prisma.publicVerification.update({
    where: { institutionId_id: { institutionId: principal.institutionId, id: existing.id } },
    data: {
      status: 'REVOKED',
      revokedAt: new Date(),
      revokedByUserId: principal.userId,
      revocationReason: data.reason || 'Revoked by record owner.',
    },
  })
  return toOwnerDTO(updated)
}

export async function replacePublicVerificationLinkService(
  principal: AuthenticatedPrincipal,
  shareId: string,
): Promise<OwnerShareRecordDTO> {
  const existing = await prisma.publicVerification.findFirst({
    where: {
      institutionId: principal.institutionId,
      id: shareId,
      ownerUserId: principal.userId,
    },
  })
  if (!existing) {
    throw new ClientError('Verification link not found.', 404)
  }

  const record = await loadAuthoritativeRecord({
    institutionId: principal.institutionId,
    recordType: existing.recordType as PublicVerificationRecordType,
    recordId: existing.recordId,
    expectedOwnerUserId: principal.userId,
  })
  if (!record) throw new ClientError('Source record no longer exists.', 404)
  const reason = getEligibilityReason(record)
  if (reason) throw new ClientError(reason, 422)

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
        revocationReason: 'Replaced with a new verification link.',
      },
    })

    return tx.publicVerification.create({
      data: {
        institutionId: principal.institutionId,
        ownerUserId: principal.userId,
        recordType: existing.recordType,
        recordId: existing.recordId,
        sourceVersion: record.sourceVersion,
        publicToken: generatePublicToken(),
        verificationRef: generateVerificationRef(),
        status: 'ACTIVE',
        showRecipientName: existing.showRecipientName,
        showDescription: existing.showDescription,
        showInstitutionName: existing.showInstitutionName,
        consentScope: 'PUBLIC_CREDENTIAL_SUMMARY',
        consentedAt: new Date(),
      },
    })
  })
  return toOwnerDTO(created)
}

/**
 * Unauthenticated public resolver — STRICTLY returns allowlisted fields only.
 * Always checks live authoritative record state (never trusts stale cached verification flags).
 */
export async function resolvePublicVerificationByTokenService(
  publicToken: string,
): Promise<PublicCredentialProjection | { state: 'NOT_FOUND' }> {
  if (!isValidPublicTokenFormat(publicToken)) {
    return { state: 'NOT_FOUND' }
  }

  const share = await prisma.publicVerification.findUnique({
    where: { publicToken },
    select: {
      institutionId: true,
      ownerUserId: true,
      recordType: true,
      recordId: true,
      sourceVersion: true,
      verificationRef: true,
      status: true,
      showRecipientName: true,
      showDescription: true,
      showInstitutionName: true,
      consentedAt: true,
      expiresAt: true,
    },
  })
  if (!share) return { state: 'NOT_FOUND' }

  const baseInvalid = (
    state: PublicCredentialProjection['state'],
    recordTypeLabel = 'Credential',
  ): PublicCredentialProjection => ({
    verificationRef: share.verificationRef,
    state,
    recordType: share.recordType as PublicVerificationRecordType,
    recordTypeLabel,
    authorityKind: 'VERIFIED_BY_INSTITUTION',
    authorityLabel: 'Verification Unavailable',
    authorityExplanation: '',
    title: 'Credential Unavailable',
    issuingOrganization: null,
    categoryLabel: null,
    statusBadge: null,
    awardedAt: null,
    verifiedAt: null,
    recipientName: null,
    description: null,
    institutionName: null,
    consentedAt: share.consentedAt.toISOString(),
    expiresAt: share.expiresAt ? share.expiresAt.toISOString() : null,
  })

  if (share.status === 'REVOKED') return baseInvalid('REVOKED')
  if (share.status === 'DISABLED') return baseInvalid('DISABLED')
  if (share.expiresAt && share.expiresAt.getTime() <= Date.now()) {
    return baseInvalid('EXPIRED')
  }

  const record = await loadAuthoritativeRecord({
    institutionId: share.institutionId,
    recordType: share.recordType as PublicVerificationRecordType,
    recordId: share.recordId,
    expectedOwnerUserId: share.ownerUserId,
  })
  if (!record) return baseInvalid('NOT_FOUND')
  if (!record.ownerActive) return baseInvalid('ACCOUNT_INACTIVE', record.recordTypeLabel)
  if (record.verificationStatus !== 'VERIFIED') {
    return baseInvalid('INELIGIBLE', record.recordTypeLabel)
  }
  if (record.sourceVersion !== share.sourceVersion) {
    return baseInvalid('VERSION_CHANGED', record.recordTypeLabel)
  }

  return {
    verificationRef: share.verificationRef,
    state: 'VALID',
    recordType: share.recordType as PublicVerificationRecordType,
    recordTypeLabel: record.recordTypeLabel,
    authorityKind: record.authorityKind,
    authorityLabel: record.authorityLabel,
    authorityExplanation: record.authorityExplanation,
    title: record.title,
    issuingOrganization: record.issuingOrganization,
    categoryLabel: record.categoryLabel,
    statusBadge: record.statusBadge,
    awardedAt: toIsoDate(record.awardedAt),
    verifiedAt: toIsoDate(record.verifiedAt),
    recipientName: share.showRecipientName ? record.recipientName : null,
    description: share.showDescription ? record.description : null,
    institutionName: share.showInstitutionName ? record.institutionName : null,
    consentedAt: share.consentedAt.toISOString(),
    expiresAt: share.expiresAt ? share.expiresAt.toISOString() : null,
  }
}
