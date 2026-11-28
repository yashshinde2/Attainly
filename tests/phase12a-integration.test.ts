import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import {
  formatGradeWithScale,
  normalizeGradeForChart,
  resolveGradingPolicy,
  validateGradeValue,
} from '../lib/grading-policy'
import { validateImportRow } from '../lib/server/import-validators'
import {
  validateCustomFieldValue,
  validateSafeRegexPattern,
} from '../lib/server/services/institution-config'

describe('Phase 12A: Grading Scale Policy & Import Validation', () => {
  it('supports CGPA_10, CGPA_4, and PERCENTAGE_100 without silent conversion', () => {
    const p10 = resolveGradingPolicy({ gradingScaleType: 'CGPA_10', gradingScaleMax: 10 })
    const p4 = resolveGradingPolicy({ gradingScaleType: 'CGPA_4', gradingScaleMax: 4 })
    const p100 = resolveGradingPolicy({ gradingScaleType: 'PERCENTAGE_100', gradingScaleMax: 100 })

    assert.equal(validateGradeValue(8.75, 'SGPA', p10), 8.75)
    assert.equal(validateGradeValue(3.85, 'SGPA', p4), 3.85)
    assert.throws(() => validateGradeValue(4.2, 'SGPA', p4), /between 0 and 4/)
    assert.equal(validateGradeValue(88.5, 'SGPA', p100), 88.5)

    // Chart normalization & formatting preserve original scale
    assert.equal(normalizeGradeForChart(3.8, 4), 95)
    assert.equal(formatGradeWithScale(3.8, 'CGPA_4', 4), '3.80 / 4')
    assert.equal(formatGradeWithScale(88.5, 'PERCENTAGE_100', 100), '88.50%')
  })

  it('validates SEMESTER_RECORD imports against the institution grading policy', () => {
    const p4 = resolveGradingPolicy({ gradingScaleType: 'CGPA_4', gradingScaleMax: 4 })
    const p100 = resolveGradingPolicy({ gradingScaleType: 'PERCENTAGE_100', gradingScaleMax: 100 })

    const ok4 = validateImportRow(
      'SEMESTER_RECORD',
      { enrollmentNumber: '24CS001', semesterNumber: '2', sgpa: '3.9', cgpaAtSemester: '3.75', backlogCount: '0' },
      { gradingPolicy: p4 },
    )
    assert.equal(ok4.normalized.gradingScaleType, 'CGPA_4')
    assert.equal(ok4.normalized.gradingScaleMax, 4)

    assert.throws(
      () =>
        validateImportRow(
          'SEMESTER_RECORD',
          { enrollmentNumber: '24CS001', semesterNumber: '2', sgpa: '8.5', cgpaAtSemester: '8.2', backlogCount: '0' },
          { gradingPolicy: p4 },
        ),
      /between 0 and 4/,
    )

    const ok100 = validateImportRow(
      'SEMESTER_RECORD',
      { enrollmentNumber: '24CS002', semesterNumber: '1', sgpa: '84.5', cgpaAtSemester: '84.5', backlogCount: '0' },
      { gradingPolicy: p100 },
    )
    assert.equal(ok100.normalized.sgpa, 84.5)
    assert.equal(ok100.normalized.gradingScaleMax, 100)
  })
})

describe('Phase 12A: Custom Field Regex ReDoS & Length Safety', () => {
  it('rejects nested quantifiers and backreferences in validationRegex', () => {
    assert.throws(() => validateSafeRegexPattern('(a+)+$'), /unsafe nested quantifiers/)
    assert.throws(() => validateSafeRegexPattern('(.*)*'), /unsafe nested quantifiers/)
    assert.throws(() => validateSafeRegexPattern('([a-z]+)\\1'), /unsafe nested quantifiers/)
    assert.equal(validateSafeRegexPattern('^[A-Z]{2}\\d{4}$'), '^[A-Z]{2}\\d{4}$')
  })

  it('rejects excessive input length (>500) before regex evaluation', () => {
    const longVal = 'A'.repeat(501)
    assert.throws(
      () =>
        validateCustomFieldValue(
          {
            displayName: 'Code',
            dataType: 'TEXT',
            isRequired: true,
            allowedValues: [],
            validationRegex: '^[A-Z]+$',
          },
          longVal,
        ),
      /exceeds maximum length/,
    )
  })
})
