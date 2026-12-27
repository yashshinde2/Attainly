export const SUPPORTED_PUBLIC_VERIFICATION_RECORD_TYPES = [
  'STUDENT_ACHIEVEMENT',
  'STUDENT_CERTIFICATION',
  'FACULTY_RESEARCH_PAPER',
  'FACULTY_PATENT',
  'FACULTY_FDP',
  'FACULTY_CERTIFICATION',
  'FACULTY_CONTRIBUTION',
] as const

export type PublicVerificationRecordType =
  (typeof SUPPORTED_PUBLIC_VERIFICATION_RECORD_TYPES)[number]

/**
 * Extensible registry for future Sprint 8.4+ institutional admin records.
 * FacultyConsultancy is intentionally excluded (no dedicated public-disclosure consent flag).
 */
export const FUTURE_PUBLIC_VERIFICATION_RECORD_TYPES = [
  'ADMIN_EVENT',
  'ADMIN_ANNOUNCEMENT',
] as const

export type PublicVerificationStatus = 'ACTIVE' | 'DISABLED' | 'REVOKED'

export type PublicVerificationResolutionState =
  | 'VALID'
  | 'DISABLED'
  | 'REVOKED'
  | 'EXPIRED'
  | 'VERSION_CHANGED'
  | 'INELIGIBLE'
  | 'ACCOUNT_INACTIVE'
  | 'NOT_FOUND'

export type VerificationAuthorityKind =
  | 'ISSUED_BY_INSTITUTION'
  | 'VERIFIED_BY_INSTITUTION'
  | 'EXTERNALLY_ISSUED_VERIFIED'

export interface PublicCredentialProjection {
  verificationRef: string
  state: PublicVerificationResolutionState
  recordType: PublicVerificationRecordType
  recordTypeLabel: string
  authorityKind: VerificationAuthorityKind
  authorityLabel: string
  authorityExplanation: string
  title: string
  issuingOrganization: string | null
  categoryLabel: string | null
  statusBadge: string | null
  awardedAt: string | null
  verifiedAt: string | null
  recipientName: string | null
  recipientVerb?: string | null
  externalUrl?: string | null
  referenceNumber?: string | null
  description: string | null
  institutionName: string | null
  consentedAt: string
  expiresAt: string | null
}

export interface ShareVisibilityOptions {
  showRecipientName: boolean
  showDescription: boolean
  showInstitutionName: boolean
}

export interface OwnerShareRecordDTO {
  id: string
  recordType: PublicVerificationRecordType
  recordId: string
  sourceVersion: number
  publicToken: string
  publicUrl: string
  verificationRef: string
  status: PublicVerificationStatus
  showRecipientName: boolean
  showDescription: boolean
  showInstitutionName: boolean
  consentedAt: string
  revokedAt: string | null
  expiresAt: string | null
}

export interface SharePreviewDTO {
  eligible: boolean
  ineligibilityReason: string | null
  recordType: PublicVerificationRecordType
  recordId: string
  sourceVersion: number
  recordTypeLabel: string
  authorityKind: VerificationAuthorityKind
  authorityLabel: string
  authorityExplanation: string
  title: string
  issuingOrganization: string | null
  categoryLabel: string | null
  statusBadge: string | null
  awardedAt: string | null
  verifiedAt: string | null
  expiresAt?: string | null
  issuerCredentialId?: string | null
  recipientName: string | null
  recipientVerb?: string | null
  externalUrl?: string | null
  referenceNumber?: string | null
  description: string | null
  institutionName: string | null
}

export function isSupportedRecordType(value: string): value is PublicVerificationRecordType {
  return (SUPPORTED_PUBLIC_VERIFICATION_RECORD_TYPES as readonly string[]).includes(value)
}

export function isValidPublicTokenFormat(token: string): boolean {
  return /^[A-Za-z0-9_-]{22,128}$/.test(token)
}
