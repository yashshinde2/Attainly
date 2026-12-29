import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  extractFacultyDevelopmentFields,
  parseFacultyDateRange,
} from '../lib/document-extraction/extractors/faculty'
import type { DocumentExtractionResult } from '../lib/document-extraction/types'

function makeDoc(text: string): DocumentExtractionResult {
  return {
    text,
    pages: [{ pageNumber: 1, text, method: 'digital', durationMs: 4 }],
    method: 'digital-pdf',
    language: 'eng',
    durationMs: 8,
    warnings: [],
    mimeType: 'application/pdf',
    fileName: 'fdp.pdf',
    totalPages: 1,
    processedPages: 1,
    truncatedPages: false,
  }
}

describe('Sprint 9.4 — Faculty Development & FDP OCR Extractor', () => {
  it('parses all common FDP date range formats and rejects inverted ranges', () => {
    const r1 = parseFacultyDateRange('Held from 12 June 2026 to 16 June 2026')
    assert.equal(r1.startDate?.value, '2026-06-12')
    assert.equal(r1.endDate?.value, '2026-06-16')

    const r2 = parseFacultyDateRange('from 12th to 16th June 2026')
    assert.equal(r2.startDate?.value, '2026-06-12')
    assert.equal(r2.endDate?.value, '2026-06-16')

    const r3 = parseFacultyDateRange('June 12–16, 2026')
    assert.equal(r3.startDate?.value, '2026-06-12')
    assert.equal(r3.endDate?.value, '2026-06-16')

    const r4 = parseFacultyDateRange('28 December 2025 to 3 January 2026')
    assert.equal(r4.startDate?.value, '2025-12-28')
    assert.equal(r4.endDate?.value, '2026-01-03')

    const inverted = parseFacultyDateRange('20 June 2026 to 12 June 2026')
    assert.equal(inverted.startDate, undefined)
    assert.match(inverted.warning ?? '', /earlier than start date/i)
  })

  it('distinguishes organizer from sponsor/approving body', () => {
    const out = extractFacultyDevelopmentFields(
      makeDoc([
        'Certificate of Participation',
        'This is to certify that Dr. Ananya Deshmukh participated in Five-Day Faculty Development Programme on Artificial Intelligence',
        'Organized by ABC College of Engineering under an AICTE sponsored program',
        'from 12 June 2026 to 16 June 2026',
        'Online mode',
      ].join('\n')),
    )
    assert.equal(out.organizer?.value, 'ABC College of Engineering')
    assert.equal(out.sponsor?.value, 'AICTE')
    assert.equal(out.durationDays?.value, 5)
    assert.equal(out.mode?.value, 'ONLINE')
    assert.equal(out.mode?.state, 'needs-review')
    assert.equal(out.recipientName?.value, 'Ananya Deshmukh')
  })

  it('classifies STTP, Workshop, Conference, and FDP and flags roles for review', () => {
    const sttp = extractFacultyDevelopmentFields(
      makeDoc('One-Week Short Term Training Programme (STTP) on Cloud Computing\nResource Person: Prof. Vikram Joshi'),
    )
    assert.equal(sttp.programType?.value, 'STTP')
    assert.equal(sttp.durationDays?.value, 7)
    assert.equal(sttp.role?.value, 'Resource Person')
    assert.equal(sttp.role?.state, 'needs-review')

    const conf = extractFacultyDevelopmentFields(
      makeDoc('International Conference on Emerging Technologies\nKeynote Speaker certificate\nhttps://example.org/verify'),
    )
    assert.equal(conf.programType?.value, 'CONFERENCE')
    assert.equal(conf.role?.value, 'Keynote Speaker')
    // Must NEVER infer ONLINE solely from URL presence!
    assert.equal(conf.mode, undefined)
  })

  it('warns when explicit duration conflicts with calendar date range', () => {
    const out = extractFacultyDevelopmentFields(
      makeDoc('Two-day Workshop on Robotics\nHeld from 1 June 2026 to 15 June 2026'),
    )
    assert.ok(out.warnings.some((w) => /differs from calendar range/i.test(w)))
  })
})
