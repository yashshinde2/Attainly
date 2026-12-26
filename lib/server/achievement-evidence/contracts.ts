/**
 * Sprint 7.2 reusable contracts for future OCR extraction and LinkedIn sharing.
 * No AI models, OCR workers, or LinkedIn OAuth routes are implemented in this sprint.
 */

export type AchievementEvidenceType = 'CERTIFICATE' | 'EVENT_PHOTO' | 'SUPPORTING_DOCUMENT'

export type AchievementEvidenceStatusKind =
  | 'VALID_CERTIFICATE'
  | 'LEGACY_UNCLASSIFIED'
  | 'MISSING_CERTIFICATE'
  | 'PENDING_SCAN'
  | 'QUARANTINED'
  | 'EVENT_GENERATED_EXEMPT'

export interface OcrFieldSuggestion<T = string> {
  value: T | null
  confidence: number
  source: 'OCR' | 'METADATA' | 'MANUAL'
}

export interface FutureCertificateOcrRequest {
  institutionId: string
  documentId: string
  sha256: string
  mimeType: string
  requestedByUserId: string
}

export interface FutureCertificateOcrResult {
  documentId: string
  sha256: string
  suggestions: {
    title?: OcrFieldSuggestion
    organizer?: OcrFieldSuggestion
    awardedAt?: OcrFieldSuggestion
    categoryCode?: OcrFieldSuggestion
    result?: OcrFieldSuggestion
  }
  warnings: string[]
}

/**
 * Future LinkedIn sharing boundary:
 * - Verification evidence stays private by default.
 * - Event photographs are private by default.
 * - Certificate sharing is disabled by default.
 * - Explicit user selection, caption review, and confirmation are mandatory.
 */
export interface FutureLinkedInShareSelection {
  achievementId: string
  selectedEventPhotoEvidenceIds: string[]
  includeCertificate: false | boolean
  reviewedCaption: string
  confirmedByUser: boolean
}
