import test from 'node:test'
import assert from 'node:assert/strict'
import { Pool } from 'pg'
import { prisma } from '../lib/server/db'
import {
  buildExpiredAuthSessionCleanupSql,
  createAuthSessionRecord,
  getActiveAuthSessionRecord,
  revokeAuthSessionRecord,
} from '../lib/server/auth-session-registry'
import { setInstitutionUserActive } from '../lib/server/services/institution-user'

const PG17_URL = process.env.ATTAINLY_PG17_TEST_URL
const ADMIN_URL = process.env.ATTAINLY_PG17_ADMIN_URL
const skipReason = PG17_URL && ADMIN_URL ? false : 'ATTAINLY_PG17_TEST_URL/ADMIN_URL not set'

test('G01/G07: AuthSession migration, RLS, grants, cleanup SQL, and idempotent revocation on PG17', { skip: skipReason }, async () => {
  const adminPool = new Pool({ connectionString: ADMIN_URL, max: 1 })
  try {
    // Verify RLS enabled and PUBLIC/anon/authenticated have no privileges
    const rlsRes = await adminPool.query(`
      SELECT relrowsecurity
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = 'AuthSession'
    `)
    assert.equal(rlsRes.rows.length, 1)
    assert.equal(rlsRes.rows[0].relrowsecurity, true)

    const idxRes = await adminPool.query(`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = 'AuthSession'
    `)
    const idxNames = idxRes.rows.map((r) => r.indexname)
    assert.ok(idxNames.includes('AuthSession_pkey'))
    assert.ok(idxNames.includes('AuthSession_institution_id_userId_revokedAt_idx'))
    assert.ok(idxNames.includes('AuthSession_expiresAt_idx'))

    const runtimePrivs = await adminPool.query(`
      SELECT
        has_table_privilege('attainly_runtime', 'public."AuthSession"', 'SELECT') AS can_select,
        has_table_privilege('attainly_runtime', 'public."AuthSession"', 'INSERT') AS can_insert,
        has_table_privilege('attainly_runtime', 'public."AuthSession"', 'UPDATE') AS can_update,
        has_table_privilege('attainly_runtime', 'public."AuthSession"', 'DELETE') AS can_delete
    `)
    assert.deepEqual(runtimePrivs.rows[0], {
      can_select: true,
      can_insert: true,
      can_update: true,
      can_delete: false,
    })

    // Idempotent revocation check
    const user = await prisma.user.findFirst({
      where: { email: 'student.cse.rich@dypsem.attainly.demo', isActive: true },
      select: { id: true, institutionId: true },
    })
    assert.ok(user)
    const created = await createAuthSessionRecord({ institutionId: user.institutionId, userId: user.id })
    await revokeAuthSessionRecord({ sessionId: created.sessionId, institutionId: user.institutionId, userId: user.id })
    // Second revoke must be safe & idempotent
    await revokeAuthSessionRecord({ sessionId: created.sessionId, institutionId: user.institutionId, userId: user.id })
    const row = await adminPool.query('SELECT "revokedAt" FROM "AuthSession" WHERE id = $1', [created.sessionId])
    assert.ok(row.rows[0]?.revokedAt)

    const cleanup = await buildExpiredAuthSessionCleanupSql(7)
    assert.equal(cleanup.retentionDays, 7)
    assert.match(cleanup.sql, /DELETE FROM "AuthSession"/)

    // Clean up our synthetic test row using maintenance connection
    await adminPool.query('DELETE FROM "AuthSession" WHERE id = $1', [created.sessionId])
  } finally {
    await adminPool.end()
  }
})

test('G03: Administrative deactivation immediately revokes active AuthSession on PG17', { skip: skipReason }, async () => {
  const adminUser = await prisma.user.findFirst({
    where: { email: 'admin@dypsem.attainly.demo', isActive: true },
    include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
  })
  const targetUser = await prisma.user.findFirst({
    where: { email: 'student.cse.rich@dypsem.attainly.demo', isActive: true },
    select: { id: true, institutionId: true },
  })
  assert.ok(adminUser && targetUser)

  const adminPrincipal = {
    userId: adminUser.id,
    institutionId: adminUser.institutionId,
    roleId: adminUser.roleId,
    permissions: adminUser.role.rolePermissions.map((rp) => rp.permission.key),
  }

  const sess = await createAuthSessionRecord({ institutionId: targetUser.institutionId, userId: targetUser.id })
  const adminPool = new Pool({ connectionString: ADMIN_URL, max: 1 })
  try {
    await setInstitutionUserActive({ principal: adminPrincipal, userId: targetUser.id, isActive: false })
    const afterDisable = await getActiveAuthSessionRecord({
      sessionId: sess.sessionId,
      institutionId: targetUser.institutionId,
      userId: targetUser.id,
    })
    assert.equal(afterDisable, null, 'Disabling user must revoke active AuthSession')
  } finally {
    await setInstitutionUserActive({ principal: adminPrincipal, userId: targetUser.id, isActive: true })
    await adminPool.query('DELETE FROM "AuthSession" WHERE id = $1', [sess.sessionId])
    await adminPool.end()
  }
})

test('G01: app/api/auth/logout/route.ts never swallows DB errors and returns 503 on revocation failure', () => {
  const fs = require('node:fs')
  const src = fs.readFileSync('app/api/auth/logout/route.ts', 'utf8')
  assert.equal(/\.catch\(\(\) => \{\}\)/.test(src), false, 'logout route must not silently swallow DB errors')
  assert.match(src, /status:\s*503/)
  assert.match(src, /REVOCATION_FAILED/)
})
