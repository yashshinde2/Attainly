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
import { resolveActivePrincipalFromRecord } from '../lib/server/current-principal'
import { prisma } from '../lib/server/db'
import {
  createAuthSessionRecord,
  getActiveAuthSessionRecord,
  revokeAllUserAuthSessions,
  revokeAuthSessionRecord,
  touchAuthSessionRecord,
} from '../lib/server/auth-session-registry'

test('Academic year normalization rejects internal whitespace and non-canonical formats', () => {
  assert.equal(normalizeAcademicYear('2025-26'), '2025-26')
  assert.equal(normalizeAcademicYear(' 2025-2026 '), '2025-26')
  assert.equal(normalizeAcademicYear('2099-2100'), '2099-00')
  assert.equal(normalizeAcademicYear('2025 - 26'), '2025 - 26')

  assert.equal(isCanonicalAcademicYear('2025-26'), true)
  assert.equal(isCanonicalAcademicYear('2099-00'), true)
  assert.equal(isCanonicalAcademicYear('2025'), false)
  assert.equal(isCanonicalAcademicYear('2025 - 26'), false)
  assert.equal(isCanonicalAcademicYear('20 25-26'), false)
  assert.equal(isCanonicalAcademicYear('2025-27'), false)
  assert.equal(isCanonicalAcademicYear('2025-2026'), false)
  assert.equal(isCanonicalAcademicYear('25-26'), false)

  assert.equal(parseCanonicalAcademicYear('2025-2026'), '2025-26')
  assert.throws(() => parseCanonicalAcademicYear('2025'), /Expected canonical YYYY-YY/)
  assert.throws(() => parseCanonicalAcademicYear('2025 - 26'), /Expected canonical YYYY-YY/)
  assert.throws(() => parseCanonicalAcademicYear('2025-27'), /Expected canonical YYYY-YY/)
})

test('teachingLoadSchema rejects non-canonical academic years like "2025" and internal whitespace', () => {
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

  for (const bad of ['2025', '2025 - 26', '20 25-26', '2025-27']) {
    assert.throws(
      () =>
        teachingLoadSchema.parse({
          academicYear: bad,
          semester: 5,
          subjectName: 'Cybersecurity',
          hoursPerWeek: 4,
        }),
      /YYYY-YY/,
    )
  }
})

test('evaluateSessionTimeouts rejects missing timing claims, exact boundaries, and expired sessions', () => {
  const base = 1_700_000_000_000
  const sid = 'sess-12345678'

  // Missing or invalid claims must fail closed
  assert.deepEqual(evaluateSessionTimeouts({}, base), { valid: false, reason: 'INVALID_CLAIMS' })
  assert.deepEqual(
    evaluateSessionTimeouts({ issuedAt: base, lastActivityAt: base }, base),
    { valid: false, reason: 'INVALID_CLAIMS' },
  )
  assert.deepEqual(
    evaluateSessionTimeouts({ sessionId: sid, lastActivityAt: base }, base),
    { valid: false, reason: 'INVALID_CLAIMS' },
  )
  assert.deepEqual(
    evaluateSessionTimeouts({ sessionId: sid, issuedAt: base }, base),
    { valid: false, reason: 'INVALID_CLAIMS' },
  )

  // Valid within 15m idle & 60m absolute
  assert.deepEqual(
    evaluateSessionTimeouts(
      { sessionId: sid, issuedAt: base, lastActivityAt: base, sessionExpired: false },
      base + 14 * 60 * 1000,
    ),
    { valid: true },
  )

  // Exact 15m boundary must reject
  assert.deepEqual(
    evaluateSessionTimeouts(
      { sessionId: sid, issuedAt: base, lastActivityAt: base, sessionExpired: false },
      base + SESSION_INACTIVITY_LIMIT_MS,
    ),
    { valid: false, reason: 'INACTIVITY_TIMEOUT' },
  )

  // Exact 60m absolute boundary must reject even with recent activity
  assert.deepEqual(
    evaluateSessionTimeouts(
      {
        sessionId: sid,
        issuedAt: base,
        lastActivityAt: base + SESSION_ABSOLUTE_LIMIT_MS - 1000,
        sessionExpired: false,
      },
      base + SESSION_ABSOLUTE_LIMIT_MS,
    ),
    { valid: false, reason: 'ABSOLUTE_TIMEOUT' },
  )

  assert.deepEqual(
    evaluateSessionTimeouts({ sessionId: sid, issuedAt: base, lastActivityAt: base, sessionExpired: true }, base + 1000),
    { valid: false, reason: 'INACTIVITY_TIMEOUT' },
  )
})

test('AuthSession DB registry enforces create, atomic touch, revocation, and principal rejection on PG17', async () => {
  const user = await prisma.user.findFirst({
    where: { email: 'student.cse.rich@dypsem.attainly.demo', isActive: true },
    select: { id: true, institutionId: true, roleId: true },
  })
  assert.ok(user)

  const t0 = new Date()
  const created = await createAuthSessionRecord({
    institutionId: user.institutionId,
    userId: user.id,
    now: t0,
  })
  assert.ok(created.sessionId.length >= 8)

  const active = await getActiveAuthSessionRecord({
    sessionId: created.sessionId,
    institutionId: user.institutionId,
    userId: user.id,
    now: new Date(t0.getTime() + 60_000),
  })
  assert.ok(active)
  assert.equal(active.issuedAt, created.issuedAt)

  const touched = await touchAuthSessionRecord({
    sessionId: created.sessionId,
    institutionId: user.institutionId,
    userId: user.id,
    now: new Date(t0.getTime() + 120_000),
  })
  assert.ok(touched)
  // Absolute issuedAt must NOT be reset on touch
  assert.equal(touched.issuedAt, created.issuedAt)
  assert.equal(touched.lastActivityAt, t0.getTime() + 120_000)

  // Revoke session and verify principal & touch reject it
  await revokeAuthSessionRecord({
    sessionId: created.sessionId,
    institutionId: user.institutionId,
    userId: user.id,
  })
  const afterRevokeTouch = await touchAuthSessionRecord({
    sessionId: created.sessionId,
    institutionId: user.institutionId,
    userId: user.id,
    now: new Date(t0.getTime() + 180_000),
  })
  assert.equal(afterRevokeTouch, null)

  assert.throws(() =>
    resolveActivePrincipalFromRecord({
      id: user.id,
      institutionId: user.institutionId,
      roleId: user.roleId,
      isActive: true,
      mustChangePassword: false,
      authSessions: [],
      role: { key: 'STUDENT', rolePermissions: [] },
    }),
  )

  // Verify revokeAllUserAuthSessions revokes all except current
  const sA = await createAuthSessionRecord({ institutionId: user.institutionId, userId: user.id, now: t0 })
  const sB = await createAuthSessionRecord({ institutionId: user.institutionId, userId: user.id, now: t0 })
  await revokeAllUserAuthSessions({
    institutionId: user.institutionId,
    userId: user.id,
    exceptSessionId: sB.sessionId,
  })
  assert.equal(
    await getActiveAuthSessionRecord({ sessionId: sA.sessionId, institutionId: user.institutionId, userId: user.id }),
    null,
  )
  assert.ok(
    await getActiveAuthSessionRecord({ sessionId: sB.sessionId, institutionId: user.institutionId, userId: user.id }),
  )
  await revokeAuthSessionRecord({ sessionId: sB.sessionId, institutionId: user.institutionId, userId: user.id })
})
