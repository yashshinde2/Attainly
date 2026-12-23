import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import { prisma } from '../lib/server/db'
import { PrismaInstitutionUserRepository } from '../lib/server/repositories/institution-user-repository'
import { listReportSnapshots, getReportSnapshotPayload } from '../lib/server/services/report-studio'
import { getAdminCommandOverview } from '../lib/server/services/admin-command'
import { getCachedOverview, setCachedOverview } from '../lib/server/overview-cache'

describe('Phase 13D.4A & 13D.5 — Regression Closure, Scale & Concurrency', () => {
  it('A02: listUsersPaged handles 0/1/24/25/26/49/50/51, identical timestamps, clamping, and EXPLAIN plan', async () => {
    const repo = new PrismaInstitutionUserRepository()
    const inst = await prisma.institution.findFirst({ where: { slug: { contains: 'dypsem' } } })
    assert.ok(inst, 'DYPSEM institution must exist in isolated PG17')

    // Clamping out-of-range page
    const clamped = await repo.listUsersPaged({
      institutionId: inst.id,
      page: 99999,
      pageSize: 25,
    })
    const expectedTotalPages = Math.max(1, Math.ceil(clamped.total / 25))
    assert.equal(clamped.page, expectedTotalPages)
    assert.ok(clamped.items.length > 0)

    // Empty search result
    const emptyRes = await repo.listUsersPaged({
      institutionId: inst.id,
      q: 'no_such_user_13d4a_xyz',
      page: 5,
      pageSize: 25,
    })
    assert.equal(emptyRes.total, 0)
    assert.equal(emptyRes.page, 1)
    assert.equal(emptyRes.items.length, 0)

    // Verify deterministic pagination across pages 1..3 (zero duplicates/gaps even with identical createdAt)
    const p1 = await repo.listUsersPaged({ institutionId: inst.id, page: 1, pageSize: 25 })
    const p2 = await repo.listUsersPaged({ institutionId: inst.id, page: 2, pageSize: 25 })
    const p3 = await repo.listUsersPaged({ institutionId: inst.id, page: 3, pageSize: 25 })
    const allIds = [...p1.items, ...p2.items, ...p3.items].map((u) => u.id)
    assert.equal(new Set(allIds).size, allIds.length, 'No repeated user IDs across pages')

    // Synthetic edge counts (0, 1, 24, 25, 26, 49, 50, 51) in isolated institution (fixture via admin connection)
    const adminUrl = process.env.ATTAINLY_PG17_ADMIN_URL || process.env.DIRECT_URL || process.env.DATABASE_URL!
    const adminPool = new Pool({ connectionString: adminUrl, max: 1 })
    const adminPrisma = new PrismaClient({ adapter: new PrismaPg(adminPool) })
    const tmpInst = await adminPrisma.institution.create({
      data: { name: `13D4A Edge Inst ${Date.now()}`, slug: `edge-13d4a-${Date.now()}` },
    })
    const role = await adminPrisma.role.create({
      data: { institutionId: tmpInst.id, key: 'STUDENT', name: 'Student' },
    })
    const sameTs = new Date('2026-01-01T00:00:00.000Z')
    try {
      for (const targetCount of [0, 1, 24, 25, 26, 49, 50, 51]) {
        const cur = await adminPrisma.user.count({ where: { institutionId: tmpInst.id } })
        for (let i = cur; i < targetCount; i++) {
          await adminPrisma.user.create({
            data: {
              institutionId: tmpInst.id,
              roleId: role.id,
              email: `edge${i}@test.local`,
              firstName: 'Edge',
              lastName: `U${i}`,
              createdAt: sameTs,
            },
          })
        }
        const seen = new Set<string>()
        const pages = Math.max(1, Math.ceil(targetCount / 25))
        for (let p = 1; p <= pages; p++) {
          const res = await repo.listUsersPaged({ institutionId: tmpInst.id, page: p, pageSize: 25 })
          assert.equal(res.total, targetCount)
          for (const item of res.items) seen.add(item.id)
        }
        assert.equal(seen.size, targetCount, `All ${targetCount} users with identical createdAt must appear once`)
      }
    } finally {
      await adminPrisma.user.deleteMany({ where: { institutionId: tmpInst.id } })
      await adminPrisma.role.deleteMany({ where: { institutionId: tmpInst.id } })
      await adminPrisma.institution.delete({ where: { id: tmpInst.id } })
      await adminPrisma.$disconnect()
      await adminPool.end()
    }

    // Actual EXPLAIN ANALYZE on PG17 for User search
    const plan = await prisma.$queryRaw<Array<{ 'QUERY PLAN': string }>>`
      EXPLAIN (ANALYZE, FORMAT TEXT)
      SELECT id, email FROM "User"
      WHERE institution_id = ${inst.id}
        AND (email ILIKE '%faculty.cse.rich%' OR "firstName" ILIKE '%faculty.cse.rich%')
      ORDER BY "isActive" DESC, "createdAt" DESC, id ASC
      LIMIT 25
    `
    assert.ok(plan.length > 0)
    console.log('A02_EXPLAIN_PLAN:', plan.map((r) => r['QUERY PLAN']).join(' | '))
  })

  it('A03 & A06: Report snapshot pagination/on-demand payload & multi-worker cache freshness', async () => {
    setCachedOverview('test::key', { stale: true })
    assert.equal(getCachedOverview('test::key'), null, 'Cross-request overview cache must be disabled for multi-worker freshness')

    const inst = await prisma.institution.findFirst({ where: { slug: { contains: 'dypsem' } } })
    assert.ok(inst, 'DYPSEM institution must exist in isolated PG17')
    const admin = await prisma.user.findFirst({
      where: { institutionId: inst.id, role: { key: 'INSTITUTION_ADMIN' }, isActive: true },
      include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
    })
    assert.ok(admin, 'DYPSEM admin must exist')
    const principal = {
      userId: admin.id,
      institutionId: inst.id,
      roleId: admin.roleId,
      permissions: admin.role.rolePermissions.map((rp) => rp.permission.key),
    }

    const snaps = await listReportSnapshots(principal, { offset: 0, limit: 20 })
    assert.ok(Array.isArray(snaps))
    if (snaps[0]) {
      assert.equal('payload' in snaps[0], false, 'Initial listReportSnapshots must omit heavy payload')
      const full = await getReportSnapshotPayload(principal, snaps[0].id)
      assert.ok(full?.payload !== undefined)
    }
  })

  it('Phase 13D.5: Concurrency 1/5/20/50 mixed institutional workload on PG17 (DYPSEM 1,200+ students)', async () => {
    const inst = await prisma.institution.findFirst({ where: { slug: { contains: 'dypsem' } } })
    assert.ok(inst, 'DYPSEM institution must exist in isolated PG17')
    const admin = await prisma.user.findFirst({
      where: { institutionId: inst.id, role: { key: 'INSTITUTION_ADMIN' }, isActive: true },
      include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
    })
    assert.ok(admin, 'DYPSEM admin must exist')
    const principal = {
      userId: admin.id,
      institutionId: inst.id,
      roleId: admin.roleId,
      permissions: admin.role.rolePermissions.map((rp) => rp.permission.key),
    }
    const repo = new PrismaInstitutionUserRepository()

    const scaleSummary: Array<{ concurrency: number; p50Ms: number; p95Ms: number; errors: number }> = []
    for (const c of [1, 5, 20, 50]) {
      const durations: number[] = []
      let errors = 0
      await Promise.all(
        Array.from({ length: c }, async (_, idx) => {
          const t0 = performance.now()
          try {
            if (idx % 2 === 0) {
              await getAdminCommandOverview({ principal })
            } else {
              await repo.listUsersPaged({ institutionId: inst.id, q: 'cse', page: 1, pageSize: 25 })
            }
          } catch (err) {
            errors += 1
            if (errors <= 3) {
              console.error(`13D5_CONCURRENCY_ERROR c=${c} idx=${idx}:`, err instanceof Error ? err.message : err)
            }
          } finally {
            durations.push(Math.round(performance.now() - t0))
          }
        }),
      )
      durations.sort((a, b) => a - b)
      scaleSummary.push({
        concurrency: c,
        p50Ms: durations[Math.floor(durations.length * 0.5)] ?? 0,
        p95Ms: durations[Math.min(durations.length - 1, Math.ceil(durations.length * 0.95) - 1)] ?? 0,
        errors,
      })
      assert.equal(errors, 0, `Concurrency ${c} must have 0 errors`)
    }
    console.log('13D5_CONCURRENCY_SUMMARY:', JSON.stringify(scaleSummary))
  })
})
