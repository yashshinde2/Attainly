import test from 'node:test'
import assert from 'node:assert/strict'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import { validateReportFilters } from '../lib/server/validate-report-filters'
import { certificationResearchPatentStats } from '../lib/server/services/reports'
import {
  createReportSnapshot,
  getReportSnapshotPayload,
  runStudioReport,
} from '../lib/server/services/report-studio'

const PG17_ADMIN_URL = process.env.ATTAINLY_PG17_ADMIN_URL
const SKIP_REASON = !PG17_ADMIN_URL ? 'ATTAINLY_PG17_ADMIN_URL not set' : false

test('Sprint 2.1 A05: validateReportFilters enforces threshold 1-100, rejects invalid/unsupported filters', () => {
  assert.equal(validateReportFilters('COMPLETENESS_LAGGARDS', { threshold: 1 }).threshold, 1)
  assert.equal(validateReportFilters('COMPLETENESS_LAGGARDS', { threshold: 50 }).threshold, 50)
  assert.equal(validateReportFilters('COMPLETENESS_LAGGARDS', { threshold: 100 }).threshold, 100)
  assert.deepEqual(validateReportFilters('COMPLETENESS_LAGGARDS', {}), {})

  for (const bad of [-5, 0, 1.5, 101, 150, 'abc' as never]) {
    assert.throws(
      () => validateReportFilters('COMPLETENESS_LAGGARDS', { threshold: bad }),
      /threshold|number/i,
      `Expected threshold=${String(bad)} to be rejected`,
    )
  }

  // Unsupported filter rejection
  assert.throws(
    () => validateReportFilters('VERIFICATION_AGING', { departmentId: 'dept_1' }),
    /not supported/i,
  )
  assert.throws(
    () => validateReportFilters('STUDENT_ACADEMICS', { academicYearId: 'ay_1' }),
    /not supported/i,
  )

  // Reversed date range rejection
  assert.throws(
    () => validateReportFilters('ACHIEVEMENTS', { dateFrom: '2026-06-01', dateTo: '2026-05-01' }),
    /cannot be after/i,
  )
})

test('Sprint 2.1 A01/A02/A06 PG17: faculty dept scoping, batch exclusion, and HACKATHONS exportLimit=10', { skip: SKIP_REASON }, async () => {
  const pool = new Pool({ connectionString: PG17_ADMIN_URL, max: 2 })
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
  try {
    const inst = await prisma.institution.findFirst({ where: { slug: 'dypsem-kolhapur-demo' } })
    assert.ok(inst, 'DYPSEM institution required')
    const admin = await prisma.user.findFirst({
      where: { institutionId: inst.id, role: { key: 'INSTITUTION_ADMIN' }, isActive: true },
      include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
    })
    assert.ok(admin, 'DYPSEM admin required')
    const principal = {
      userId: admin.id,
      institutionId: inst.id,
      roleId: admin.roleId,
      permissions: admin.role.rolePermissions.map((rp) => rp.permission.key),
    }

    // A01: Per-department verified Faculty Certification counts match independent DB query
    const depts = await prisma.department.findMany({
      where: { institutionId: inst.id },
      select: { id: true, code: true, name: true },
    })
    for (const dept of depts) {
      const dbCount: number = await prisma.facultyCertification.count({
        where: {
          institutionId: inst.id,
          verificationStatus: 'VERIFIED',
          facultyProfile: { departmentId: dept.id },
        },
      })
      const rows = await certificationResearchPatentStats({
        principal,
        departmentId: dept.id,
        verificationStatus: 'VERIFIED',
      })
      const reportedFacCert = rows
        .filter((r) => r.recordType === 'Faculty Certification')
        .reduce((s, r) => s + r.count, 0)
      assert.equal(reportedFacCert, dbCount, `Dept ${dept.code} faculty cert mismatch`)
    }

    // A01: Student-only batchYear filter excludes faculty records
    const batchRows = await certificationResearchPatentStats({
      principal,
      batchYear: 2024,
      verificationStatus: 'VERIFIED',
    })
    assert.equal(
      batchRows.some((r) => r.recordType.startsWith('Faculty ')),
      false,
      'Faculty rows must be excluded when student batchYear filter is set',
    )

    // A06: HACKATHONS explicit exportLimit=10 writes exactly 10 rows and preserves totalRows + truncated
    let written = 0
    const hackRes = await runStudioReport(
      principal,
      'HACKATHONS',
      { exportAll: true },
      async (_cols, rows) => {
        written += rows.length
      },
      10,
    )
    assert.equal(written, 10, 'HACKATHONS exportLimit=10 must write exactly 10 rows')
    assert.ok((hackRes.totalRows ?? 0) > 10, 'totalRows must reflect full matching set')
    assert.equal(hackRes.truncated, true, 'truncated must be true when totalRows > exportLimit')
  } finally {
    await prisma.$disconnect()
    await pool.end()
  }
})

test('Sprint 2.1 A04 PG17: saved snapshot payload remains immutable when live events change', { skip: SKIP_REASON }, async () => {
  const pool = new Pool({ connectionString: PG17_ADMIN_URL, max: 2 })
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`
  const instId = `s21_snap_${suffix}`
  const roleId = `${instId}_r`
  const permId = `${instId}_p`
  const deptId = `${instId}_d`
  const userId = `${instId}_u`
  const eventId = `${instId}_ev`

  try {
    await prisma.institution.create({ data: { id: instId, name: 'S21 Snap Inst', slug: instId } })
    await prisma.department.create({ data: { id: deptId, institutionId: instId, code: 'CSE', name: 'CSE' } })
    await prisma.permission.create({ data: { id: permId, institutionId: instId, key: 'report:view', description: 'View reports' } })
    await prisma.role.create({ data: { id: roleId, institutionId: instId, key: 'INSTITUTION_ADMIN', name: 'Admin' } })
    await prisma.rolePermission.create({ data: { institutionId: instId, roleId, permissionId: permId } })
    await prisma.user.create({
      data: { id: userId, institutionId: instId, roleId, email: `a.${suffix}@s21.test`, firstName: 'S', lastName: 'Admin', isActive: true },
    })
    await prisma.event.create({
      data: {
        id: eventId,
        institutionId: instId,
        departmentId: deptId,
        title: 'ORIGINAL_EVENT_TITLE',
        type: 'SEMINAR',
        categoryCode: 'SEMINAR',
        status: 'COMPLETED',
        startsAt: new Date('2026-03-01T10:00:00.000Z'),
        endsAt: new Date('2026-03-01T12:00:00.000Z'),
      },
    })
    const principal = { userId, institutionId: instId, roleId, permissions: ['report:view', 'user:manage'] }
    const liveBefore = await runStudioReport(principal, 'EVENTS', {})
    const snap = await createReportSnapshot(principal, {
      name: 'Immutable Events Snapshot',
      result: liveBefore,
      filters: {},
    })

    // Mutate live event title
    await prisma.event.update({
      where: { institutionId_id: { institutionId: instId, id: eventId } },
      data: { title: 'MODIFIED_LIVE_TITLE' },
    })

    // Stored snapshot payload retains original title
    const loaded = await getReportSnapshotPayload(principal, snap.id)
    const loadedRows = (loaded?.payload as { rows?: Array<Record<string, unknown>> })?.rows ?? []
    assert.ok(loadedRows.some((r) => r.title === 'ORIGINAL_EVENT_TITLE'))
    assert.equal(loadedRows.some((r) => r.title === 'MODIFIED_LIVE_TITLE'), false)

    // Live report reflects modified title
    const liveAfter = await runStudioReport(principal, 'EVENTS', {})
    assert.ok(liveAfter.rows.some((r) => r.title === 'MODIFIED_LIVE_TITLE'))

    // Cross-institution read denied
    const otherPrincipal = { userId: 'other', institutionId: 'other_inst', roleId: 'other_r', permissions: ['report:view'] }
    const denied = await getReportSnapshotPayload(otherPrincipal, snap.id)
    assert.equal(denied, null)
  } finally {
    await prisma.institution.deleteMany({ where: { id: instId } }).catch(() => {})
    await prisma.$disconnect()
    await pool.end()
  }
})
