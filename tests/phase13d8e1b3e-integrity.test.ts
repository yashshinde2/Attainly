import test from 'node:test'
import assert from 'node:assert/strict'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import { prisma } from '../lib/server/db'
import {
  bulkImportEventParticipants,
  confirmAndSyncEventParticipations,
  updateEventAttendance,
} from '../lib/server/services/event'

const PG17_URL = process.env.ATTAINLY_PG17_TEST_URL
const ADMIN_URL = process.env.ATTAINLY_PG17_ADMIN_URL
const skipReason = PG17_URL && ADMIN_URL ? false : 'ATTAINLY_PG17_TEST_URL/ADMIN_URL not set'

test('Phase 3E A01/A02/A03/A05 PG17: Cert clearing, bulk import safety & sync concurrency', { skip: skipReason }, async () => {
  const adminUser = await prisma.user.findFirst({
    where: { email: 'admin@dypsem.attainly.demo', isActive: true },
    include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
  })
  const dept = await prisma.department.findFirst({
    where: { institutionId: adminUser!.institutionId, code: 'CSE' },
    select: { id: true },
  })
  const students = await prisma.user.findMany({
    where: { institutionId: adminUser!.institutionId, role: { key: 'STUDENT' }, student: { isNot: null } },
    select: { id: true, student: { select: { id: true } } },
    take: 4,
    orderBy: { id: 'asc' },
  })
  const faculty = await prisma.user.findFirst({
    where: { institutionId: adminUser!.institutionId, role: { key: 'FACULTY' }, faculty: { isNot: null } },
    select: { id: true, faculty: { select: { id: true } } },
  })
  assert.ok(adminUser && dept && students.length === 4 && faculty)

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
      title: `13D8E1B3E Integrity ${Date.now()}`,
      type: 'TECHNICAL',
      status: 'COMPLETED',
      certificateTemplateEnabled: true,
      startsAt: new Date('2026-11-15T10:00:00Z'),
      endsAt: new Date('2026-11-15T16:00:00Z'),
    },
  })

  const [sCert, sCancel, sAbsent, sRace] = students
  const partIds: string[] = []
  const prevActive = new Map<string, boolean>()

  try {
    // Temporarily enable test participants so bulkImportEventParticipants active-member guard permits them
    const targetIds = [sCert.id, sCancel.id, sAbsent.id, sRace.id, faculty.id]
    const beforeUsers = await adminPrisma.user.findMany({
      where: { institutionId: adminUser.institutionId, id: { in: targetIds } },
      select: { id: true, isActive: true },
    })
    for (const u of beforeUsers) prevActive.set(u.id, u.isActive)
    await adminPrisma.user.updateMany({
      where: { institutionId: adminUser.institutionId, id: { in: targetIds } },
      data: { isActive: true },
    })
    // Seed Student & Faculty winners with obsolete certificate URLs
    const pStud = await adminPrisma.eventParticipation.create({
      data: {
        institutionId: adminUser.institutionId,
        eventId: evt.id,
        userId: sCert.id,
        role: 'WINNER',
        position: '1st Place',
        certificateUrl: 'https://example.edu/obsolete-student-cert.pdf',
        registrationStatus: 'CONFIRMED',
        attendanceStatus: 'PRESENT',
        confirmedAt: new Date(),
        confirmedByUserId: adminUser.id,
      },
    })
    const pFac = await adminPrisma.eventParticipation.create({
      data: {
        institutionId: adminUser.institutionId,
        eventId: evt.id,
        userId: faculty.id,
        role: 'WINNER',
        position: 'Best Mentor',
        certificateUrl: 'https://example.edu/obsolete-faculty-cert.pdf',
        registrationStatus: 'CONFIRMED',
        attendanceStatus: 'PRESENT',
        confirmedAt: new Date(),
        confirmedByUserId: adminUser.id,
      },
    })
    const pCancel = await adminPrisma.eventParticipation.create({
      data: {
        institutionId: adminUser.institutionId,
        eventId: evt.id,
        userId: sCancel.id,
        role: 'PARTICIPANT',
        registrationStatus: 'CANCELLED',
        attendanceStatus: 'PENDING',
      },
    })
    const pAbsent = await adminPrisma.eventParticipation.create({
      data: {
        institutionId: adminUser.institutionId,
        eventId: evt.id,
        userId: sAbsent.id,
        role: 'PARTICIPANT',
        registrationStatus: 'ABSENT',
        attendanceStatus: 'ABSENT',
      },
    })
    const pRace = await adminPrisma.eventParticipation.create({
      data: {
        institutionId: adminUser.institutionId,
        eventId: evt.id,
        userId: sRace.id,
        role: 'PARTICIPANT',
        registrationStatus: 'CONFIRMED',
        attendanceStatus: 'PRESENT',
        confirmedAt: new Date(),
        confirmedByUserId: adminUser.id,
      },
    })
    partIds.push(pStud.id, pFac.id, pCancel.id, pAbsent.id, pRace.id)

    // Initial sync
    await confirmAndSyncEventParticipations(principal, evt.id, [sCert.id, faculty.id])

    // A01: Mark both ABSENT -> clears certUrl & withdraws synced records
    await updateEventAttendance(principal, {
      eventId: evt.id,
      entries: [
        { userId: sCert.id, attendanceStatus: 'ABSENT', confirmParticipation: false },
        { userId: faculty.id, attendanceStatus: 'ABSENT', confirmParticipation: false },
      ],
    })

    // Reconfirm WITHOUT new certificateUrl -> obsolete URLs must NOT reappear!
    await updateEventAttendance(principal, {
      eventId: evt.id,
      entries: [
        { userId: sCert.id, attendanceStatus: 'PRESENT', confirmParticipation: true },
        { userId: faculty.id, attendanceStatus: 'PRESENT', confirmParticipation: true },
      ],
    })

    const studAch = await adminPrisma.achievement.findUnique({
      where: {
        institutionId_studentProfileId_sourceEventId: {
          institutionId: adminUser.institutionId,
          studentProfileId: sCert.student!.id,
          sourceEventId: evt.id,
        },
      },
    })
    assert.ok(studAch)
    assert.equal(studAch.verificationStatus, 'VERIFIED')
    assert.deepEqual(studAch.documentUrls, [], 'Obsolete student certificateUrl must not reappear')

    const facContrib = await adminPrisma.facultyContribution.findUnique({
      where: {
        institutionId_facultyProfileId_sourceEventId: {
          institutionId: adminUser.institutionId,
          facultyProfileId: faculty.faculty!.id,
          sourceEventId: evt.id,
        },
      },
    })
    assert.ok(facContrib)
    assert.equal(facContrib.verificationStatus, 'VERIFIED')
    assert.equal(facContrib.documentUrl, null, 'Obsolete faculty certificateUrl must not reappear')

    // A02 + Part 4: Re-importing CANCELLED, ABSENT, and CONFIRMED (as REGISTERED) returns exact skip counts
    const importSummary = await bulkImportEventParticipants(principal, {
      eventId: evt.id,
      userIds: [sCancel.id, sAbsent.id, sCert.id],
      role: 'PARTICIPANT',
      registrationStatus: 'REGISTERED',
    })
    assert.deepEqual(importSummary, {
      selected: 3,
      uniqueSelected: 3,
      duplicateSelections: 0,
      created: 0,
      updated: 0,
      alreadyRegistered: 0,
      alreadyConfirmed: 1,
      cancelledSkipped: 1,
      absentSkipped: 1,
      otherRejected: 0,
    })
    const [afterCancel, afterAbsent, afterCert] = await Promise.all([
      adminPrisma.eventParticipation.findUnique({ where: { institutionId_id: { institutionId: adminUser.institutionId, id: pCancel.id } } }),
      adminPrisma.eventParticipation.findUnique({ where: { institutionId_id: { institutionId: adminUser.institutionId, id: pAbsent.id } } }),
      adminPrisma.eventParticipation.findUnique({ where: { institutionId_id: { institutionId: adminUser.institutionId, id: pStud.id } } }),
    ])
    assert.equal(afterCancel?.registrationStatus, 'CANCELLED', 'Bulk import must not silently reactivate CANCELLED')
    assert.equal(afterAbsent?.registrationStatus, 'ABSENT', 'Bulk import must not silently reactivate ABSENT')
    assert.equal(afterCert?.registrationStatus, 'CONFIRMED', 'Bulk import must not downgrade CONFIRMED -> REGISTERED')

    // A03 + Part 5: Concurrent sync vs attendance ABSENT correction — assert EVERY outcome & final DB state
    const raceResults = await Promise.allSettled([
      confirmAndSyncEventParticipations(principal, evt.id, [sRace.id]),
      confirmAndSyncEventParticipations(principal, evt.id, [sRace.id]),
      updateEventAttendance(principal, {
        eventId: evt.id,
        entries: [{ userId: sRace.id, attendanceStatus: 'ABSENT', confirmParticipation: false }],
      }),
    ])
    for (const r of raceResults) {
      assert.equal(r.status, 'fulfilled', `Unexpected concurrent rejection: ${r.status === 'rejected' ? r.reason : ''}`)
    }
    const [racePart, raceAch, raceAudits] = await Promise.all([
      adminPrisma.eventParticipation.findUnique({
        where: { institutionId_id: { institutionId: adminUser.institutionId, id: pRace.id } },
      }),
      adminPrisma.achievement.findMany({
        where: { institutionId: adminUser.institutionId, studentProfileId: sRace.student!.id, sourceEventId: evt.id },
      }),
      adminPrisma.verificationAuditLog.count({
        where: { institutionId: adminUser.institutionId, itemType: 'EVENT_PARTICIPATION', itemId: pRace.id },
      }),
    ])
    assert.ok(racePart)
    assert.equal(racePart.registrationStatus, 'ABSENT')
    assert.equal(racePart.attendanceStatus, 'ABSENT')
    assert.equal(racePart.confirmedAt, null)
    assert.equal(racePart.certificateRef, null)
    assert.ok(raceAch.length <= 1, 'Concurrent sync/attendance must never create duplicate achievements')
    if (raceAch.length === 1) {
      assert.equal(raceAch[0].verificationStatus, 'REJECTED', 'Synced achievement must be withdrawn after ABSENT')
    }
    assert.ok(raceAudits >= 1, 'Attendance correction must record VerificationAuditLog')
  } finally {
    // A05: Strictly scoped audit-log cleanup — NEVER delete unrelated institution audit logs
    if (partIds.length > 0) {
      await adminPrisma.verificationAuditLog.deleteMany({
        where: {
          institutionId: adminUser.institutionId,
          itemType: 'EVENT_PARTICIPATION',
          itemId: { in: partIds },
        },
      })
    }
    await adminPrisma.achievement.deleteMany({ where: { institutionId: adminUser.institutionId, sourceEventId: evt.id } })
    await adminPrisma.facultyContribution.deleteMany({ where: { institutionId: adminUser.institutionId, sourceEventId: evt.id } })
    await adminPrisma.eventParticipation.deleteMany({ where: { institutionId: adminUser.institutionId, eventId: evt.id } })
    await adminPrisma.event.delete({ where: { institutionId_id: { institutionId: adminUser.institutionId, id: evt.id } } })
    for (const [uid, wasActive] of prevActive.entries()) {
      if (!wasActive) {
        await adminPrisma.user.update({
          where: { institutionId_id: { institutionId: adminUser.institutionId, id: uid } },
          data: { isActive: false },
        })
      }
    }
    await adminPrisma.$disconnect()
    await adminPool.end()
  }
})
