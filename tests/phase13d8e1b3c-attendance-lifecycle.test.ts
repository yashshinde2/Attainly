import test from 'node:test'
import assert from 'node:assert/strict'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import { prisma } from '../lib/server/db'
import { getEventReportsSummary, updateEventAttendance } from '../lib/server/services/event'
import { computeEventParticipationMetrics } from '../lib/server/services/reporting-math'

const PG17_URL = process.env.ATTAINLY_PG17_TEST_URL
const ADMIN_URL = process.env.ATTAINLY_PG17_ADMIN_URL
const skipReason = PG17_URL && ADMIN_URL ? false : 'ATTAINLY_PG17_TEST_URL/ADMIN_URL not set'

test('A04: CONFIRMED + legacy attendanceStatus=ATTENDED counts as Attended (not Pending)', () => {
  const res = computeEventParticipationMetrics([
    { userId: 'u1', registrationStatus: 'CONFIRMED', attendanceStatus: 'ATTENDED', role: 'PARTICIPANT' },
    { userId: 'u2', registrationStatus: 'CONFIRMED', attendanceStatus: 'PENDING', role: 'PARTICIPANT' },
    { userId: 'u3', registrationStatus: 'CONFIRMED', attendanceStatus: 'ABSENT', role: 'PARTICIPANT' },
    { userId: 'u4', registrationStatus: 'CANCELLED', attendanceStatus: 'ATTENDED', role: 'WINNER' },
  ])
  assert.equal(res.registrations, 3)
  assert.equal(res.confirmedParticipants, 2) // u1, u2
  assert.equal(res.attendedParticipants, 1) // u1
  assert.equal(res.absentParticipants, 1) // u3
  assert.equal(res.pendingParticipants, 1) // u2
  assert.equal(res.cancelledParticipants, 1) // u4
  assert.equal(res.attendedParticipants + res.absentParticipants + res.pendingParticipants, res.registrations)
})

test('A02/A03/A04 PG17: Cancelled protection, stale confirmation clearing & legacy ATTENDED SQL parity', { skip: skipReason }, async () => {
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
    take: 3,
  })
  assert.ok(adminUser && dept && students.length === 3)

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
      title: `13D8E1B3C Lifecycle ${Date.now()}`,
      type: 'TECHNICAL',
      status: 'COMPLETED',
      startsAt: new Date('2026-11-12T10:00:00Z'),
      endsAt: new Date('2026-11-12T16:00:00Z'),
    },
  })

  try {
    const [sActive, sCancelled, sLegacy] = students
    await adminPrisma.eventParticipation.createMany({
      data: [
        {
          institutionId: adminUser.institutionId,
          eventId: evt.id,
          userId: sActive.id,
          role: 'PARTICIPANT',
          registrationStatus: 'CONFIRMED',
          attendanceStatus: 'PRESENT',
          confirmedAt: new Date(),
          confirmedByUserId: adminUser.id,
        },
        {
          institutionId: adminUser.institutionId,
          eventId: evt.id,
          userId: sCancelled.id,
          role: 'PARTICIPANT',
          registrationStatus: 'CANCELLED',
          attendanceStatus: 'PENDING',
        },
        {
          institutionId: adminUser.institutionId,
          eventId: evt.id,
          userId: sLegacy.id,
          role: 'PARTICIPANT',
          registrationStatus: 'CONFIRMED',
          attendanceStatus: 'ATTENDED',
        },
      ],
    })

    // A04: SQL parity for legacy attendanceStatus='ATTENDED'
    const summary = await getEventReportsSummary(principal, { departmentId: dept.id })
    const row = summary.eventRows.find((r) => r.id === evt.id)
    assert.ok(row)
    assert.equal(row.registeredCount, 2)
    assert.equal(row.attendedCount, 2) // sActive (PRESENT) + sLegacy (ATTENDED)
    assert.equal(row.pendingCount, 0)
    assert.equal(row.cancelledCount, 1)

    // A02: Cancelled registration MUST reject attendance update
    await assert.rejects(
      () =>
        updateEventAttendance(principal, {
          eventId: evt.id,
          entries: [{ userId: sCancelled.id, attendanceStatus: 'PRESENT', confirmParticipation: true }],
        }),
      /cancelled registration/i,
    )
    const afterCancelAttempt = await adminPrisma.eventParticipation.findUnique({
      where: { institutionId_eventId_userId: { institutionId: adminUser.institutionId, eventId: evt.id, userId: sCancelled.id } },
    })
    assert.equal(afterCancelAttempt?.registrationStatus, 'CANCELLED')

    // A03: Unchecking confirmParticipation on PRESENT clears stale confirmedAt/confirmedByUserId
    await updateEventAttendance(principal, {
      eventId: evt.id,
      entries: [{ userId: sActive.id, attendanceStatus: 'PRESENT', confirmParticipation: false }],
    })
    const afterUnconfirm = await adminPrisma.eventParticipation.findUnique({
      where: { institutionId_eventId_userId: { institutionId: adminUser.institutionId, eventId: evt.id, userId: sActive.id } },
    })
    assert.equal(afterUnconfirm?.registrationStatus, 'REGISTERED')
    assert.equal(afterUnconfirm?.confirmedAt, null)
    assert.equal(afterUnconfirm?.confirmedByUserId, null)

    // A03: Marking CONFIRMED -> ABSENT clears confirmation metadata and sets registrationStatus=ABSENT
    await updateEventAttendance(principal, {
      eventId: evt.id,
      entries: [{ userId: sActive.id, attendanceStatus: 'ABSENT', confirmParticipation: false }],
    })
    const afterAbsent = await adminPrisma.eventParticipation.findUnique({
      where: { institutionId_eventId_userId: { institutionId: adminUser.institutionId, eventId: evt.id, userId: sActive.id } },
    })
    assert.equal(afterAbsent?.registrationStatus, 'ABSENT')
    assert.equal(afterAbsent?.confirmedAt, null)
    assert.equal(afterAbsent?.confirmedByUserId, null)
  } finally {
    await adminPrisma.eventParticipation.deleteMany({ where: { institutionId: adminUser.institutionId, eventId: evt.id } })
    await adminPrisma.event.delete({ where: { institutionId_id: { institutionId: adminUser.institutionId, id: evt.id } } })
    await adminPrisma.$disconnect()
    await adminPool.end()
  }
})
