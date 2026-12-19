import test from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import { prisma } from '../lib/server/db'
import { REPORT_REGISTRY } from '../lib/reporting-registry'
import { getEventReportsSummary } from '../lib/server/services/event'
import { computeEventParticipationMetrics } from '../lib/server/services/reporting-math'
import { runStudioReport } from '../lib/server/services/report-studio'
import { buildNativeXlsxBuffer } from '../lib/server/xlsx-export'

const PG17_URL = process.env.ATTAINLY_PG17_TEST_URL
const ADMIN_URL = process.env.ATTAINLY_PG17_ADMIN_URL
const skipReason = PG17_URL && ADMIN_URL ? false : 'ATTAINLY_PG17_TEST_URL/ADMIN_URL not set'

test('A01: EVENTS registry exposes separate Registered, Confirmed, Attended, Absent, Pending, Cancelled, Winners columns', () => {
  const cols = REPORT_REGISTRY.EVENTS.columns
  const keys = cols.map((c) => c.key)
  const labels = cols.map((c) => c.label)

  assert.deepEqual(keys, [
    'title',
    'departmentCode',
    'category',
    'level',
    'status',
    'registeredCount',
    'confirmedCount',
    'attendedCount',
    'absentCount',
    'pendingCount',
    'cancelledCount',
    'winnersCount',
    'startDate',
  ])
  assert.deepEqual(labels, [
    'Event Title',
    'Department',
    'Category',
    'Level',
    'Status',
    'Registered',
    'Confirmed',
    'Attended',
    'Absent',
    'Pending',
    'Cancelled',
    'Winners',
    'Start Date',
  ])
  assert.equal(labels.some((l) => /Confirmed\s*\/\s*Attended/i.test(l)), false)
})

test('A02: computeEventParticipationMetrics enforces mutually exclusive Attended + Absent + Pending = Registered', () => {
  const res = computeEventParticipationMetrics([
    { userId: 'u1', registrationStatus: 'CONFIRMED', attendanceStatus: 'PENDING', role: 'PARTICIPANT' },
    { userId: 'u2', registrationStatus: 'CONFIRMED', attendanceStatus: 'ABSENT', role: 'PARTICIPANT' },
    { userId: 'u3', registrationStatus: 'CONFIRMED', attendanceStatus: 'PRESENT', role: 'WINNER' },
    { userId: 'u4', registrationStatus: 'REGISTERED', attendanceStatus: 'PRESENT', role: 'PARTICIPANT' },
    { userId: 'u5', registrationStatus: 'REGISTERED', attendanceStatus: 'ABSENT', role: 'PARTICIPANT' },
    { userId: 'u6', registrationStatus: 'ATTENDED', attendanceStatus: 'PENDING', role: 'PARTICIPANT' },
    { userId: 'u7', registrationStatus: 'ATTENDED', attendanceStatus: 'ABSENT', role: 'PARTICIPANT' },
    { userId: 'u8', registrationStatus: 'CANCELLED', attendanceStatus: 'PRESENT', role: 'WINNER' },
  ])

  assert.equal(res.registrations, 7)
  assert.equal(res.confirmedParticipants, 3) // u1, u3, u6 (u4 PRESENT unconfirmed is Attended only; u2/u5/u7 absent, u8 cancelled)
  assert.equal(res.attendedParticipants, 3) // u3, u4, u6 (legacy ATTENDED fallback counts as attended)
  assert.equal(res.absentParticipants, 3) // u2, u5, u7 (explicit ABSENT precedence)
  assert.equal(res.pendingParticipants, 1) // u1 ONLY (u6 resolved by ATTENDED fallback)
  assert.equal(res.cancelledParticipants, 1) // u8
  assert.equal(res.winners, 1) // u3 only
  assert.equal(
    res.attendedParticipants + res.absentParticipants + res.pendingParticipants,
    res.registrations,
    'Effective attendance categories must be mutually exclusive and sum to active registrations',
  )
})

test('A01/A02 PG17: Event dashboard, Report Studio, and generated XLSX workbook agree with zero double counting', { skip: skipReason }, async () => {
  const adminUser = await prisma.user.findFirst({
    where: { email: 'admin@dypsem.attainly.demo', isActive: true },
    include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
  })
  const dept = await prisma.department.findFirst({
    where: { institutionId: adminUser!.institutionId, code: 'CSE' },
    select: { id: true },
  })
  const students = await prisma.user.findMany({
    where: { institutionId: adminUser!.institutionId, role: { key: 'STUDENT' } },
    select: { id: true },
    take: 8,
  })
  assert.ok(adminUser && dept && students.length === 8)

  const principal = {
    userId: adminUser.id,
    institutionId: adminUser.institutionId,
    roleId: adminUser.roleId,
    permissions: adminUser.role.rolePermissions.map((rp) => rp.permission.key),
  }

  const adminPool = new Pool({ connectionString: ADMIN_URL, max: 1 })
  const adminPrisma = new PrismaClient({ adapter: new PrismaPg(adminPool) })
  const evtTitle = `13D8E1B3B Attendance Matrix ${Date.now()}`
  const evt = await adminPrisma.event.create({
    data: {
      institutionId: adminUser.institutionId,
      departmentId: dept.id,
      title: evtTitle,
      type: 'TECHNICAL',
      status: 'COMPLETED',
      startsAt: new Date('2026-11-10T10:00:00Z'),
      endsAt: new Date('2026-11-10T16:00:00Z'),
    },
  })

  try {
    const combos = [
      { reg: 'CONFIRMED', att: 'PENDING', role: 'PARTICIPANT', cert: null },
      { reg: 'CONFIRMED', att: 'ABSENT', role: 'PARTICIPANT', cert: null },
      { reg: 'CONFIRMED', att: 'PRESENT', role: 'WINNER', cert: 'CERT-1' },
      { reg: 'REGISTERED', att: 'PRESENT', role: 'PARTICIPANT', cert: 'CERT-2' },
      { reg: 'REGISTERED', att: 'ABSENT', role: 'PARTICIPANT', cert: null },
      { reg: 'ATTENDED', att: 'PENDING', role: 'PARTICIPANT', cert: null },
      { reg: 'ATTENDED', att: 'ABSENT', role: 'PARTICIPANT', cert: null },
      { reg: 'CANCELLED', att: 'PRESENT', role: 'WINNER', cert: 'CERT-CANCELLED' },
    ] as const

    await adminPrisma.eventParticipation.createMany({
      data: combos.map((c, idx) => ({
        institutionId: adminUser.institutionId,
        eventId: evt.id,
        userId: students[idx].id,
        registrationStatus: c.reg,
        attendanceStatus: c.att,
        role: c.role,
        certificateRef: c.cert,
      })),
    })

    const summary = await getEventReportsSummary(principal, { departmentId: dept.id })
    const row = summary.eventRows.find((r) => r.id === evt.id)
    assert.ok(row, 'Synthetic event must appear in getEventReportsSummary')
    assert.equal(row.registeredCount, 7)
    assert.equal(row.confirmedCount, 3)
    assert.equal(row.attendedCount, 3)
    assert.equal(row.absentCount, 3)
    assert.equal(row.pendingCount, 1)
    assert.equal(row.cancelledCount, 1)
    assert.equal(row.winnersCount, 1)
    assert.equal(row.certificatesIssued, 2)
    assert.equal(row.attendedCount + row.absentCount + row.pendingCount, row.registeredCount)

    // Cross-consumer parity check against Report Studio EVENTS preset
    const studio = await runStudioReport(principal, 'EVENTS', { departmentId: dept.id })
    const studioRow = studio.rows.find((r) => r.title === evtTitle)
    assert.ok(studioRow, 'Synthetic event must appear in Report Studio EVENTS')
    assert.equal(studioRow.registeredCount, 7)
    assert.equal(studioRow.confirmedCount, 3)
    assert.equal(studioRow.attendedCount, 3)
    assert.equal(studioRow.absentCount, 3)
    assert.equal(studioRow.pendingCount, 1)
    assert.equal(studioRow.cancelledCount, 1)
    assert.equal(studioRow.winnersCount, 1)
    assert.ok(studio.summaryMetrics?.some((m) => m.label === 'Confirmed'))
    assert.ok(studio.summaryMetrics?.some((m) => m.label === 'Attended'))
    assert.equal(studio.summaryMetrics?.some((m) => /Confirmed\s*\/\s*Attended/i.test(m.label)), false)

    // Real XLSX export & parse-back verification directly from Report Studio result
    const cols = REPORT_REGISTRY.EVENTS.columns
    const headers = cols.map((c) => c.label)
    const buf = await buildNativeXlsxBuffer({
      ...studio,
      rows: [studioRow],
    })
    assert.ok(buf.length > 100)
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(buf as unknown as ArrayBuffer)
    const ws = wb.worksheets.find((s) => s.name === 'Data') ?? wb.worksheets[0]
    assert.ok(ws)

    // Find header row containing "Event Title"
    let headerRowIdx = -1
    ws.eachRow((r, idx) => {
      const vals = r.values as Array<unknown>
      if (vals.includes('Event Title')) headerRowIdx = idx
    })
    assert.ok(headerRowIdx > 0, 'XLSX workbook must contain EVENTS header row')
    const actualHeaders = (ws.getRow(headerRowIdx).values as Array<unknown>).slice(1).map(String)
    assert.deepEqual(actualHeaders, headers)

    const dataVals = (ws.getRow(headerRowIdx + 1).values as Array<unknown>).slice(1)
    const valByHeader = Object.fromEntries(actualHeaders.map((h, i) => [h, dataVals[i]]))
    assert.equal(valByHeader['Event Title'], evtTitle)
    assert.equal(Number(valByHeader['Registered']), 7)
    assert.equal(Number(valByHeader['Confirmed']), 3)
    assert.equal(Number(valByHeader['Attended']), 3)
    assert.equal(Number(valByHeader['Absent']), 3)
    assert.equal(Number(valByHeader['Pending']), 1)
    assert.equal(Number(valByHeader['Cancelled']), 1)
    assert.equal(Number(valByHeader['Winners']), 1)
  } finally {
    await adminPrisma.eventParticipation.deleteMany({ where: { institutionId: adminUser.institutionId, eventId: evt.id } })
    await adminPrisma.event.delete({ where: { institutionId_id: { institutionId: adminUser.institutionId, id: evt.id } } })
    await adminPrisma.$disconnect()
    await adminPool.end()
  }
})
