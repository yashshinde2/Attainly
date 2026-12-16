import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import { apiErrorResponse, ClientError } from '../lib/server/api-error'
import { getAdminCommandOverview, listAdminStudentsDirectory } from '../lib/server/services/admin-command'
import {
  applyReviewerAssignmentRules,
  bulkDecideVerifications,
  listVerificationCenterQueuePaged,
} from '../lib/server/services/verification'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'

const TEST_PG17_URL = process.env.ATTAINLY_PG17_TEST_URL ?? ''
const ADMIN_PG17_URL = process.env.ATTAINLY_PG17_ADMIN_URL ?? TEST_PG17_URL

function hasPg17(): boolean {
  return TEST_PG17_URL.startsWith('postgresql://') || TEST_PG17_URL.startsWith('postgres://')
}

async function buildPrincipalByEmail(prisma: PrismaClient, email: string): Promise<AuthenticatedPrincipal> {
  const user = await prisma.user.findFirst({
    where: { email },
  })
  assert.ok(user, `Expected user ${email} in PG17 fixture`)
  const rolePerms = await prisma.rolePermission.findMany({
    where: { institutionId: user.institutionId, roleId: user.roleId },
    include: { permission: true },
  })
  return {
    userId: user.id,
    institutionId: user.institutionId,
    roleId: user.roleId,
    permissions: rolePerms.map((rp) => rp.permission.key),
  }
}

describe('Phase 13C.9A — Runtime Behavioral Acceptance (A01–A04)', { skip: !hasPg17() }, () => {
  it('A01: bulkDecideVerifications returns ClientError 400 (never 500) for 0/51 items and sanitizes mixed batch errors', async () => {
    const pool = new Pool({ connectionString: TEST_PG17_URL })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    try {
      const admin = await buildPrincipalByEmail(prisma, 'admin@dypsem.attainly.demo')

      // 0 items -> HTTP 400
      let zeroErr: unknown
      try {
        await bulkDecideVerifications({ principal: admin, items: [], decision: 'VERIFIED' })
      } catch (e) {
        zeroErr = e
      }
      assert.ok(zeroErr instanceof ClientError)
      assert.equal(apiErrorResponse(zeroErr, 'fallback').status, 400)

      // 51 items -> HTTP 400 (must NOT be intercepted as SQL "SELECT" 500)
      const items51 = Array.from({ length: 51 }, (_, idx) => ({
        itemType: 'ACHIEVEMENT' as const,
        itemId: `fake_${idx}`,
        expectedVersion: 1,
      }))
      let overErr: unknown
      try {
        await bulkDecideVerifications({ principal: admin, items: items51, decision: 'VERIFIED' })
      } catch (e) {
        overErr = e
      }
      assert.ok(overErr instanceof ClientError)
      const res51 = apiErrorResponse(overErr, 'fallback')
      assert.equal(res51.status, 400)
      const body51 = (await res51.json()) as { error: string }
      assert.ok(body51.error.includes('1 and 50'))

      // Mixed batch with non-existent ID -> safe per-record error, zero 500
      const mixed = await bulkDecideVerifications({
        principal: admin,
        items: [{ itemType: 'ACHIEVEMENT', itemId: 'nonexistent_id_13c9a', expectedVersion: 1 }],
        decision: 'VERIFIED',
      })
      assert.equal(mixed.succeededCount, 0)
      assert.equal(mixed.failedCount, 1)
      assert.equal(mixed.results[0]?.status, 'FAILED')
      assert.ok(mixed.results[0]?.error && !/SELECT|prisma\.|postgres/i.test(mixed.results[0].error))
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('A03/A04: KPI counts match scoped verification queue and placement drill-downs across Admin and Coordinator', async () => {
    const pool = new Pool({ connectionString: TEST_PG17_URL })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    try {
      const admin = await buildPrincipalByEmail(prisma, 'admin@dypsem.attainly.demo')
      const coord = await buildPrincipalByEmail(prisma, 'coordinator.cse@dypsem.attainly.demo')

      // 1. All departments, all years
      const [overviewAll, queueAll, placedAll] = await Promise.all([
        getAdminCommandOverview({ principal: admin }),
        listVerificationCenterQueuePaged({ principal: admin, limit: 50, offset: 0 }),
        listAdminStudentsDirectory({ principal: admin, placementStatus: 'GRADUATE_PLACED', page: 1, pageSize: 15 }),
      ])
      assert.equal(overviewAll.pendingVerificationsCount, queueAll.totalCount)
      assert.equal(overviewAll.placementOutcomes.placedOutcomeCount, placedAll.total)
      assert.equal(queueAll.items.length, Math.min(50, queueAll.totalCount))

      // 2. Single department (CSE)
      const cseDept = await prisma.department.findFirst({
        where: { institutionId: admin.institutionId, code: 'CSE' },
        select: { id: true },
      })
      assert.ok(cseDept)
      const [overviewCse, queueCse, placedCse] = await Promise.all([
        getAdminCommandOverview({ principal: admin, departmentId: cseDept.id }),
        listVerificationCenterQueuePaged({ principal: admin, departmentId: cseDept.id, limit: 50, offset: 0 }),
        listAdminStudentsDirectory({
          principal: admin,
          departmentId: cseDept.id,
          placementStatus: 'GRADUATE_PLACED',
          page: 1,
          pageSize: 15,
        }),
      ])
      assert.equal(overviewCse.pendingVerificationsCount, queueCse.totalCount)
      assert.equal(overviewCse.placementOutcomes.placedOutcomeCount, placedCse.total)

      // 3. Coordinator scope
      const [coordOverview, coordQueue] = await Promise.all([
        getAdminCommandOverview({ principal: coord }),
        listVerificationCenterQueuePaged({ principal: coord, limit: 50, offset: 0 }),
      ])
      assert.equal(coordOverview.pendingVerificationsCount, coordQueue.totalCount)
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('A02: applyReviewerAssignmentRules processes eligible unassigned records beyond the first 100 items', async () => {
    const pool = new Pool({ connectionString: TEST_PG17_URL })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    const adminPool = new Pool({ connectionString: ADMIN_PG17_URL })
    const adminPrisma = new PrismaClient({ adapter: new PrismaPg(adminPool) })
    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    let instId: string | null = null

    try {
      const inst = await adminPrisma.institution.create({
        data: { name: `AutoAssign Inst ${suffix}`, slug: `aa-${suffix}` },
      })
      instId = inst.id
      const [roleAdmin, roleStu] = await Promise.all([
        adminPrisma.role.create({ data: { institutionId: inst.id, name: 'Admin', key: 'INSTITUTION_ADMIN' } }),
        adminPrisma.role.create({ data: { institutionId: inst.id, name: 'Student', key: 'STUDENT' } }),
      ])
      const verifyPerm = await adminPrisma.permission.create({
        data: { institutionId: inst.id, key: 'record:verify', description: 'Verify records' },
      })
      await adminPrisma.rolePermission.create({
        data: { institutionId: inst.id, roleId: roleAdmin.id, permissionId: verifyPerm.id },
      })

      const dept = await adminPrisma.department.create({
        data: { institutionId: inst.id, name: 'Computer Science', code: 'CSE' },
      })
      const [adminUser, stuUser] = await Promise.all([
        adminPrisma.user.create({
          data: {
            institutionId: inst.id,
            roleId: roleAdmin.id,
            email: `aa-admin-${suffix}@example.com`,
            firstName: 'Auto',
            lastName: 'Admin',
            mustChangePassword: false,
          },
        }),
        adminPrisma.user.create({
          data: {
            institutionId: inst.id,
            roleId: roleStu.id,
            email: `aa-stu-${suffix}@example.com`,
            firstName: 'Auto',
            lastName: 'Student',
            mustChangePassword: false,
          },
        }),
      ])
      const sp = await adminPrisma.studentProfile.create({
        data: {
          institutionId: inst.id,
          userId: stuUser.id,
          departmentId: dept.id,
          enrollmentNumber: `AA-${suffix}`,
        },
      })

      const principal: AuthenticatedPrincipal = {
        userId: adminUser.id,
        institutionId: inst.id,
        roleId: roleAdmin.id,
        permissions: ['record:verify', 'user:manage'],
      }

      // Create 120 pending achievements: newest 105 already assigned, oldest 15 unassigned
      const baseTime = Date.now()
      const createdIds: string[] = []
      for (let i = 0; i < 120; i += 1) {
        const ach = await adminPrisma.achievement.create({
          data: {
            institutionId: inst.id,
            studentProfileId: sp.id,
            title: `Pending Item ${i}`,
            category: 'TECHNICAL',
            status: 'PARTICIPATION',
            verificationStatus: 'PENDING',
            createdAt: new Date(baseTime - i * 1000),
          },
        })
        createdIds.push(ach.id)
      }

      // Pre-assign the newest 105 items
      await adminPrisma.verificationAssignment.createMany({
        data: createdIds.slice(0, 105).map((id) => ({
          institutionId: inst.id,
          itemType: 'ACHIEVEMENT',
          itemId: id,
          assignedToUserId: adminUser.id,
          assignedByUserId: adminUser.id,
        })),
      })

      await adminPrisma.reviewerAssignmentRule.create({
        data: {
          institutionId: inst.id,
          departmentId: dept.id,
          itemType: 'ALL',
          reviewerUserId: adminUser.id,
          priority: 10,
          isActive: true,
        },
      })

      const firstRun = await applyReviewerAssignmentRules(principal)
      assert.equal(firstRun.assignedCount, 15)

      const secondRun = await applyReviewerAssignmentRules(principal)
      assert.equal(secondRun.assignedCount, 0)
    } finally {
      if (instId) {
        await adminPrisma.institution.delete({ where: { id: instId } }).catch(() => {})
      }
      await adminPrisma.$disconnect()
      await adminPool.end()
      await prisma.$disconnect()
      await pool.end()
    }
  })
})
