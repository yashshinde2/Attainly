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
import { computeEffectiveExpirationDate } from '@/lib/public-verification/policy'
import {
  ADMIN_REVOKED_SCOPE,
  evaluateInstitutionSharingPolicy,
  isRecordAdminRevocationLocked,
} from './policy-service'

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
  recipientVerb: string
  externalUrl?: string | null
  referenceNumber?: string | null
  description: string | null
  institutionName: string
  extraIneligibilityReason?: string | null
}

function normalizeDoiUrl(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const doi = trimmed.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')
  if (!/^10\.\d{4,9}\/[^\s]+$/.test(doi)) return null
  return `https://doi.org/${doi}`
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
        recipientVerb: 'Awarded to',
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
        recipientVerb: 'Completed by',
        description: truncateDescription(skillsSummary),
        institutionName: cert.institution.name,
      }
    }

    case 'FACULTY_RESEARCH_PAPER': {
      // Check canonical publications first (used by /faculty/research UI), supporting independent co-authors.
      const canonical = await prisma.canonicalPublication.findFirst({
        where: {
          institutionId: params.institutionId,
          id: params.recordId,
          ...(params.expectedOwnerUserId
            ? { contributors: { some: { facultyProfile: { userId: params.expectedOwnerUserId } } } }
            : {}),
        },
        select: {
          title: true,
          publicationType: true,
          journalOrConference: true,
          publisher: true,
          doi: true,
          publishedAt: true,
          verificationStatus: true,
          verifiedAt: true,
          version: true,
          institution: { select: { name: true } },
          contributors: {
            ...(params.expectedOwnerUserId
              ? { where: { facultyProfile: { userId: params.expectedOwnerUserId } } }
              : { orderBy: { authorOrder: 'asc' as const }, take: 1 }),
            select: {
              facultyProfile: {
                select: {
                  userId: true,
                  user: { select: { firstName: true, lastName: true, isActive: true } },
                },
              },
            },
          },
        },
      })
      if (canonical && canonical.contributors[0]) {
        const author = canonical.contributors[0].facultyProfile
        return {
          ownerUserId: author.userId,
          ownerActive: author.user.isActive,
          sourceVersion: canonical.version,
          verificationStatus: canonical.verificationStatus,
          recordTypeLabel: 'Research Publication',
          authorityKind: 'EXTERNALLY_ISSUED_VERIFIED',
          authorityLabel: 'Published Externally · Verified by Institution',
          authorityExplanation:
            'This publication record was reviewed and verified by an authorized institutional reviewer. Verify indexing or journal status directly with the publisher.',
          title: canonical.title,
          issuingOrganization: canonical.journalOrConference ?? canonical.publisher ?? null,
          categoryLabel: canonical.publicationType === 'CONFERENCE' ? 'Conference Publication' : 'Journal Publication',
          statusBadge: 'Verified Publication',
          awardedAt: canonical.publishedAt,
          verifiedAt: canonical.verifiedAt,
          recipientName: `${author.user.firstName} ${author.user.lastName}`.trim(),
          recipientVerb: 'Authored by',
          externalUrl: normalizeDoiUrl(canonical.doi),
          referenceNumber: canonical.doi?.trim() || null,
          description: null,
          institutionName: canonical.institution.name,
        }
      }

      const paper = await prisma.facultyResearchPaper.findFirst({
        where: {
          institutionId: params.institutionId,
          id: params.recordId,
          ...(params.expectedOwnerUserId
            ? { facultyProfile: { userId: params.expectedOwnerUserId } }
            : {}),
        },
        select: {
          title: true,
          publication: true,
          doi: true,
          publishedAt: true,
          verificationStatus: true,
          verifiedAt: true,
          version: true,
          institution: { select: { name: true } },
          facultyProfile: {
            select: {
              userId: true,
              user: { select: { firstName: true, lastName: true, isActive: true } },
            },
          },
        },
      })
      if (!paper) return null
      return {
        ownerUserId: paper.facultyProfile.userId,
        ownerActive: paper.facultyProfile.user.isActive,
        sourceVersion: paper.version,
        verificationStatus: paper.verificationStatus,
        recordTypeLabel: 'Research Publication',
        authorityKind: 'EXTERNALLY_ISSUED_VERIFIED',
        authorityLabel: 'Published Externally · Verified by Institution',
        authorityExplanation:
          'This publication record was reviewed and verified by an authorized institutional reviewer. Verify indexing or journal status directly with the publisher.',
        title: paper.title,
        issuingOrganization: paper.publication ?? null,
        categoryLabel: 'Research Publication',
        statusBadge: 'Verified Publication',
        awardedAt: paper.publishedAt,
        verifiedAt: paper.verifiedAt,
        recipientName: `${paper.facultyProfile.user.firstName} ${paper.facultyProfile.user.lastName}`.trim(),
        recipientVerb: 'Authored by',
        externalUrl: normalizeDoiUrl(paper.doi),
        referenceNumber: paper.doi?.trim() || null,
        description: null,
        institutionName: paper.institution.name,
      }
    }

    case 'FACULTY_PATENT': {
      const patent = await prisma.facultyPatent.findFirst({
        where: {
          institutionId: params.institutionId,
          id: params.recordId,
          ...(params.expectedOwnerUserId
            ? { facultyProfile: { userId: params.expectedOwnerUserId } }
            : {}),
        },
        select: {
          title: true,
          patentNumber: true,
          status: true,
          filedAt: true,
          verificationStatus: true,
          verifiedAt: true,
          version: true,
          institution: { select: { name: true } },
          facultyProfile: {
            select: {
              userId: true,
              user: { select: { firstName: true, lastName: true, isActive: true } },
            },
          },
        },
      })
      if (!patent) return null
      const normStatus = (patent.status ?? '').trim().toUpperCase()
      const isGranted = normStatus === 'GRANTED'
      const isPublished = normStatus === 'PUBLISHED'
      const discloseable = isGranted || isPublished
      return {
        ownerUserId: patent.facultyProfile.userId,
        ownerActive: patent.facultyProfile.user.isActive,
        sourceVersion: patent.version,
        verificationStatus: patent.verificationStatus,
        recordTypeLabel: isGranted ? 'Granted Patent' : isPublished ? 'Published Patent' : 'Patent Application',
        authorityKind: 'EXTERNALLY_ISSUED_VERIFIED',
        authorityLabel: isGranted
          ? 'Granted Patent · Verified by Institution'
          : isPublished
            ? 'Published Patent · Verified by Institution'
            : 'Unpublished Patent Application',
        authorityExplanation:
          'Only published or granted patents may be shared publicly. Unpublished applications and confidential technical details remain private.',
        title: patent.title,
        issuingOrganization: null,
        categoryLabel: 'Patent',
        statusBadge: isGranted ? 'Granted' : isPublished ? 'Published' : 'Filed (Private)',
        awardedAt: patent.filedAt,
        verifiedAt: patent.verifiedAt,
        recipientName: `${patent.facultyProfile.user.firstName} ${patent.facultyProfile.user.lastName}`.trim(),
        recipientVerb: 'Invented by',
        referenceNumber: discloseable ? patent.patentNumber?.trim() || null : null,
        description: null,
        institutionName: patent.institution.name,
        extraIneligibilityReason: discloseable
          ? null
          : 'Unpublished patent applications (Filed) remain private by default and cannot be shared publicly.',
      }
    }

    case 'FACULTY_FDP': {
      const fdp = await prisma.facultyDevelopmentProgram.findFirst({
        where: {
          institutionId: params.institutionId,
          id: params.recordId,
          ...(params.expectedOwnerUserId
            ? { facultyProfile: { userId: params.expectedOwnerUserId } }
            : {}),
        },
        select: {
          programType: true,
          title: true,
          organizer: true,
          mode: true,
          durationDays: true,
          startDate: true,
          endDate: true,
          verificationStatus: true,
          verifiedAt: true,
          version: true,
          institution: { select: { name: true } },
          facultyProfile: {
            select: {
              userId: true,
              user: { select: { firstName: true, lastName: true, isActive: true } },
            },
          },
        },
      })
      if (!fdp) return null
      const summaryParts = [
        fdp.durationDays ? `${fdp.durationDays} day${fdp.durationDays === 1 ? '' : 's'}` : null,
        fdp.mode ? formatCategoryLabel(fdp.mode) : null,
      ].filter(Boolean)
      return {
        ownerUserId: fdp.facultyProfile.userId,
        ownerActive: fdp.facultyProfile.user.isActive,
        sourceVersion: fdp.version,
        verificationStatus: fdp.verificationStatus,
        recordTypeLabel: formatCategoryLabel(fdp.programType) || 'Faculty Development Programme',
        authorityKind: 'EXTERNALLY_ISSUED_VERIFIED',
        authorityLabel: 'Completed · Verified by Institution',
        authorityExplanation:
          'This Faculty Development Programme completion record was reviewed and verified by an authorized institutional reviewer.',
        title: fdp.title,
        issuingOrganization: fdp.organizer,
        categoryLabel: formatCategoryLabel(fdp.programType) || 'FDP',
        statusBadge: summaryParts.length > 0 ? summaryParts.join(' · ') : 'Completed',
        awardedAt: fdp.endDate ?? fdp.startDate,
        verifiedAt: fdp.verifiedAt,
        recipientName: `${fdp.facultyProfile.user.firstName} ${fdp.facultyProfile.user.lastName}`.trim(),
        recipientVerb: 'Completed by',
        description: null,
        institutionName: fdp.institution.name,
      }
    }

    case 'FACULTY_CERTIFICATION': {
      const cert = await prisma.facultyCertification.findFirst({
        where: {
          institutionId: params.institutionId,
          id: params.recordId,
          ...(params.expectedOwnerUserId
            ? { facultyProfile: { userId: params.expectedOwnerUserId } }
            : {}),
        },
        select: {
          name: true,
          issuer: true,
          issuedAt: true,
          expiresAt: true,
          verificationStatus: true,
          verifiedAt: true,
          version: true,
          institution: { select: { name: true } },
          facultyProfile: {
            select: {
              userId: true,
              user: { select: { firstName: true, lastName: true, isActive: true } },
            },
          },
        },
      })
      if (!cert) return null
      return {
        ownerUserId: cert.facultyProfile.userId,
        ownerActive: cert.facultyProfile.user.isActive,
        sourceVersion: cert.version,
        verificationStatus: cert.verificationStatus,
        recordTypeLabel: 'Faculty Certification',
        authorityKind: 'EXTERNALLY_ISSUED_VERIFIED',
        authorityLabel: 'Issued Externally · Verified by Institution',
        authorityExplanation:
          'This professional certification was issued by the external organization listed above and verified by an authorized institutional reviewer.',
        title: cert.name,
        issuingOrganization: cert.issuer ?? null,
        categoryLabel: 'Certification',
        statusBadge: 'Verified Certification',
        awardedAt: cert.issuedAt,
        verifiedAt: cert.verifiedAt,
        expiresAt: cert.expiresAt,
        recipientName: `${cert.facultyProfile.user.firstName} ${cert.facultyProfile.user.lastName}`.trim(),
        recipientVerb: 'Completed by',
        description: null,
        institutionName: cert.institution.name,
      }
    }

    case 'FACULTY_CONTRIBUTION': {
      const contrib = await prisma.facultyContribution.findFirst({
        where: {
          institutionId: params.institutionId,
          id: params.recordId,
          ...(params.expectedOwnerUserId
            ? { facultyProfile: { userId: params.expectedOwnerUserId } }
            : {}),
        },
        select: {
          contributionType: true,
          title: true,
          organizationOrBody: true,
          role: true,
          startDate: true,
          endDate: true,
          description: true,
          verificationStatus: true,
          verifiedAt: true,
          version: true,
          institution: { select: { name: true } },
          facultyProfile: {
            select: {
              userId: true,
              user: { select: { firstName: true, lastName: true, isActive: true } },
            },
          },
        },
      })
      if (!contrib) return null
      return {
        ownerUserId: contrib.facultyProfile.userId,
        ownerActive: contrib.facultyProfile.user.isActive,
        sourceVersion: contrib.version,
        verificationStatus: contrib.verificationStatus,
        recordTypeLabel: 'Academic Contribution',
        authorityKind: 'VERIFIED_BY_INSTITUTION',
        authorityLabel: 'Verified by Institution',
        authorityExplanation:
          'This academic or institutional service contribution was reviewed and verified by an authorized institutional reviewer.',
        title: contrib.title,
        issuingOrganization: contrib.organizationOrBody ?? null,
        categoryLabel: formatCategoryLabel(contrib.contributionType),
        statusBadge: contrib.role || formatCategoryLabel(contrib.contributionType),
        awardedAt: contrib.endDate ?? contrib.startDate,
        verifiedAt: contrib.verifiedAt,
        recipientName: `${contrib.facultyProfile.user.firstName} ${contrib.facultyProfile.user.lastName}`.trim(),
        recipientVerb: 'Contributed by',
        description: truncateDescription(contrib.description),
        institutionName: contrib.institution.name,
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
  if (record.extraIneligibilityReason) {
    return record.extraIneligibilityReason
  }
  return null
}

function assertReadPermissionForType(
  principal: AuthenticatedPrincipal,
  recordType: PublicVerificationRecordType,
): void {
  if (recordType === 'STUDENT_ACHIEVEMENT' || recordType === 'STUDENT_CERTIFICATION') {
    requirePermission(principal, 'achievement:read_own')
    return
  }
  const hasAny =
    principal.permissions.includes('faculty_profile:read_own') ||
    principal.permissions.includes('faculty_research:read_own') ||
    principal.permissions.includes('faculty_fdp:read_own')
  if (!hasAny) {
    requirePermission(principal, 'faculty_profile:read_own')
  }
}

export async function previewPublicVerificationService(
  principal: AuthenticatedPrincipal,
  rawInput: unknown,
): Promise<SharePreviewDTO> {
  const data = previewShareSchema.parse(rawInput)
  assertReadPermissionForType(principal, data.recordType)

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
    recipientVerb: record.recipientVerb,
    externalUrl: record.externalUrl ?? null,
    referenceNumber: record.referenceNumber ?? null,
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
  assertReadPermissionForType(principal, data.recordType)

  const { policy, evaluation } = await evaluateInstitutionSharingPolicy(
    principal.institutionId,
    data.recordType,
  )
  if (!evaluation.allowed) {
    throw new ClientError(evaluation.reason || 'Public sharing is disabled by institutional policy.', 403)
  }
  if (await isRecordAdminRevocationLocked(principal.institutionId, data.recordType, data.recordId)) {
    throw new ClientError(
      'This link was revoked by an institution administrator. Contact your administrator before sharing again.',
      403,
    )
  }
  const expiresAt = computeEffectiveExpirationDate(policy)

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
          showInstitutionName: policy.showInstitutionName ? data.showInstitutionName : false,
          consentScope: 'PUBLIC_CREDENTIAL_SUMMARY',
          consentedAt: new Date(),
          expiresAt,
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
    const { evaluation } = await evaluateInstitutionSharingPolicy(
      principal.institutionId,
      existing.recordType,
    )
    if (!evaluation.allowed) {
      throw new ClientError(evaluation.reason || 'Public sharing is disabled by institutional policy.', 403)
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
  if (existing.consentScope === ADMIN_REVOKED_SCOPE) {
    throw new ClientError(
      'This link was revoked by an institution administrator and cannot be replaced by the owner.',
      403,
    )
  }
  const { policy, evaluation } = await evaluateInstitutionSharingPolicy(
    principal.institutionId,
    existing.recordType,
  )
  if (!evaluation.allowed) {
    throw new ClientError(evaluation.reason || 'Public sharing is disabled by institutional policy.', 403)
  }
  const expiresAt = computeEffectiveExpirationDate(policy)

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
        showInstitutionName: policy.showInstitutionName ? existing.showInstitutionName : false,
        consentScope: 'PUBLIC_CREDENTIAL_SUMMARY',
        consentedAt: new Date(),
        expiresAt,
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

  const { evaluation } = await evaluateInstitutionSharingPolicy(
    share.institutionId,
    share.recordType,
  )
  if (!evaluation.allowed) {
    return baseInvalid('DISABLED')
  }

  const record = await loadAuthoritativeRecord({
    institutionId: share.institutionId,
    recordType: share.recordType as PublicVerificationRecordType,
    recordId: share.recordId,
    expectedOwnerUserId: share.ownerUserId,
  })
  if (!record) return baseInvalid('NOT_FOUND')
  if (!record.ownerActive) return baseInvalid('ACCOUNT_INACTIVE', record.recordTypeLabel)
  if (record.verificationStatus !== 'VERIFIED' || record.extraIneligibilityReason) {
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
    recipientVerb: record.recipientVerb,
    externalUrl: record.externalUrl ?? null,
    referenceNumber: record.referenceNumber ?? null,
    description: share.showDescription ? record.description : null,
    institutionName:
      share.showInstitutionName && evaluation.showInstitutionName ? record.institutionName : null,
    consentedAt: share.consentedAt.toISOString(),
    expiresAt: share.expiresAt ? share.expiresAt.toISOString() : null,
  }
}
