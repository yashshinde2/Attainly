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

test('A07: deterministic 60-minute absolute & 15-minute inactivity boundaries', () => {
  const issuedAt = Date.UTC(2026, 11, 19, 9, 0, 0)
  const validJustBeforeAbs = evaluateSessionTimeouts(
    { sessionId: 'sess-test-0001', issuedAt, lastActivityAt: issuedAt + SESSION_ABSOLUTE_LIMIT_MS - 2000 },
    issuedAt + SESSION_ABSOLUTE_LIMIT_MS - 1000,
  )
  assert.equal(validJustBeforeAbs.valid, true)

  const exactAbs = evaluateSessionTimeouts(
    { sessionId: 'sess-test-0001', issuedAt, lastActivityAt: issuedAt + SESSION_ABSOLUTE_LIMIT_MS - 1000 },
    issuedAt + SESSION_ABSOLUTE_LIMIT_MS,
  )
  assert.equal(exactAbs.valid, false)
  assert.equal(exactAbs.reason, 'ABSOLUTE_TIMEOUT')

  const afterAbs = evaluateSessionTimeouts(
    { sessionId: 'sess-test-0001', issuedAt, lastActivityAt: issuedAt + SESSION_ABSOLUTE_LIMIT_MS - 500 },
    issuedAt + SESSION_ABSOLUTE_LIMIT_MS + 5000,
  )
  assert.equal(afterAbs.valid, false)
  assert.equal(afterAbs.reason, 'ABSOLUTE_TIMEOUT')

  // Independent 15-minute inactivity boundary (well before 60-minute absolute limit)
  const exactIdle = evaluateSessionTimeouts(
    { sessionId: 'sess-test-0001', issuedAt, lastActivityAt: issuedAt + 60_000 },
    issuedAt + 60_000 + SESSION_INACTIVITY_LIMIT_MS,
  )
  assert.equal(exactIdle.valid, false)
  assert.equal(exactIdle.reason, 'INACTIVITY_TIMEOUT')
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

  // Part A6: Recent activity just before exact 60-minute absolute deadline must be rejected AT 60m
  const createdAbs = await createAuthSessionRecord({
    institutionId: adminUser.institutionId,
    userId: adminUser.id,
    now: t0,
  })
  // Keep session active within 15m idle windows up to 59m50s
  for (const mins of [14, 28, 42, 56]) {
    const keep = await touchAuthSessionRecord({
      sessionId: createdAbs.sessionId,
      institutionId: adminUser.institutionId,
      userId: adminUser.id,
      now: new Date(t0.getTime() + mins * 60_000),
    })
    assert.ok(keep, `Heartbeat at +${mins}m must succeed`)
  }
  const recentBeforeAbs = new Date(t0.getTime() + SESSION_ABSOLUTE_LIMIT_MS - 10_000)
  const validJustBefore = await touchAuthSessionRecord({
    sessionId: createdAbs.sessionId,
    institutionId: adminUser.institutionId,
    userId: adminUser.id,
    now: recentBeforeAbs,
  })
  assert.ok(validJustBefore, 'Heartbeat 10s before 60m absolute deadline must succeed')
  const rejectedAtExactAbs = await touchAuthSessionRecord({
    sessionId: createdAbs.sessionId,
    institutionId: adminUser.institutionId,
    userId: adminUser.id,
    now: new Date(t0.getTime() + SESSION_ABSOLUTE_LIMIT_MS),
  })
  assert.equal(rejectedAtExactAbs, null, 'Heartbeat exactly at 60m absolute deadline must be rejected despite recent activity')
})
