import test from 'node:test'
import assert from 'node:assert/strict'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import { checkSharedRateLimit } from '../lib/server/rate-limit'
import { assignDepartmentCoordinator } from '../lib/server/services/admin-command'

const PG17_RUNTIME_URL = process.env.ATTAINLY_PG17_TEST_URL
const PG17_ADMIN_URL = process.env.ATTAINLY_PG17_ADMIN_URL
const SKIP_REASON = !PG17_RUNTIME_URL || !PG17_ADMIN_URL ? 'ATTAINLY_PG17_TEST_URL/ADMIN_URL not set' : false

test('Step 0 #1 PG17: attainly_runtime DELETE RLS allows only expired AuthSession (>7d) and expired RateLimitBucket, and rate limiting works', { skip: SKIP_REASON }, async () => {
  const adminPool = new Pool({ connectionString: PG17_ADMIN_URL, max: 2 })
  const runtimePool = new Pool({ connectionString: PG17_RUNTIME_URL, max: 2 })
  const adminPrisma = new PrismaClient({ adapter: new PrismaPg(adminPool) })

  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`
  const instId = `st0_rls_${suffix}`
  const roleId = `${instId}_r`
  const userId = `${instId}_u`
  const freshSessId = `${instId}_sess_fresh`
  const oldExpSessId = `${instId}_sess_old_exp`
  const oldRevSessId = `${instId}_sess_old_rev`
  const activeBucketKey = `st0_rl_active_${suffix}`
  const expiredBucketKey = `st0_rl_expired_${suffix}`
  const liveRlKey = `st0_rl_live_${suffix}`

  try {
    // Confirm RLS is enabled on RateLimitBucket
    const rlsRes = await adminPool.query<{ relrowsecurity: boolean }>(
      `SELECT relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'RateLimitBucket'`,
    )
    assert.equal(rlsRes.rows[0]?.relrowsecurity, true, 'RateLimitBucket must have RLS enabled')

    // Seed AuthSession rows via admin
    await adminPrisma.institution.create({ data: { id: instId, name: 'Step0 RLS Test', slug: instId } })
    await adminPrisma.role.create({ data: { id: roleId, institutionId: instId, key: 'STUDENT', name: 'Student' } })
    await adminPrisma.user.create({
      data: { id: userId, institutionId: instId, roleId, email: `u.${suffix}@test.local`, firstName: 'R', lastName: 'L', isActive: true },
    })

    const now = new Date()
    const eightDaysAgo = new Date(now.getTime() - 8 * 24 * 60 * 60 * 1000)
    const oneHourFuture = new Date(now.getTime() + 60 * 60 * 1000)

    await adminPrisma.authSession.createMany({
      data: [
        { id: freshSessId, institutionId: instId, userId, issuedAt: now, lastActivityAt: now, expiresAt: oneHourFuture },
        { id: oldExpSessId, institutionId: instId, userId, issuedAt: eightDaysAgo, lastActivityAt: eightDaysAgo, expiresAt: eightDaysAgo },
        { id: oldRevSessId, institutionId: instId, userId, issuedAt: eightDaysAgo, lastActivityAt: eightDaysAgo, expiresAt: oneHourFuture, revokedAt: eightDaysAgo },
      ],
    })

    // Seed RateLimitBucket rows via admin
    await adminPool.query(
      `INSERT INTO "RateLimitBucket" ("key", "count", "resetAt", "updatedAt") VALUES ($1, 1, $2, NOW()), ($3, 1, $4, NOW())`,
      [activeBucketKey, oneHourFuture, expiredBucketKey, eightDaysAgo],
    )

    // Attempt DELETE as attainly_runtime
    const delFresh = await runtimePool.query(`DELETE FROM "AuthSession" WHERE id = $1`, [freshSessId])
    assert.equal(delFresh.rowCount, 0, 'attainly_runtime must NOT delete fresh AuthSession')

    const delOldExp = await runtimePool.query(`DELETE FROM "AuthSession" WHERE id = $1`, [oldExpSessId])
    assert.equal(delOldExp.rowCount, 1, 'attainly_runtime MUST delete AuthSession expired >7d ago')

    const delOldRev = await runtimePool.query(`DELETE FROM "AuthSession" WHERE id = $1`, [oldRevSessId])
    assert.equal(delOldRev.rowCount, 1, 'attainly_runtime MUST delete AuthSession revoked >7d ago')

    const delActiveBucket = await runtimePool.query(`DELETE FROM "RateLimitBucket" WHERE "key" = $1`, [activeBucketKey])
    assert.equal(delActiveBucket.rowCount, 0, 'attainly_runtime must NOT delete active RateLimitBucket')

    const delExpiredBucket = await runtimePool.query(`DELETE FROM "RateLimitBucket" WHERE "key" = $1`, [expiredBucketKey])
    assert.equal(delExpiredBucket.rowCount, 1, 'attainly_runtime MUST delete expired RateLimitBucket')

    // Prove rate limiting works under attainly_runtime (SELECT/INSERT/UPDATE preserved)
    const r1 = await checkSharedRateLimit(liveRlKey, 2, 60_000)
    const r2 = await checkSharedRateLimit(liveRlKey, 2, 60_000)
    const r3 = await checkSharedRateLimit(liveRlKey, 2, 60_000)
    assert.equal(r1.allowed, true)
    assert.equal(r2.allowed, true)
    assert.equal(r3.allowed, false)
  } finally {
    await adminPool.query(`DELETE FROM "RateLimitBucket" WHERE "key" IN ($1, $2, $3)`, [
      activeBucketKey,
      expiredBucketKey,
      liveRlKey,
    ]).catch(() => {})
    await adminPrisma.institution.deleteMany({ where: { id: instId } }).catch(() => {})
    await adminPrisma.$disconnect()
    await runtimePool.end()
    await adminPool.end()
  }
})

test('Step 0 #2 PG17: assignDepartmentCoordinator rejects FACULTY without record:verify and accepts DEPARTMENT_COORDINATOR', { skip: SKIP_REASON }, async () => {
  const adminPool = new Pool({ connectionString: PG17_ADMIN_URL, max: 2 })
  const adminPrisma = new PrismaClient({ adapter: new PrismaPg(adminPool) })
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`
  const instId = `st0_coord_${suffix}`
  const deptId = `${instId}_dept`
  const permId = `${instId}_perm_verify`
  const roleFacId = `${instId}_r_fac`
  const roleCoordId = `${instId}_r_coord`
  const facUserId = `${instId}_u_fac`
  const coordUserId = `${instId}_u_coord`

  try {
    await adminPrisma.institution.create({ data: { id: instId, name: 'Step0 Coord Test', slug: instId } })
    await adminPrisma.department.create({ data: { id: deptId, institutionId: instId, name: 'CSE', code: 'CSE' } })
    await adminPrisma.permission.create({
      data: { id: permId, institutionId: instId, key: 'record:verify', description: 'Verify records' },
    })
    await adminPrisma.role.createMany({
      data: [
        { id: roleFacId, institutionId: instId, key: 'FACULTY', name: 'Faculty' },
        { id: roleCoordId, institutionId: instId, key: 'DEPARTMENT_COORDINATOR', name: 'Coordinator' },
      ],
    })
    await adminPrisma.rolePermission.create({
      data: { institutionId: instId, roleId: roleCoordId, permissionId: permId },
    })
    await adminPrisma.user.createMany({
      data: [
        { id: facUserId, institutionId: instId, roleId: roleFacId, email: `fac.${suffix}@test.local`, firstName: 'F', lastName: 'User', isActive: true },
        { id: coordUserId, institutionId: instId, roleId: roleCoordId, email: `coord.${suffix}@test.local`, firstName: 'C', lastName: 'User', isActive: true },
      ],
    })

    const adminPrincipal = {
      userId: `${instId}_admin`,
      institutionId: instId,
      roleId: roleCoordId,
      permissions: ['department:manage'],
    }

    await assert.rejects(
      () => assignDepartmentCoordinator(adminPrincipal, deptId, facUserId),
      /record:verify/,
    )

    const updated = await assignDepartmentCoordinator(adminPrincipal, deptId, coordUserId)
    assert.equal(updated.coordinatorUserId, coordUserId)
  } finally {
    await adminPrisma.institution.deleteMany({ where: { id: instId } }).catch(() => {})
    await adminPrisma.$disconnect()
    await adminPool.end()
  }
})
