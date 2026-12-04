import { createRequire } from 'node:module'
import * as path from 'node:path'
const require = createRequire(path.join(process.cwd(), 'package.json'))
const { Pool } = require('pg')
const { PrismaPg } = require('@prisma/adapter-pg')
import { PrismaClient } from '../../generated/prisma/client'
import { listAdminStudentsDirectory } from '../../lib/server/services/admin-command'
import { runStudioReport } from '../../lib/server/services/report-studio'

const PG17_ADMIN = process.env.ATTAINLY_PG17_ADMIN_URL
if (!PG17_ADMIN) throw new Error('ATTAINLY_PG17_ADMIN_URL is required.')

function pct(arr: number[], p: number): number {
  const s = [...arr].sort((a, b) => a - b)
  return Number(s[Math.min(s.length - 1, Math.floor(s.length * p))].toFixed(1))
}

async function main() {
  const adminPool = new Pool({ connectionString: PG17_ADMIN, max: 10 })
  const ap = new PrismaClient({ adapter: new PrismaPg(adminPool) })
  const instId = `scale_bench_${Date.now()}`
  const roleAdminId = `${instId}_r_admin`
  const roleStuId = `${instId}_r_stu`
  const deptId = `${instId}_dept_cse`
  const adminUserId = `${instId}_u_admin`

  const adminPrincipal = {
    institutionId: instId,
    userId: adminUserId,
    roleId: roleAdminId,
    roleKey: 'INSTITUTION_ADMIN',
    email: 'admin@scale.test',
    name: 'Scale Admin',
    permissions: ['report:view', 'user:manage', 'institution:manage'],
  }

  try {
    await ap.institution.create({ data: { id: instId, name: 'Scale Bench', slug: instId } })
    await ap.role.createMany({
      data: [
        { id: roleAdminId, institutionId: instId, key: 'INSTITUTION_ADMIN', name: 'Admin' },
        { id: roleStuId, institutionId: instId, key: 'STUDENT', name: 'Student' },
      ],
    })
    await ap.department.create({ data: { id: deptId, institutionId: instId, code: 'CSE', name: 'CSE' } })
    await ap.user.create({
      data: { id: adminUserId, institutionId: instId, roleId: roleAdminId, email: 'admin@scale.test', firstName: 'Scale', lastName: 'Admin', isActive: true },
    })

    const targets = [1200, 3000, 5000, 10000]
    let current = 0
    const results: Array<Record<string, unknown>> = []

    for (const target of targets) {
      const toAdd = target - current
      const usersBatch: Array<{ id: string; institutionId: string; roleId: string; email: string; firstName: string; lastName: string; isActive: boolean }> = []
      const profilesBatch: Array<{ id: string; institutionId: string; userId: string; enrollmentNumber: string; departmentId: string; admissionYear: number; currentSemester: number }> = []
      const achBatch: Array<{ institutionId: string; studentProfileId: string; departmentId: string; title: string; category: 'TECHNICAL'; categoryCode: string; status: 'PARTICIPATION'; verificationStatus: 'VERIFIED'; awardedAt: Date }> = []

      for (let i = current; i < target; i++) {
        const uid = `${instId}_u_${i}`
        const spid = `${instId}_sp_${i}`
        usersBatch.push({
          id: uid,
          institutionId: instId,
          roleId: roleStuId,
          email: `stu${i}@scale.test`,
          firstName: `Student`,
          lastName: `${i}`,
          isActive: false,
        })
        profilesBatch.push({
          id: spid,
          institutionId: instId,
          userId: uid,
          enrollmentNumber: `SC-${String(i).padStart(5, '0')}`,
          departmentId: deptId,
          admissionYear: 2023 + (i % 4),
          currentSemester: 1 + ((i % 4) * 2),
        })
        achBatch.push({
          institutionId: instId,
          studentProfileId: spid,
          departmentId: deptId,
          title: `Scale Event ${i % 50}`,
          category: 'TECHNICAL',
          categoryCode: 'TECHNICAL',
          status: 'PARTICIPATION',
          verificationStatus: 'VERIFIED',
          awardedAt: new Date('2026-02-15T00:00:00Z'),
        })
      }

      for (let j = 0; j < usersBatch.length; j += 2000) {
        await ap.user.createMany({ data: usersBatch.slice(j, j + 2000) })
        await ap.studentProfile.createMany({ data: profilesBatch.slice(j, j + 2000) })
        await ap.achievement.createMany({ data: achBatch.slice(j, j + 2000) })
      }
      current = target

      // Warmup
      await listAdminStudentsDirectory({ principal: adminPrincipal, page: 1, pageSize: 15 })
      await runStudioReport(adminPrincipal, 'ACHIEVEMENTS', { page: 1, pageSize: 25 })

      const dirTimes: number[] = []
      const repTimes: number[] = []
      for (let r = 0; r < 5; r++) {
        const t0 = performance.now()
        await listAdminStudentsDirectory({ principal: adminPrincipal, page: r + 1, pageSize: 15 })
        dirTimes.push(performance.now() - t0)

        const t1 = performance.now()
        await runStudioReport(adminPrincipal, 'ACHIEVEMENTS', { page: r + 1, pageSize: 25 })
        repTimes.push(performance.now() - t1)
      }

      const conc25Times: number[] = []
      await Promise.all(
        Array.from({ length: 25 }, async (_, idx) => {
          const t0 = performance.now()
          await listAdminStudentsDirectory({ principal: adminPrincipal, page: (idx % 5) + 1, pageSize: 15 })
          conc25Times.push(performance.now() - t0)
        }),
      )

      const memMb = Math.round(process.memoryUsage().rss / 1024 / 1024)
      results.push({
        students: target,
        dir_p50_ms: pct(dirTimes, 0.5),
        dir_p95_ms: pct(dirTimes, 0.95),
        report_p50_ms: pct(repTimes, 0.5),
        report_p95_ms: pct(repTimes, 0.95),
        conc25_p50_ms: pct(conc25Times, 0.5),
        conc25_p95_ms: pct(conc25Times, 0.95),
        rss_mb: memMb,
      })
    }

    const dbStat = await adminPool.query(
      `SELECT pg_size_pretty(pg_database_size(current_database())) AS db_size,
              (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database()) AS active_conns`,
    )
    console.log('SCALE_BENCH:', JSON.stringify({ results, dbStat: dbStat.rows[0] }, null, 2))
  } finally {
    await ap.institution.deleteMany({ where: { id: instId } })
    await ap.$disconnect()
    await adminPool.end()
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
