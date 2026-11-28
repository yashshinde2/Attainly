import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { checkRateLimit, resetRateLimit } from '../lib/server/rate-limit'
import { sanitizeLogMeta } from '../lib/server/logger'
import { parseSpreadsheetBuffer } from '../lib/server/import-parsers'

describe('Phase 12E: Security Controls', () => {
  it('enforces sliding-window rate limits and resets on success', () => {
    const key = 'test-login:user@example.edu'
    resetRateLimit(key)
    for (let i = 0; i < 3; i += 1) {
      assert.equal(checkRateLimit(key, 3, 60_000).allowed, true)
    }
    const blocked = checkRateLimit(key, 3, 60_000)
    assert.equal(blocked.allowed, false)
    assert.ok(blocked.retryAfterSeconds >= 1)
    resetRateLimit(key)
    assert.equal(checkRateLimit(key, 3, 60_000).allowed, true)
  })

  it('redacts sensitive credentials and PII from operational log metadata', () => {
    const sanitized = sanitizeLogMeta({
      userId: 'u-1',
      password: 'SecretPassword!1',
      token: 'tok_abc',
      email: 'student@example.edu',
      nested: { phone: '9999999999', action: 'upload' },
    })
    assert.equal(sanitized.userId, 'u-1')
    assert.equal(sanitized.password, '[REDACTED]')
    assert.equal(sanitized.token, '[REDACTED]')
    assert.equal(sanitized.email, '[REDACTED]')
    assert.equal((sanitized.nested as Record<string, unknown>).phone, '[REDACTED]')
    assert.equal((sanitized.nested as Record<string, unknown>).action, 'upload')
  })

  it('blocks macro-enabled .xlsm spreadsheets and invalid .xlsx signatures', async () => {
    await assert.rejects(
      () => parseSpreadsheetBuffer(Buffer.from('PK\x03\x04dummy'), 'macros.xlsm'),
      /Macro-enabled \.xlsm files are blocked/,
    )
    await assert.rejects(
      () => parseSpreadsheetBuffer(Buffer.from('NOT_A_ZIP_FILE'), 'fake.xlsx'),
      /Invalid XLSX archive signature/,
    )
  })
})
