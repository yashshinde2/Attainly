import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  CERTIFICATE_ISSUER_SUGGESTIONS,
  FACULTY_QUALIFICATION_SUGGESTIONS,
  getAchievementFormRule,
} from '../lib/classifications/form-rules'

test('Sprint 2.4 Form Rules: contextual achievement presentation rules fall back to generic for unknown codes', () => {
  assert.equal(getAchievementFormRule('HACKATHON').code, 'HACKATHON')
  assert.equal(getAchievementFormRule('sports').code, 'SPORTS')
  assert.equal(getAchievementFormRule('CULTURAL').code, 'CULTURAL')
  assert.equal(getAchievementFormRule('ACADEMIC').code, 'ACADEMIC')
  assert.equal(getAchievementFormRule('LEADERSHIP').code, 'LEADERSHIP')
  assert.equal(getAchievementFormRule('SOCIAL_SERVICE').code, 'SOCIAL_SERVICE')
  assert.equal(getAchievementFormRule('CUSTOM_INST_CODE_999').code, 'GENERIC')
  assert.equal(getAchievementFormRule(null).code, 'GENERIC')
})

test('Sprint 2.4 Suggestions: certificate issuers and faculty qualifications are non-empty and deduplicated', () => {
  assert.ok(CERTIFICATE_ISSUER_SUGGESTIONS.length >= 10)
  assert.equal(new Set(CERTIFICATE_ISSUER_SUGGESTIONS).size, CERTIFICATE_ISSUER_SUGGESTIONS.length)
  assert.ok(FACULTY_QUALIFICATION_SUGGESTIONS.length >= 8)
  assert.equal(new Set(FACULTY_QUALIFICATION_SUGGESTIONS).size, FACULTY_QUALIFICATION_SUGGESTIONS.length)
})

test('Sprint 2.4 SmartSelect: enforces real required validation, omits disabled hidden input, and handles form reset', () => {
  const src = readFileSync(resolve('components/ui/smart-select.tsx'), 'utf8')
  assert.match(src, /\{name && !disabled && <input type="hidden" name=\{name\} value=\{value\} \/>\}/)
  assert.match(src, /form\.addEventListener\('submit', handleSubmit\)/)
  assert.match(src, /form\.addEventListener\('reset', handleReset\)/)
  assert.match(src, /aria-required=\{required \|\| undefined\}/)
  assert.match(src, /setRequiredError\('Please select an option\.'\)/)
  assert.match(src, /triggerRef\.current\?\.focus\(\)/)
})

test('Sprint 2.4 Unsaved Changes: uses in-memory guard with no browser storage PII and accessible alertdialog', () => {
  const src = readFileSync(resolve('components/shared/form-experience.tsx'), 'utf8')
  assert.doesNotMatch(src, /(localStorage|sessionStorage)\./)
  assert.match(src, /role="alertdialog"/)
  assert.match(src, /Discard unsaved changes\?/)
  assert.match(src, /Continue editing/)
  assert.match(src, /Discard changes/)
  assert.match(src, /beforeunload/)
})

test('Sprint 2.4 Report Studio: wires SmartMultiSelect for supported multi-department filters and handles multi-value chips', () => {
  const src = readFileSync(resolve('components/admin-reports-workspace.tsx'), 'utf8')
  assert.match(src, /<SmartMultiSelect/)
  assert.match(src, /departmentIds/)
  assert.match(src, /academicYearIds/)
  assert.match(src, /Departments/)
  assert.match(src, /requestSeqRef/)
})
