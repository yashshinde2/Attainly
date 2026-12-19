import test from 'node:test'
import assert from 'node:assert/strict'
import { prisma } from '../lib/server/db'
import {
  createAuthSessionRecord,
  getActiveAuthSessionRecord,
  revokeAuthSessionRecord,
  touchAuthSessionRecord,
} from '../lib/server/auth-session-registry'
import { SESSION_ABSOLUTE_LIMIT_MS, SESSION_INACTIVITY_LIMIT_MS, evaluateSessionTimeouts } from '../lib/session-policy'

const PG17_URL = process.env.ATTAINLY_PG17_TEST_URL
const skipReason = PG17_URL ? false : 'ATTAINLY_PG17_TEST_URL not set'

test('A07: deterministic 60-minute absolute session limit ignores continued activity', () => {
  const issuedAt = Date.UTC(2026, 11, 19, 9, 0, 0)
  const at59m = issuedAt + 59 * 60 * 1000
  const at60m = issuedAt + SESSION_ABSOLUTE_LIMIT_MS

  const okCheck = evaluateSessionTimeouts(
    { sessionId: 'sess-test-0001', issuedAt, lastActivityAt: at59m },
    at59m + 1000,
  )
  assert.equal(okCheck.valid, true)

  const expiredCheck = evaluateSessionTimeouts(
    { sessionId: 'sess-test-0001', issuedAt, lastActivityAt: at60m - 1000 },
    at60m,
  )
  assert.equal(expiredCheck.valid, false)
  assert.equal(expiredCheck.reason, 'ABSOLUTE_TIMEOUT')
})

test('A06 PG17: GREATEST heartbeat monotonic ordering, concurrency, revocation & expiry', { skip: skipReason }, async () => {
  const adminUser = await prisma.user.findFirst({
    where: { email: 'admin@dypsem.attainly.demo', isActive: true },
    select: { id: true, institutionId: true },
  })
  assert.ok(adminUser)

  const t0 = new Date()
  const created = await createAuthSessionRecord({
    institutionId: adminUser.institutionId,
    userId: adminUser.id,
    now: t0,
  })

  // Simultaneous + out-of-order timestamps: tLater (+2m) vs tOlder (+30s)
  const tLater = new Date(t0.getTime() + 120_000)
  const tOlder = new Date(t0.getTime() + 30_000)
  const [r1, r2] = await Promise.all([
    touchAuthSessionRecord({
      sessionId: created.sessionId,
      institutionId: adminUser.institutionId,
      userId: adminUser.id,
      now: tLater,
    }),
    touchAuthSessionRecord({
      sessionId: created.sessionId,
      institutionId: adminUser.institutionId,
      userId: adminUser.id,
      now: tOlder,
    }),
  ])
  assert.ok(r1 && r2)
  assert.equal(r1.issuedAt, created.issuedAt, 'issuedAt must stay unchanged')
  assert.equal(r1.expiresAt, created.expiresAt, 'expiresAt must stay unchanged')

  // DB lastActivityAt must NEVER move backwards below tLater
  const afterOoO = await getActiveAuthSessionRecord({
    sessionId: created.sessionId,
    institutionId: adminUser.institutionId,
    userId: adminUser.id,
    now: tLater,
  })
  assert.ok(afterOoO)
  assert.equal(afterOoO.lastActivityAt, tLater.getTime(), 'GREATEST must prevent older heartbeat rollback')

  // Idle >= 15 minutes must reject heartbeat
  const pastIdle = new Date(tLater.getTime() + SESSION_INACTIVITY_LIMIT_MS + 1000)
  const idleRejected = await touchAuthSessionRecord({
    sessionId: created.sessionId,
    institutionId: adminUser.institutionId,
    userId: adminUser.id,
    now: pastIdle,
  })
  assert.equal(idleRejected, null, 'Expired idle session heartbeat must return null')

  // Past 60-minute absolute expiry must reject heartbeat
  const pastAbs = new Date(t0.getTime() + SESSION_ABSOLUTE_LIMIT_MS + 1000)
  const absRejected = await touchAuthSessionRecord({
    sessionId: created.sessionId,
    institutionId: adminUser.institutionId,
    userId: adminUser.id,
    now: pastAbs,
  })
  assert.equal(absRejected, null, 'Expired absolute session heartbeat must return null')

  // Revoke session -> subsequent heartbeat must return null
  await revokeAuthSessionRecord({
    sessionId: created.sessionId,
    institutionId: adminUser.institutionId,
    userId: adminUser.id,
  })
  const revokedRejected = await touchAuthSessionRecord({
    sessionId: created.sessionId,
    institutionId: adminUser.institutionId,
    userId: adminUser.id,
    now: new Date(tLater.getTime() + 1000),
  })
  assert.equal(revokedRejected, null, 'Revoked session heartbeat must return null')

  // Concurrent heartbeat vs logout: once revoked, final DB row MUST have revokedAt set
  const created2 = await createAuthSessionRecord({
    institutionId: adminUser.institutionId,
    userId: adminUser.id,
    now: t0,
  })
  await Promise.all([
    touchAuthSessionRecord({
      sessionId: created2.sessionId,
      institutionId: adminUser.institutionId,
      userId: adminUser.id,
      now: new Date(t0.getTime() + 10_000),
    }),
    revokeAuthSessionRecord({
      sessionId: created2.sessionId,
      institutionId: adminUser.institutionId,
      userId: adminUser.id,
    }),
  ])
  const afterRace = await getActiveAuthSessionRecord({
    sessionId: created2.sessionId,
    institutionId: adminUser.institutionId,
    userId: adminUser.id,
    now: new Date(t0.getTime() + 10_000),
  })
  assert.equal(afterRace, null, 'Session revoked concurrently with heartbeat must remain revoked')
})
