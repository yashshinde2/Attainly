import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isCanonicalAcademicYear,
  normalizeAcademicYear,
  parseCanonicalAcademicYear,
} from '../lib/academic-year'
import {
  SESSION_ABSOLUTE_LIMIT_MS,
  SESSION_INACTIVITY_LIMIT_MS,
  evaluateSessionTimeouts,
} from '../lib/session-policy'
import { teachingLoadSchema } from '../lib/server/services/faculty-portfolio'

test('Academic year normalization and canonical YYYY-YY validation', () => {
  assert.equal(normalizeAcademicYear('2025-26'), '2025-26')
  assert.equal(normalizeAcademicYear(' 2025-2026 '), '2025-26')
  assert.equal(normalizeAcademicYear('2099-2100'), '2099-00')

  assert.equal(isCanonicalAcademicYear('2025-26'), true)
  assert.equal(isCanonicalAcademicYear('2099-00'), true)
  assert.equal(isCanonicalAcademicYear('2025'), false)
  assert.equal(isCanonicalAcademicYear('2025-27'), false)
  assert.equal(isCanonicalAcademicYear('2025-2026'), false)
  assert.equal(isCanonicalAcademicYear('25-26'), false)

  assert.equal(parseCanonicalAcademicYear('2025-2026'), '2025-26')
  assert.throws(() => parseCanonicalAcademicYear('2025'), /Expected canonical YYYY-YY/)
  assert.throws(() => parseCanonicalAcademicYear('2025-27'), /Expected canonical YYYY-YY/)
})

test('teachingLoadSchema rejects non-canonical academic years like "2025" and normalizes YYYY-YYYY', () => {
  const valid = teachingLoadSchema.parse({
    academicYear: '2025-2026',
    semester: 5,
    subjectCode: 'CS501',
    divisionCode: 'A',
    subjectName: 'Operating Systems',
    hoursPerWeek: 4,
    studentCount: 60,
  })
  assert.equal(valid.academicYear, '2025-26')

  assert.throws(
    () =>
      teachingLoadSchema.parse({
        academicYear: '2025',
        semester: 5,
        subjectName: 'Cybersecurity',
        hoursPerWeek: 4,
      }),
    /YYYY-YY/,
  )
})

test('evaluateSessionTimeouts enforces 15m inactivity and 60m absolute session limits', () => {
  const base = 1_700_000_000_000
  assert.deepEqual(
    evaluateSessionTimeouts({ issuedAt: base, lastActivityAt: base, sessionExpired: false }, base + 14 * 60 * 1000),
    { valid: true },
  )

  assert.deepEqual(
    evaluateSessionTimeouts(
      { issuedAt: base, lastActivityAt: base, sessionExpired: false },
      base + SESSION_INACTIVITY_LIMIT_MS + 1,
    ),
    { valid: false, reason: 'INACTIVITY_TIMEOUT' },
  )

  // Even with recent activity, exceeding 60m absolute lifetime must expire
  assert.deepEqual(
    evaluateSessionTimeouts(
      {
        issuedAt: base,
        lastActivityAt: base + SESSION_ABSOLUTE_LIMIT_MS - 1000,
        sessionExpired: false,
      },
      base + SESSION_ABSOLUTE_LIMIT_MS + 1,
    ),
    { valid: false, reason: 'ABSOLUTE_TIMEOUT' },
  )

  assert.deepEqual(
    evaluateSessionTimeouts({ issuedAt: base, lastActivityAt: base, sessionExpired: true }, base + 1000),
    { valid: false, reason: 'INACTIVITY_TIMEOUT' },
  )
})
