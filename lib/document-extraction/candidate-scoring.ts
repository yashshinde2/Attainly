import type { ExtractedFieldState } from './types'

/**
 * Heuristic reliability score (0–100) for a single extracted candidate.
 * NOTE: This is a transparent deterministic heuristic score, NOT a
 * statistically calibrated probability.
 */
export interface CandidateScoringInput {
  field:
    | 'name'
    | 'issuer'
    | 'credentialId'
    | 'credentialUrl'
    | 'issuedAt'
    | 'expiresAt'
    | 'duration'
    | 'skillsEarned'
  source: string
  /** Region/line-level OCR confidence (0–100), preferred over docConfidence. */
  regionConfidence?: number
  /** Fallback document-level mean OCR confidence (0–100). */
  docConfidence?: number
  fromRasterOcr?: boolean
  hasConflict?: boolean
  multipleCandidates?: boolean
  formatValid?: boolean
  /** True when a direct issuer/label phrase was matched vs indirect organizer. */
  isDirectMatch?: boolean
  /** True when multiple independent strategies agreed on the same value. */
  hasStrategyAgreement?: boolean
  /** True when URL matches a known verification provider/domain structure. */
  isKnownVerificationProvider?: boolean
}

export interface CandidateScoreResult {
  score: number
  state: ExtractedFieldState
  reasons: string[]
}

const BASE_SOURCE_SCORES: Record<string, number> = {
  'label': 88,
  'label-issue': 88,
  'label-expiry': 88,
  'pdf-link': 82,
  'known-issuer': 86,
  'skill-banner': 86,
  'context': 78,
  'url': 78,
  'heading-subline': 68,
  'institution-keyword': 64,
  'layout-height': 58,
  'keyword': 56,
  'event-date': 52,
  'unlabelled-date': 46,
  'multiple-dates': 40,
  'ocr-label': 62,
  'ocr-url': 60,
  'qr-code': 74,
}

const AUTO_FILL_THRESHOLDS: Record<CandidateScoringInput['field'], number> = {
  name: 76,
  issuer: 76,
  credentialId: 84,
  credentialUrl: 80,
  issuedAt: 78,
  expiresAt: 80,
  duration: 76,
  skillsEarned: 76,
}

export function scoreExtractedCandidate(input: CandidateScoringInput): CandidateScoreResult {
  const reasons: string[] = []
  let score = BASE_SOURCE_SCORES[input.source] ?? 55

  const effectiveConfidence =
    typeof input.regionConfidence === 'number'
      ? input.regionConfidence
      : typeof input.docConfidence === 'number'
        ? input.docConfidence
        : undefined

  if (typeof effectiveConfidence === 'number') {
    const label = typeof input.regionConfidence === 'number' ? 'region-ocr' : 'doc-ocr'
    if (effectiveConfidence >= 90) {
      score += 8
      reasons.push(`high ${label} (${Math.round(effectiveConfidence)}%)`)
    } else if (effectiveConfidence >= 80) {
      score += 4
      reasons.push(`good ${label} (${Math.round(effectiveConfidence)}%)`)
    } else if (effectiveConfidence < 65) {
      score -= 18
      reasons.push(`low ${label} (${Math.round(effectiveConfidence)}%)`)
    } else if (effectiveConfidence < 74) {
      score -= 8
      reasons.push(`moderate ${label} (${Math.round(effectiveConfidence)}%)`)
    }
  }

  if (input.isDirectMatch) {
    score += 4
    reasons.push('direct contextual phrasing')
  }
  if (input.hasStrategyAgreement) {
    score += 6
    reasons.push('multiple strategies agree')
  }
  if (input.isKnownVerificationProvider) {
    score += 10
    reasons.push('known verification provider domain')
  }
  if (input.formatValid === false) {
    score -= 25
    reasons.push('invalid format')
  }
  if (input.hasConflict) {
    score -= 30
    reasons.push('conflicting evidence detected')
  }
  if (input.multipleCandidates) {
    score -= 16
    reasons.push('multiple competing candidates')
  }

  const clamped = Math.max(0, Math.min(100, Math.round(score)))

  // Hard safety gates: never auto-fill risky or ambiguous fields regardless of raw score
  const hardReviewSources = new Set([
    'event-date',
    'unlabelled-date',
    'multiple-dates',
    'layout-height',
    'heading-subline',
    'keyword',
    'institution-keyword',
  ])

  const mustReview =
    Boolean(input.hasConflict) ||
    Boolean(input.multipleCandidates) ||
    input.formatValid === false ||
    hardReviewSources.has(input.source) ||
    (input.field === 'credentialId' && Boolean(input.fromRasterOcr)) ||
    (input.field === 'credentialUrl' && !input.isKnownVerificationProvider)

  const threshold = AUTO_FILL_THRESHOLDS[input.field]
  const state: ExtractedFieldState = !mustReview && clamped >= threshold ? 'extracted' : 'needs-review'

  return { score: clamped, state, reasons }
}
