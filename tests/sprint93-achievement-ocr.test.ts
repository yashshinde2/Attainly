import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { extractAchievementFields } from '../lib/document-extraction/extractors/achievement'
import type { DocumentExtractionResult } from '../lib/document-extraction/types'
import type { AchievementCategoryConfigLike } from '../lib/classifications/catalog'

function makeDoc(text: string, overrides: Partial<DocumentExtractionResult> = {}): DocumentExtractionResult {
  return {
    text,
    pages: [{ pageNumber: 1, text, method: 'digital', durationMs: 4 }],
    method: 'digital-pdf',
    language: 'eng',
    durationMs: 8,
    warnings: [],
    mimeType: 'application/pdf',
    fileName: 'achievement.pdf',
    totalPages: 1,
    processedPages: 1,
    truncatedPages: false,
    ...overrides,
  }
}

const SAMPLE_CATEGORIES: AchievementCategoryConfigLike[] = [
  { code: 'HACKATHON', name: 'Hackathon', subcategories: ['Software Hackathon', 'Hardware Hackathon'], isActive: true, sortOrder: 10 },
  { code: 'TECHNICAL', name: 'Technical', subcategories: ['Coding Competition', 'Robotics', 'Workshop'], isActive: true, sortOrder: 20 },
  { code: 'RESEARCH', name: 'Research & Innovation', subcategories: ['Paper Presentation'], isActive: true, sortOrder: 30 },
  { code: 'ACADEMIC', name: 'Academic', subcategories: ['Quiz'], isActive: true, sortOrder: 40 },
  { code: 'SPORTS', name: 'Sports', subcategories: ['Cricket', 'Football'], isActive: true, sortOrder: 50 },
  { code: 'CULTURAL', name: 'Cultural', subcategories: ['Dance', 'Singing'], isActive: true, sortOrder: 60 },
  { code: 'ENTREPRENEURSHIP', name: 'Entrepreneurship', subcategories: ['Pitch Competition'], isActive: true, sortOrder: 70 },
  { code: 'SOCIAL_SERVICE', name: 'Social Service', subcategories: ['NSS'], isActive: true, sortOrder: 80 },
  { code: 'DISABLED_CAT', name: 'Disabled Custom', subcategories: ['Old'], isActive: false, sortOrder: 90 },
]

describe('Sprint 9.3 — Student Achievement OCR Extractor', () => {
  it('1. extracts hackathon participation certificate using legacy HACKATHON code', () => {
    const out = extractAchievementFields(
      makeDoc([
        'Certificate of Participation',
        'This is to certify that Aarav Kulkarni participated in Smart India Hackathon 2026',
        'organized by Ministry of Education Innovation Cell',
        'held on 18 August 2026',
      ].join('\n')),
      SAMPLE_CATEGORIES,
    )
    assert.equal(out.status?.value, 'PARTICIPATION')
    assert.equal(out.status?.state, 'extracted')
    assert.equal(out.categoryCode?.value, 'HACKATHON')
    assert.equal(out.organizer?.value, 'Ministry of Education Innovation Cell')
    assert.equal(out.awardedAt?.value, '2026-08-18')
    assert.equal(out.awardedAt?.state, 'extracted')
  })

  it('2. requires explicit confirmation for first-prize winner and team award', () => {
    const out = extractAchievementFields(
      makeDoc([
        'Certificate of Achievement',
        'This certifies that Priya Deshmukh secured First Prize in National Level Robotics Competition 2026',
        'Team Name: RoboForge',
        'Organized by IIT Bombay TechFest',
        'Held on 22 September 2026',
      ].join('\n')),
      SAMPLE_CATEGORIES,
    )
    assert.equal(out.status?.value, 'WINNER')
    assert.equal(out.status?.state, 'needs-review')
    assert.equal(out.result?.value, 'First Prize')
    assert.equal(out.result?.state, 'needs-review')
    assert.equal(out.participationLevel?.value, 'NATIONAL')
    assert.equal(out.teamType?.value, 'TEAM')
    assert.equal(out.teamName?.value, 'RoboForge')
    assert.equal(out.categoryCode?.value, 'TECHNICAL')
    assert.equal(out.subcategory?.value, 'Robotics')
    assert.equal(out.description?.state, 'needs-review')
  })

  it('3. never marks finalist, shortlisted, or appreciation as WINNER', () => {
    for (const phrase of [
      'Certificate of Appreciation for actively participating in Code Sprint 2026',
      'Awarded to Student — Finalist in National Level Hackathon 2026',
      'Shortlisted for the next round of Innovation Challenge 2026',
    ]) {
      const out = extractAchievementFields(makeDoc(phrase), SAMPLE_CATEGORIES)
      assert.notEqual(out.status?.value, 'WINNER', `Must not mark WINNER for: ${phrase}`)
    }
  })

  it('4. maps sports, cultural, academic, research, entrepreneurship, NSS, and workshop categories', () => {
    const cases: Array<[string, string]> = [
      ['Won Gold Medal in Inter-Collegiate Cricket Tournament', 'SPORTS'],
      ['Participated in State Level Dance Competition', 'CULTURAL'],
      ['Participated in National Level Academic Quiz 2026', 'ACADEMIC'],
      ['Presented Research Paper Presentation at IEEE Conference', 'RESEARCH'],
      ['Participated in Startup Pitch Competition 2026', 'ENTREPRENEURSHIP'],
      ['Completed NSS Camp community service activity', 'SOCIAL_SERVICE'],
      ['Attended Workshop on Embedded Systems', 'TECHNICAL'],
    ]
    for (const [text, expectedCode] of cases) {
      const out = extractAchievementFields(makeDoc(text), SAMPLE_CATEGORIES)
      assert.equal(out.categoryCode?.value, expectedCode, `Category mismatch for: ${text}`)
    }
  })

  it('5. flags runner-up as WINNER (needs-review) and ignores generic winner rules text', () => {
    const runner = extractAchievementFields(
      makeDoc('Awarded First Runner-up in State Level Coding Competition 2026'),
      SAMPLE_CATEGORIES,
    )
    assert.equal(runner.status?.value, 'WINNER')
    assert.equal(runner.status?.state, 'needs-review')
    assert.match(runner.result?.value ?? '', /Runner-up/i)

    const ruleText = extractAchievementFields(
      makeDoc('Certificate of Participation. Note: Winners will receive cash prizes.'),
      SAMPLE_CATEGORIES,
    )
    assert.equal(ruleText.status?.value, 'PARTICIPATION')
  })

  it('6. handles multiple dates, multi-day ranges, and multiple organizers safely', () => {
    const multi = extractAchievementFields(
      makeDoc([
        'Certificate of Participation',
        'Participated in National Level Hackathon 2026',
        'Organized by Alpha Tech Club',
        'Hosted by Beta Engineering Institute',
        'Held from 12 March 2026 to 14 March 2026',
      ].join('\n')),
      SAMPLE_CATEGORIES,
    )
    assert.equal(multi.organizer?.state, 'needs-review')
    assert.equal(multi.organizer?.candidates?.length, 2)
    assert.equal(multi.awardedAt?.state, 'needs-review')
    assert.match(multi.awardedAt?.warning ?? '', /Multi-day/i)
  })

  it('7. never infers INTERNATIONAL from organizer name or suggests disabled categories', () => {
    const out = extractAchievementFields(
      makeDoc([
        'Certificate of Participation',
        'Participated in Old Activity 2026',
        'Organized by International Engineering Society',
      ].join('\n')),
      SAMPLE_CATEGORIES,
    )
    assert.equal(out.participationLevel, undefined)
    assert.notEqual(out.categoryCode?.value, 'DISABLED_CAT')
  })

  it('8. requires review when multiple plausible categories compete (ambiguous multi-signal docs)', () => {
    const cases: string[] = [
      'Certificate of Participation. Participated in Robotics Workshop during National Hackathon 2026.',
      'Certificate of Participation. Technical Quiz organized by Cultural Committee.',
      'Certificate of Participation. Entrepreneurship Workshop at Innovation Festival.',
      'Certificate of Participation. Research Paper Presentation during Technical Symposium.',
      'Certificate of Participation. Cricket Competition organized by NSS.',
    ]
    for (const text of cases) {
      const out = extractAchievementFields(makeDoc(text), SAMPLE_CATEGORIES)
      assert.equal(out.categoryCode?.state, 'needs-review', `Should require review for ambiguous doc: ${text}`)
      assert.ok((out.categoryCode?.candidates?.length ?? 0) >= 2, `Should list competing candidates for: ${text}`)
    }
  })
})
