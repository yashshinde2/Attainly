import test from 'node:test'
import assert from 'node:assert/strict'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import { validateReportFilters } from '../lib/server/validate-report-filters'
import {
  createReportSnapshot,
  getReportSnapshotPayload,
  listReportSnapshots,
  runStudioReport,
} from '../lib/server/services/report-studio'
import { generateReportPackage } from '../lib/server/services/report-packages'

const PG17_ADMIN_URL = process.env.ATTAINLY_PG17_ADMIN_URL
const SKIP_REASON = !PG17_ADMIN_URL ? 'ATTAINLY_PG17_ADMIN_URL not set' : false

test('Sprint 2.1.2 B05: validateReportFilters strictly rejects non-boolean values for boolean flags', () => {
  for (const flag of ['includeUnverified', 'includeMissingActivityDates', 'exportAll'] as const) {
    assert.equal(validateReportFilters('CERTIFICATIONS', { [flag]: true })[flag], true)
    assert.equal(validateReportFilters('CERTIFICATIONS', { [flag]: false })[flag], false)
    assert.equal(validateReportFilters('CERTIFICATIONS', { [flag]: undefined })[flag], undefined)

    for (const bad of ['true', 'false', '0', '1', 0, 1, [], {}, 'yes']) {
      assert.throws(
        () => validateReportFilters('CERTIFICATIONS', { [flag]: bad as never }),
        /boolean/i,
        `Expected ${flag}=${JSON.stringify(bad)} to be rejected`,
      )
    }
  }
})

test('Sprint 2.1.2 B01/B02 PG17: empty nonconsecutive AY intersection returns 0 rows, future package excludes graduate outcomes & discloses all-time academics', { skip: SKIP_REASON }, async () => {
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

    const ays = await prisma.academicYear.findMany({
      where: { institutionId: inst.id },
      orderBy: { startDate: 'asc' },
    })
    if (ays.length >= 3) {
      const first = ays[0]
      const last = ays[ays.length - 1]
      const mid = ays[1]
      const midFrom = mid.startDate.toISOString().slice(0, 10)
      const midTo = mid.endDate.toISOString().slice(0, 10)

      // B01: Nonconsecutive [first, last] intersected with excluded middle year -> MUST be 0 rows!
      for (const preset of ['CERT_RESEARCH_PATENT', 'ACHIEVEMENTS', 'EVENTS'] as const) {
        const res = await runStudioReport(principal, preset, {
          academicYearIds: [first.id, last.id],
          dateFrom: midFrom,
          dateTo: midTo,
        })
        assert.equal(res.rows.length, 0, `${preset} must return 0 rows on disjoint AY intersection`)
        assert.equal(res.totalRows, 0, `${preset} totalRows must be 0 on disjoint AY intersection`)
        assert.ok(res.columns.length > 0, `${preset} must preserve columns on empty result`)
      }
    }

    // B02: 2090 future period MUST exclude historical graduate outcomes
    const instPkg = await generateReportPackage(principal, {
      packageKey: 'INSTITUTION_ANNUAL_REPORT',
      dateFrom: '2090-01-01',
      dateTo: '2090-02-01',
    })
    const instHigher = instPkg.sections.find((s) => s.title.toLowerCase().includes('higher') || s.id.toLowerCase().includes('higher') || s.id.toLowerCase().includes('outcome'))
    if (instHigher) {
      assert.equal(instHigher.totalRows, 0, 'INSTITUTION_ANNUAL_REPORT must exclude historical graduate outcome in 2090')
    }

    const placePkg = await generateReportPackage(principal, {
      packageKey: 'PLACEMENT_GRADUATE_OUTCOME_REPORT',
      dateFrom: '2090-01-01',
      dateTo: '2090-02-01',
    })
    const placeHigher = placePkg.sections.find((s) => s.title.toLowerCase().includes('higher') || s.id.toLowerCase().includes('higher') || s.id.toLowerCase().includes('outcome'))
    if (placeHigher) {
      assert.equal(placeHigher.totalRows, 0, 'PLACEMENT_GRADUATE_OUTCOME_REPORT must exclude historical graduate outcome in 2090')
    }

    // B02: STUDENT_ACADEMICS in DEPARTMENT_ANNUAL_REPORT must disclose all-time background
    const cse = await prisma.department.findFirst({ where: { institutionId: inst.id, code: 'CSE' } })
    assert.ok(cse)
    const deptPkg = await generateReportPackage(principal, {
      packageKey: 'DEPARTMENT_ANNUAL_REPORT',
      departmentId: cse.id,
      dateFrom: '2090-01-01',
      dateTo: '2090-02-01',
    })
    const acadSec = deptPkg.sections.find((s) => s.title.toLowerCase().includes('academic') || s.id.toLowerCase().includes('academic'))
    if (acadSec) {
      assert.match(acadSec.verificationScope, /All-time background/i, 'STUDENT_ACADEMICS must disclose all-time background')
    }
  } finally {
    await prisma.$disconnect()
    await pool.end()
  }
})

test('Sprint 2.1.2 B03/B04 PG17: default-filter coordinator snapshot is immediately readable, creator-scoped, revoked on removal, and paginates with zero duplicates', { skip: SKIP_REASON }, async () => {
  const pool = new Pool({ connectionString: PG17_ADMIN_URL, max: 2 })
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`
  const instId = `s212_snap_${suffix}`
  const permView = `${instId}_pv`
  const permManage = `${instId}_pm`
  const roleCoord = `${instId}_rc`
  const roleAdmin = `${instId}_ra`
  const deptCse = `${instId}_cse`
  const deptEce = `${instId}_ece`
  const coord1 = `${instId}_c1`
  const coord2 = `${instId}_c2`
  const admin = `${instId}_a1`

  try {
    await prisma.institution.create({ data: { id: instId, name: 'S212 Snap', slug: instId } })
    await prisma.permission.createMany({
      data: [
        { id: permView, institutionId: instId, key: 'report:view', description: 'View reports' },
        { id: permManage, institutionId: instId, key: 'user:manage', description: 'Manage users' },
      ],
    })
    await prisma.role.createMany({
      data: [
        { id: roleCoord, institutionId: instId, key: 'DEPARTMENT_COORDINATOR', name: 'Coord' },
        { id: roleAdmin, institutionId: instId, key: 'INSTITUTION_ADMIN', name: 'Admin' },
      ],
    })
    await prisma.rolePermission.createMany({
      data: [
        { institutionId: instId, roleId: roleCoord, permissionId: permView },
        { institutionId: instId, roleId: roleAdmin, permissionId: permView },
        { institutionId: instId, roleId: roleAdmin, permissionId: permManage },
      ],
    })
    await prisma.user.createMany({
      data: [
        { id: coord1, institutionId: instId, roleId: roleCoord, email: `c1.${suffix}@s212.test`, firstName: 'C1', lastName: 'U', isActive: true },
        { id: coord2, institutionId: instId, roleId: roleCoord, email: `c2.${suffix}@s212.test`, firstName: 'C2', lastName: 'U', isActive: true },
        { id: admin, institutionId: instId, roleId: roleAdmin, email: `a.${suffix}@s212.test`, firstName: 'A', lastName: 'U', isActive: true },
      ],
    })
    await prisma.department.createMany({
      data: [
        { id: deptCse, institutionId: instId, code: 'CSE', name: 'CSE', coordinatorUserId: coord1 },
        { id: deptEce, institutionId: instId, code: 'ECE', name: 'ECE', coordinatorUserId: coord2 },
      ],
    })

    const pCoord1 = { userId: coord1, institutionId: instId, roleId: roleCoord, permissions: ['report:view'] }
    const pCoord2 = { userId: coord2, institutionId: instId, roleId: roleCoord, permissions: ['report:view'] }
    const pAdmin = { userId: admin, institutionId: instId, roleId: roleAdmin, permissions: ['report:view', 'user:manage'] }

    // B03: Coordinator creates 3 snapshots using DEFAULT {} filters (no explicit departmentId)
    const sampleLive = await runStudioReport(pCoord1, 'ACHIEVEMENTS', {})
    const ids: string[] = []
    for (let i = 0; i < 3; i++) {
      const s = await createReportSnapshot(pCoord1, {
        name: `Default Filter Snap ${i + 1}`,
        result: sampleLive,
        filters: {},
      })
      ids.push(s.id)
    }

    // Immediate reopen succeeds for creator!
    for (const id of ids) {
      assert.ok(await getReportSnapshotPayload(pCoord1, id), 'Creator must reopen own default-filter snapshot immediately')
    }
    // Different coordinator is denied!
    assert.equal(await getReportSnapshotPayload(pCoord2, ids[0]), null)
    // Admin can access
    assert.ok(await getReportSnapshotPayload(pAdmin, ids[0]))

    // B04: Paginate limit=1 offset=0,1,2 -> strictly 3 distinct IDs, zero duplicates!
    const page0 = await listReportSnapshots(pCoord1, { limit: 1, offset: 0 })
    const page1 = await listReportSnapshots(pCoord1, { limit: 1, offset: 1 })
    const page2 = await listReportSnapshots(pCoord1, { limit: 1, offset: 2 })
    const page3 = await listReportSnapshots(pCoord1, { limit: 1, offset: 3 })
    assert.equal(page0.length, 1)
    assert.equal(page1.length, 1)
    assert.equal(page2.length, 1)
    assert.equal(page3.length, 0)
    const uniqueIds = new Set([page0[0].id, page1[0].id, page2[0].id])
    assert.equal(uniqueIds.size, 3, 'Pagination with limit=1 must return 3 distinct snapshot IDs with zero duplicates')

    // B03: Remove CSE from coord1 -> MUST deny all 3 snapshots immediately!
    await prisma.department.update({
      where: { institutionId_id: { institutionId: instId, id: deptCse } },
      data: { coordinatorUserId: null },
    })
    assert.equal(await getReportSnapshotPayload(pCoord1, ids[0]), null)
    assert.equal((await listReportSnapshots(pCoord1)).length, 0)
  } finally {
    await prisma.institution.deleteMany({ where: { id: instId } }).catch(() => {})
    await prisma.$disconnect()
    await pool.end()
  }
})
