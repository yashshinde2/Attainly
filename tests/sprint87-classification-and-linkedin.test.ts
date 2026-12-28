import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import {
  buildCanonicalEventCategoryOptions,
  buildEventSubcategoryOptions,
  CANONICAL_EVENT_TAXONOMY,
  formatEventClassificationDisplay,
  mapLegacyEventClassification,
  validateCanonicalEventPair,
} from '../lib/classifications/event-taxonomy'
import {
  mapCategoryToAchievementCategory,
  mapCategoryToLegacyType,
} from '../lib/server/services/event-rules'
import { buildLinkedInShareUrl } from '../lib/public-verification/linkedin'

describe('Sprint 8.7 — Canonical Event Classification & LinkedIn Sharing Reliability', () => {
  it('separates broad parent categories from specific activities (no top-level Hackathon)', () => {
    const opts = buildCanonicalEventCategoryOptions()
    const codes = opts.map((o) => o.code)
    assert.ok(codes.includes('ACADEMIC'))
    assert.ok(codes.includes('TECHNICAL'))
    assert.ok(codes.includes('RESEARCH'))
    assert.ok(codes.includes('CULTURAL'))
    assert.ok(codes.includes('SPORTS'))
    assert.ok(codes.includes('ENTREPRENEURSHIP'))
    assert.ok(codes.includes('PROFESSIONAL'))
    assert.ok(codes.includes('LEADERSHIP'))
    assert.ok(codes.includes('SOCIAL_SERVICE'))
    assert.equal(codes.includes('HACKATHON'), false, 'Hackathon must live under Technical, not top-level')

    const techSubs = buildEventSubcategoryOptions('TECHNICAL').map((o) => o.businessValue)
    assert.ok(techSubs.includes('Hackathon'))
    assert.ok(techSubs.includes('Coding Competition'))
    assert.ok(techSubs.includes('Other'))

    const sportsSubs = buildEventSubcategoryOptions('SPORTS').map((o) => o.businessValue)
    assert.ok(sportsSubs.includes('Cricket'))
    assert.ok(sportsSubs.includes('Football'))
    assert.equal(sportsSubs.includes('Hackathon'), false)
  })

  it('validates canonical parent-child pairs and rejects cross-domain mismatches', () => {
    assert.equal(validateCanonicalEventPair('TECHNICAL', 'Hackathon').valid, true)
    assert.equal(validateCanonicalEventPair('SPORTS', 'Cricket').valid, true)
    assert.equal(validateCanonicalEventPair('CULTURAL', 'Dance').valid, true)
    assert.equal(validateCanonicalEventPair('TECHNICAL', 'Other').valid, true)

    assert.equal(validateCanonicalEventPair('SPORTS', 'Hackathon').valid, false)
    assert.equal(validateCanonicalEventPair('TECHNICAL', 'Cricket').valid, false)
    assert.equal(validateCanonicalEventPair('CULTURAL', 'Robotics').valid, false)
    assert.equal(validateCanonicalEventPair('UNKNOWN_CAT', 'Hackathon').valid, false)
  })

  it('maps legacy top-level event codes backward-compatibly without mutating stored rows', () => {
    const hack = mapLegacyEventClassification({ categoryCode: 'HACKATHON', subcategory: null, type: 'TECHNICAL' })
    assert.equal(hack.categoryCode, 'TECHNICAL')
    assert.equal(hack.categoryLabel, 'Technical')
    assert.equal(hack.subcategory, 'Hackathon')
    assert.equal(hack.isLegacyMapped, true)
    assert.equal(
      formatEventClassificationDisplay({ categoryCode: 'HACKATHON', type: 'TECHNICAL' }),
      'Technical · Hackathon',
    )

    const sem = mapLegacyEventClassification({ categoryCode: 'SEMINAR', subcategory: null, type: 'NON_TECHNICAL' })
    assert.equal(sem.categoryCode, 'PROFESSIONAL')
    assert.equal(sem.subcategory, 'Seminar')

    assert.equal(mapCategoryToLegacyType('TECHNICAL'), 'TECHNICAL')
    assert.equal(mapCategoryToLegacyType('SPORTS'), 'SPORTS')
    assert.equal(mapCategoryToLegacyType('RESEARCH'), 'TECHNICAL')
    assert.equal(mapCategoryToAchievementCategory('ENTREPRENEURSHIP', 'NON_TECHNICAL'), 'NON_TECHNICAL')
    assert.equal(mapCategoryToAchievementCategory('CULTURAL', 'CULTURAL'), 'CULTURAL')
  })

  it('deduplicates subcategories case-insensitively and handles empty category', () => {
    assert.deepEqual(buildEventSubcategoryOptions(''), [])
    const merged = buildEventSubcategoryOptions('TECHNICAL', ['hackathon', '  Robotics  ', 'Quantum Computing'])
    const lower = merged.map((o) => o.businessValue.toLowerCase())
    assert.equal(lower.length, new Set(lower).size, 'Must not contain case-insensitive duplicates')
    assert.ok(merged.some((o) => o.businessValue === 'Quantum Computing'))
    assert.ok(CANONICAL_EVENT_TAXONOMY.length >= 9)
  })

  it('uses native anchor tags for LinkedIn sharing (zero window.open false popup-blocked bugs)', () => {
    const recordDialog = readFileSync(join(process.cwd(), 'components/shared/record-share-dialog.tsx'), 'utf8')
    const eventDialog = readFileSync(join(process.cwd(), 'components/shared/event-share-dialog.tsx'), 'utf8')

    assert.equal(/window\.open\s*\(/.test(recordDialog), false, 'record-share-dialog must not call window.open')
    assert.equal(/window\.open\s*\(/.test(eventDialog), false, 'event-share-dialog must not call window.open')
    assert.equal(/popup\s*(was\s*)?blocked/i.test(recordDialog), false)
    assert.equal(/popup\s*(was\s*)?blocked/i.test(eventDialog), false)

    assert.match(recordDialog, /href=\{buildLinkedInShareUrl\(share\.publicUrl\)\}/)
    assert.match(recordDialog, /target="_blank"/)
    assert.match(recordDialog, /rel="noopener noreferrer"/)
    assert.match(eventDialog, /href=\{buildLinkedInShareUrl\(share\.publicUrl\)\}/)
    assert.match(eventDialog, /target="_blank"/)
    assert.match(eventDialog, /rel="noopener noreferrer"/)

    const built = buildLinkedInShareUrl('https://attainly-recursa.vercel.app/verify/test-token-123')
    assert.equal(
      built,
      'https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fattainly-recursa.vercel.app%2Fverify%2Ftest-token-123',
    )
  })
})
