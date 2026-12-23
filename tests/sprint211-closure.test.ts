import test from 'node:test'
import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import ExcelJS from 'exceljs'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import { REPORT_REGISTRY, type ReportEntityType } from '../lib/reporting-registry'
import { REPORT_PACKAGES } from '../lib/report-packages'
import { writeNativeXlsx } from '../lib/server/xlsx-export'
import {
  createReportSnapshot,
  getReportSnapshotPayload,
  listReportSnapshots,
  runStudioReport,
} from '../lib/server/services/report-studio'
import {
  deleteSavedReportDefinition,
  saveReportDefinition,
} from '../lib/server/services/reports'
import { generateReportPackage } from '../lib/server/services/report-packages'

const PG17_ADMIN_URL = process.env.ATTAINLY_PG17_ADMIN_URL
const SKIP_REASON = !PG17_ADMIN_URL ? 'ATTAINLY_PG17_ADMIN_URL not set' : false

test('Sprint 2.1.1 A02: writeNativeXlsx writes exact row count (no duplication) across 0/1/25/80/499/500/501/1200 rows', async () => {
  const columns = [
    { key: 'idx', label: 'Index' },
    { key: 'title', label: 'Title' },
  ]
  for (const count of [0, 1, 25, 80, 499, 500, 501, 1200]) {
    const storedRows = Array.from({ length: count }, (_, i) => ({
      idx: i + 1,
      title: `EVENT_${i + 1}`,
    }))
    const pass = new PassThrough()
    const chunks: Buffer[] = []
    pass.on('data', (c: Buffer) => chunks.push(c))
    const done = new Promise<void>((res, rej) => {
      pass.on('end', () => res())
      pass.on('error', rej)
    })

    // Exact same pattern as app/api/reports/export/route.ts snapshot branch
    await writeNativeXlsx(pass, async (writeBatch) => {
      for (let i = 0; i < storedRows.length; i += 500) {
        await writeBatch(columns, storedRows.slice(i, i + 500))
      }
      return {
        entityType: 'EVENTS',
        title: 'Snapshot Test',
        subtitle: 'Test',
        columns,
        rows: [],
        totalRows: storedRows.length,
        generatedAt: '2026-12-23T00:00:00.000Z',
      }
    })
    await done

    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(Buffer.concat(chunks) as never)
    const ws = wb.getWorksheet('Report Data')
    assert.ok(ws, `Missing Report Data sheet for count=${count}`)
    assert.equal(ws.rowCount - 1, count, `Expected ${count} data rows, got ${ws.rowCount - 1}`)
    if (count > 0) {
      assert.equal(ws.getRow(2).getCell(2).value, 'EVENT_1')
      assert.equal(ws.getRow(count + 1).getCell(2).value, `EVENT_${count}`)
    }
  }
})

test('Sprint 2.1.1 A01 PG17: snapshot authorization revalidates current department scope on read and list', { skip: SKIP_REASON }, async () => {
  const pool = new Pool({ connectionString: PG17_ADMIN_URL, max: 2 })
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`
  const instId = `s211_a01_${suffix}`
  const permId = `${instId}_p`
  const roleCoordId = `${instId}_rc`
  const roleAdminId = `${instId}_ra`
  const permManageId = `${instId}_pm`
  const deptCseId = `${instId}_cse`
  const deptEceId = `${instId}_ece`
  const coordUserId = `${instId}_u_coord`
  const adminUserId = `${instId}_u_admin`

  try {
    await prisma.institution.create({ data: { id: instId, name: 'S211 A01', slug: instId } })
    await prisma.permission.createMany({
      data: [
        { id: permId, institutionId: instId, key: 'report:view', description: 'View reports' },
        { id: permManageId, institutionId: instId, key: 'user:manage', description: 'Manage users' },
      ],
    })
    await prisma.role.createMany({
      data: [
        { id: roleCoordId, institutionId: instId, key: 'DEPARTMENT_COORDINATOR', name: 'Coord' },
        { id: roleAdminId, institutionId: instId, key: 'INSTITUTION_ADMIN', name: 'Admin' },
      ],
    })
    await prisma.rolePermission.createMany({
      data: [
        { institutionId: instId, roleId: roleCoordId, permissionId: permId },
        { institutionId: instId, roleId: roleAdminId, permissionId: permId },
        { institutionId: instId, roleId: roleAdminId, permissionId: permManageId },
      ],
    })
    await prisma.user.createMany({
      data: [
        { id: coordUserId, institutionId: instId, roleId: roleCoordId, email: `c.${suffix}@s211.test`, firstName: 'C', lastName: 'User', isActive: true },
        { id: adminUserId, institutionId: instId, roleId: roleAdminId, email: `a.${suffix}@s211.test`, firstName: 'A', lastName: 'User', isActive: true },
      ],
    })
    await prisma.department.createMany({
      data: [
        { id: deptCseId, institutionId: instId, code: 'CSE', name: 'CSE', coordinatorUserId: coordUserId },
        { id: deptEceId, institutionId: instId, code: 'ECE', name: 'ECE' },
      ],
    })

    const coordPrincipal = { userId: coordUserId, institutionId: instId, roleId: roleCoordId, permissions: ['report:view'] }
    const adminPrincipal = { userId: adminUserId, institutionId: instId, roleId: roleAdminId, permissions: ['report:view', 'user:manage'] }

    // 1. Coordinator creates CSE snapshot
    const cseLive = await runStudioReport(coordPrincipal, 'EVENTS', { departmentId: deptCseId })
    const cseSnap = await createReportSnapshot(coordPrincipal, {
      name: 'CSE Snapshot',
      result: cseLive,
      filters: { departmentId: deptCseId },
    })
    // Admin creates institution-wide snapshot
    const instLive = await runStudioReport(adminPrincipal, 'EVENTS', {})
    const instSnap = await createReportSnapshot(adminPrincipal, {
      name: 'Inst-wide Snapshot',
      result: instLive,
      filters: {},
    })

    // Authorized creator can read CSE snapshot, cannot read inst-wide snapshot
    assert.ok(await getReportSnapshotPayload(coordPrincipal, cseSnap.id))
    assert.equal(await getReportSnapshotPayload(coordPrincipal, instSnap.id), null)

    // 2. Department removal: coordinator loses CSE -> MUST be denied both read & list!
    await prisma.department.update({
      where: { institutionId_id: { institutionId: instId, id: deptCseId } },
      data: { coordinatorUserId: null },
    })
    assert.equal(await getReportSnapshotPayload(coordPrincipal, cseSnap.id), null, 'Unassigned coordinator must be denied own CSE snapshot')
    const listAfterRemoval = await listReportSnapshots(coordPrincipal)
    assert.equal(listAfterRemoval.length, 0, 'Unassigned coordinator must not see CSE snapshot in list')

    // 3. Reassignment to ECE -> STILL denied CSE snapshot!
    await prisma.department.update({
      where: { institutionId_id: { institutionId: instId, id: deptEceId } },
      data: { coordinatorUserId: coordUserId },
    })
    assert.equal(await getReportSnapshotPayload(coordPrincipal, cseSnap.id), null, 'Reassigned ECE coordinator must be denied CSE snapshot')
    assert.equal((await listReportSnapshots(coordPrincipal)).some((s) => s.id === cseSnap.id), false)

    // 4. Cross-institution denial
    assert.equal(
      await getReportSnapshotPayload({ userId: adminUserId, institutionId: 'other_inst', roleId: roleAdminId, permissions: ['report:view', 'user:manage'] }, cseSnap.id),
      null,
    )
    // Admin in same institution can still read both
    assert.ok(await getReportSnapshotPayload(adminPrincipal, cseSnap.id))
    assert.ok(await getReportSnapshotPayload(adminPrincipal, instSnap.id))
  } finally {
    await prisma.institution.deleteMany({ where: { id: instId } }).catch(() => {})
    await prisma.$disconnect()
    await pool.end()
  }
})

test('Sprint 2.1.1 A03/A04/A05/A06 PG17: 20/20 saved reports, FACULTY_WORKLOAD AY, multi-filter parity, and period-filtered packages', { skip: SKIP_REASON }, async () => {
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
    const cse = await prisma.department.findFirst({ where: { institutionId: inst.id, code: 'CSE' } })
    assert.ok(cse)
    const ay = await prisma.academicYear.findFirst({ where: { institutionId: inst.id }, orderBy: { startDate: 'desc' } })
    assert.ok(ay)

    // A04: All 20 registered presets can be saved and deleted
    const presets = Object.keys(REPORT_REGISTRY) as ReportEntityType[]
    assert.equal(presets.length, 20)
    for (const preset of presets) {
      const saved = await saveReportDefinition({
        principal,
        data: { name: `S211 Save ${preset}`, entityType: preset, filters: {} },
      })
      assert.equal(saved.entityType, preset)
      await deleteSavedReportDefinition({ principal, id: saved.id })
    }

    // A05: FACULTY_WORKLOAD accepts academicYearId and matches independent SQL count
    const wlRes = await runStudioReport(principal, 'FACULTY_WORKLOAD', { academicYearId: ay.id, exportAll: true })
    const wlDbCount: number = await prisma.facultyTeachingLoad.count({
      where: { institutionId: inst.id, academicYear: ay.label },
    })
    assert.equal(wlRes.totalRows, wlDbCount, 'FACULTY_WORKLOAD academicYearId count must match SQL')
    assert.equal(wlRes.rows.length, wlDbCount, 'FACULTY_WORKLOAD exportAll rows must match SQL')

    // A06: departmentId vs departmentIds parity on CERT_RESEARCH_PATENT
    const singleDept = await runStudioReport(principal, 'CERT_RESEARCH_PATENT', { departmentId: cse.id })
    const multiDept = await runStudioReport(principal, 'CERT_RESEARCH_PATENT', { departmentIds: [cse.id] })
    assert.deepEqual(multiDept.rows, singleDept.rows, 'departmentIds must match departmentId')

    // A06: Invalid/foreign academicYearId MUST be rejected
    await assert.rejects(
      () => runStudioReport(principal, 'CERT_RESEARCH_PATENT', { academicYearId: 'nonexistent-ay-id-999' }),
      /invalid or outside this institution/i,
    )

    // A03: Period-filtered packages succeed for both academicYearId and future date range separately
    for (const pkgKey of ['DEPARTMENT_ANNUAL_REPORT', 'INSTITUTION_ANNUAL_REPORT', 'PLACEMENT_GRADUATE_OUTCOME_REPORT'] as const) {
      assert.ok(REPORT_PACKAGES[pkgKey])
      const pkgAy = await generateReportPackage(principal, {
        packageKey: pkgKey,
        departmentId: pkgKey === 'DEPARTMENT_ANNUAL_REPORT' ? cse.id : undefined,
        academicYearId: ay.id,
      })
      assert.ok(pkgAy.sections.length > 0, `${pkgKey} must return sections for academicYearId`)

      const pkgFuture = await generateReportPackage(principal, {
        packageKey: pkgKey,
        departmentId: pkgKey === 'DEPARTMENT_ANNUAL_REPORT' ? cse.id : undefined,
        dateFrom: '2090-01-01',
        dateTo: '2090-12-31',
      })
      assert.ok(pkgFuture.sections.length > 0, `${pkgKey} must return sections under future period`)
    }
  } finally {
    await prisma.$disconnect()
    await pool.end()
  }
})
