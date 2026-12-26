import 'server-only'

/**
 * Server-only feature flag for Sprint 7.2 Smart Achievement Evidence & Drafts.
 * Defaults to FALSE until the database migration is applied and explicitly activated.
 */
export function isAchievementEvidenceEnabled(): boolean {
  return process.env.ATTAINLY_ACHIEVEMENT_EVIDENCE_ENABLED === 'true'
}

export const ACHIEVEMENT_MAX_EVENT_PHOTOS = 5
export const ACHIEVEMENT_MAX_PRIMARY_CERTIFICATES = 1

export const ALLOWED_CERTIFICATE_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
])

export const ALLOWED_EVENT_PHOTO_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
])
