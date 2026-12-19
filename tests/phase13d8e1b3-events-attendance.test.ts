import test from 'node:test'
import assert from 'node:assert/strict'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import { prisma } from '../lib/server/db'
import { getEventReportsSummary } from '../lib/server/services/event'
import { computeEventParticipationMetrics } from '../lib/server/services/reporting-math'
import { runStudioReport } from '../lib/server/services/report-studio'

const PG17_URL = process.env.ATTAINLY_PG17_TEST_URL
const ADMIN_URL = process.env.ATTAINLY_PG17_ADMIN_URL
const skipReason = PG17_URL && ADMIN_URL ? false : 'ATTAINLY_PG17_TEST_URL/ADMIN_URL not set'

test('Task 1: computeEventParticipationMetrics excludes ABSENT and CANCELLED and separates attended from confirmed', () => {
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
  assert.equal(res.confirmedParticipants, 4) // u1, u3, u4, u6 (u2/u5/u7 absent, u8 cancelled)
  assert.equal(res.attendedParticipants, 3) // u3, u4, u6 (never u1 CONFIRMED+PENDING or u2/u7 ABSENT or u8 CANCELLED)
  assert.equal(res.absentParticipants, 3) // u2, u5, u7
  assert.equal(res.pendingParticipants, 2) // u1, u6
  assert.equal(res.cancelledParticipants, 1) // u8
  assert.equal(res.winners, 1) // u3 only
})

test('Task 1 PG17: getEventReportsSummary counts all status combinations accurately with zero double counting', { skip: skipReason }, async () => {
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
  const evt = await adminPrisma.event.create({
    data: {
      institutionId: adminUser.institutionId,
      departmentId: dept.id,
      title: `13D8E1B3 Attendance Matrix ${Date.now()}`,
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
    assert.equal(row.registeredCount, 7, 'Cancelled must be excluded from registeredCount')
    assert.equal(row.confirmedCount, 4, 'Confirmed excludes ABSENT and CANCELLED')
    assert.equal(row.attendedCount, 3, 'Only PRESENT or non-ABSENT ATTENDED count as attended')
    assert.equal(row.absentCount, 3, 'All non-cancelled ABSENT rows must count as absent')
    assert.equal(row.pendingCount, 2, 'All non-cancelled PENDING rows must count as pending')
    assert.equal(row.cancelledCount, 1, 'Cancelled rows tracked separately')
    assert.equal(row.winnersCount, 1, 'Cancelled WINNER must be excluded')
    assert.equal(row.certificatesIssued, 2, 'Cancelled certificate must be excluded')

    // Cross-consumer parity check against Report Studio EVENTS preset
    const studio = await runStudioReport(principal, 'EVENTS', { departmentId: dept.id })
    const studioRow = studio.rows.find((r) => r.title === evt.title)
    assert.ok(studioRow, 'Synthetic event must appear in Report Studio EVENTS')
    assert.equal(studioRow.registeredCount, row.registeredCount)
    assert.equal(studioRow.confirmedCount, row.confirmedCount)
    assert.equal(studioRow.attendedCount, row.attendedCount)
    assert.equal(studioRow.absentCount, row.absentCount)
    assert.equal(studioRow.pendingCount, row.pendingCount)
    assert.equal(studioRow.cancelledCount, row.cancelledCount)
    assert.equal(studioRow.winnersCount, row.winnersCount)
    assert.ok(studio.summaryMetrics?.some((m) => m.label === 'Confirmed'))
    assert.ok(studio.summaryMetrics?.some((m) => m.label === 'Attended'))
    assert.equal(studio.summaryMetrics?.some((m) => m.label === 'Confirmed / Attended'), false)
  } finally {
    await adminPrisma.eventParticipation.deleteMany({ where: { institutionId: adminUser.institutionId, eventId: evt.id } })
    await adminPrisma.event.delete({ where: { institutionId_id: { institutionId: adminUser.institutionId, id: evt.id } } })
    await adminPrisma.$disconnect()
    await adminPool.end()
  }
})
