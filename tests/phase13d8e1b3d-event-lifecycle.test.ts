import test from 'node:test'
import assert from 'node:assert/strict'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import { prisma } from '../lib/server/db'
import {
  ATTENDANCE_WITHDRAWAL_REASON,
  resolveAttendanceTransition,
} from '../lib/server/services/event-rules'
import {
  cancelEventRegistration,
  confirmAndSyncEventParticipations,
  getEventParticipantsForManagement,
  getEventReportsSummary,
  updateEventAttendance,
} from '../lib/server/services/event'
import { computeEventParticipationMetrics } from '../lib/server/services/reporting-math'

const PG17_URL = process.env.ATTAINLY_PG17_TEST_URL
const ADMIN_URL = process.env.ATTAINLY_PG17_ADMIN_URL
const skipReason = PG17_URL && ADMIN_URL ? false : 'ATTAINLY_PG17_TEST_URL/ADMIN_URL not set'

test('A01: resolveAttendanceTransition enforces consistent state matrix', () => {
  const base = {
    role: 'WINNER',
    position: '1st Place',
    certificateRef: 'ATT-2026-EVT-USR',
    certificateUrl: 'https://example.edu/cert.pdf',
    confirmedAt: new Date('2026-11-12T10:00:00Z'),
    confirmedByUserId: 'admin-1',
    syncedAchievementId: 'ach-1',
    syncedContributionId: null,
  }

  // ABSENT -> PRESENT without confirmation must NOT leave registrationStatus=ABSENT
  const absentToPresent = resolveAttendanceTransition({
    existing: {
      ...base,
      registrationStatus: 'ABSENT',
      attendanceStatus: 'ABSENT',
      certificateRef: null,
      certificateUrl: null,
      position: null,
      confirmedAt: null,
      confirmedByUserId: null,
      syncedAchievementId: null,
    },
    attendanceStatus: 'PRESENT',
    confirmParticipation: false,
    actorUserId: 'coord-1',
  })
  assert.equal(absentToPresent.registrationStatus, 'REGISTERED')
  assert.equal(absentToPresent.attendanceStatus, 'PRESENT')
  assert.equal(absentToPresent.confirmedAt, null)
  assert.equal(absentToPresent.confirmedByUserId, null)
  assert.equal(absentToPresent.shouldSync, false)

  // CONFIRMED -> PENDING clears confirmation & certRef and withdraws synced record
  const confirmedToPending = resolveAttendanceTransition({
    existing: { ...base, registrationStatus: 'CONFIRMED', attendanceStatus: 'PRESENT' },
    attendanceStatus: 'PENDING',
    confirmParticipation: true, // forced unconfirmed
    actorUserId: 'coord-1',
  })
  assert.equal(confirmedToPending.registrationStatus, 'REGISTERED')
  assert.equal(confirmedToPending.attendanceStatus, 'PENDING')
  assert.equal(confirmedToPending.confirmedAt, null)
  assert.equal(confirmedToPending.shouldClearCertificateRef, true)
  assert.equal(confirmedToPending.shouldWithdrawSyncedRecord, true)

  // CONFIRMED -> ABSENT clears cert/result/position, downgrades WINNER -> PARTICIPANT, withdraws synced record
  const confirmedToAbsent = resolveAttendanceTransition({
    existing: { ...base, registrationStatus: 'CONFIRMED', attendanceStatus: 'PRESENT' },
    attendanceStatus: 'ABSENT',
    confirmParticipation: false,
    actorUserId: 'coord-1',
  })
  assert.equal(confirmedToAbsent.registrationStatus, 'ABSENT')
  assert.equal(confirmedToAbsent.attendanceStatus, 'ABSENT')
  assert.equal(confirmedToAbsent.confirmedAt, null)
  assert.equal(confirmedToAbsent.shouldClearCertificateRef, true)
  assert.equal(confirmedToAbsent.shouldClearResultDetails, true)
  assert.equal(confirmedToAbsent.downgradeWinnerToParticipant, true)
  assert.equal(confirmedToAbsent.shouldWithdrawSyncedRecord, true)

  // CANCELLED -> any update rejected
  assert.throws(
    () =>
      resolveAttendanceTransition({
        existing: { ...base, registrationStatus: 'CANCELLED', attendanceStatus: 'PENDING' },
        attendanceStatus: 'PRESENT',
        confirmParticipation: true,
        actorUserId: 'admin-1',
      }),
    /cancelled registration/i,
  )
})

test('A02/A03/A04/A05/A06 PG17: Full lifecycle, non-destructive withdrawal, server pagination & concurrency', { skip: skipReason }, async () => {
  const adminUser = await prisma.user.findFirst({
    where: { email: 'admin@dypsem.attainly.demo', isActive: true },
    include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
  })
  const dept = await prisma.department.findFirst({
    where: { institutionId: adminUser!.institutionId, code: 'CSE' },
    select: { id: true },
  })
  const students = await prisma.user.findMany({
    where: {
      institutionId: adminUser!.institutionId,
      role: { key: 'STUDENT' },
      student: { isNot: null },
    },
    select: { id: true, email: true, firstName: true, student: { select: { id: true, enrollmentNumber: true } } },
    take: 60,
    orderBy: { id: 'asc' },
  })
  assert.ok(adminUser && dept && students.length >= 60)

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
      title: `13D8E1B3D Lifecycle ${Date.now()}`,
      type: 'TECHNICAL',
      status: 'COMPLETED',
      certificateTemplateEnabled: true,
      startsAt: new Date('2026-11-12T10:00:00Z'),
      endsAt: new Date('2026-11-12T16:00:00Z'),
    },
  })
  const s0 = students[0]
  let manualAchId: string | null = null

  try {
    // Seed a manually created achievement for s0 that MUST remain untouched
    const manualAch = await adminPrisma.achievement.create({
      data: {
        institutionId: adminUser.institutionId,
        studentProfileId: s0.student!.id,
        title: 'Manual Unrelated Achievement 13D',
        category: 'TECHNICAL',
        status: 'WINNER',
        verificationStatus: 'VERIFIED',
      },
    })
    manualAchId = manualAch.id

    // Insert 60 participants for server-side pagination check
    await adminPrisma.eventParticipation.createMany({
      data: students.map((s, idx) => ({
        institutionId: adminUser.institutionId,
        eventId: evt.id,
        userId: s.id,
        role: idx === 0 ? 'WINNER' : 'PARTICIPANT',
        position: idx === 0 ? '1st Place' : null,
        certificateUrl: idx === 0 ? 'https://example.edu/winner.pdf' : null,
        registrationStatus: idx === 0 ? 'CONFIRMED' : 'REGISTERED',
        attendanceStatus: idx === 0 ? 'PRESENT' : 'PENDING',
        confirmedAt: idx === 0 ? new Date() : null,
        confirmedByUserId: idx === 0 ? adminUser.id : null,
      })),
    })

    // Sync s0 to create event-linked Achievement + certificateRef
    await confirmAndSyncEventParticipations(principal, evt.id, [s0.id])
    const syncedPart = await adminPrisma.eventParticipation.findUnique({
      where: { institutionId_eventId_userId: { institutionId: adminUser.institutionId, eventId: evt.id, userId: s0.id } },
    })
    assert.ok(syncedPart?.certificateRef)
    assert.ok(syncedPart?.syncedAchievementId)

    // Repeat sync must be idempotent
    await confirmAndSyncEventParticipations(principal, evt.id, [s0.id])
    const syncedCount = await adminPrisma.achievement.count({
      where: { institutionId: adminUser.institutionId, sourceEventId: evt.id, studentProfileId: s0.student!.id },
    })
    assert.equal(syncedCount, 1)

    // A02: Unconfirm s0 (PRESENT, confirm=false) -> REGISTERED / PRESENT, Confirmed=0, Attended=1
    await updateEventAttendance(principal, {
      eventId: evt.id,
      entries: [{ userId: s0.id, attendanceStatus: 'PRESENT', confirmParticipation: false }],
    })
    const summaryAfterUnconfirm = await getEventReportsSummary(principal, { departmentId: dept.id })
    const rowAfterUnconfirm = summaryAfterUnconfirm.eventRows.find((r) => r.id === evt.id)
    assert.ok(rowAfterUnconfirm)
    assert.equal(rowAfterUnconfirm.confirmedCount, 0)
    assert.equal(rowAfterUnconfirm.attendedCount, 1)
    assert.equal(rowAfterUnconfirm.certificatesIssued, 0)

    const mathCheck = computeEventParticipationMetrics([
      { userId: s0.id, registrationStatus: 'REGISTERED', attendanceStatus: 'PRESENT', role: 'PARTICIPANT' },
    ])
    assert.equal(mathCheck.confirmedParticipants, 0)
    assert.equal(mathCheck.attendedParticipants, 1)

    // A03: Linked Achievement must be WITHDRAWN (REJECTED), NOT deleted; manual achievement untouched
    const withdrawnAch = await adminPrisma.achievement.findUnique({
      where: { institutionId_id: { institutionId: adminUser.institutionId, id: syncedPart!.syncedAchievementId! } },
    })
    assert.ok(withdrawnAch, 'Synced achievement must be preserved, not deleted')
    assert.equal(withdrawnAch.verificationStatus, 'REJECTED')
    assert.equal(withdrawnAch.rejectionReason, ATTENDANCE_WITHDRAWAL_REASON)

    const manualStillVerified = await adminPrisma.achievement.findUnique({
      where: { institutionId_id: { institutionId: adminUser.institutionId, id: manualAch.id } },
    })
    assert.equal(manualStillVerified?.verificationStatus, 'VERIFIED')

    // Audit log must exist for the correction
    const audits = await adminPrisma.verificationAuditLog.count({
      where: { institutionId: adminUser.institutionId, itemType: 'EVENT_PARTICIPATION', itemId: syncedPart!.id },
    })
    assert.ok(audits >= 1, 'Expected VerificationAuditLog entry for attendance correction')

    // A03: Re-confirming s0 restores auto-withdrawn achievement to VERIFIED
    await updateEventAttendance(principal, {
      eventId: evt.id,
      entries: [{ userId: s0.id, attendanceStatus: 'PRESENT', confirmParticipation: true }],
    })
    const restoredAch = await adminPrisma.achievement.findUnique({
      where: { institutionId_id: { institutionId: adminUser.institutionId, id: syncedPart!.syncedAchievementId! } },
    })
    assert.equal(restoredAch?.verificationStatus, 'VERIFIED')
    assert.equal(restoredAch?.rejectionReason, null)

    // A01 + A03: Mark s0 ABSENT -> downgrades WINNER, clears certUrl/position/certRef, withdraws synced achievement
    await updateEventAttendance(principal, {
      eventId: evt.id,
      entries: [{ userId: s0.id, attendanceStatus: 'ABSENT', confirmParticipation: false }],
    })
    const afterAbsent = await adminPrisma.eventParticipation.findUnique({
      where: { institutionId_eventId_userId: { institutionId: adminUser.institutionId, eventId: evt.id, userId: s0.id } },
    })
    assert.equal(afterAbsent?.registrationStatus, 'ABSENT')
    assert.equal(afterAbsent?.attendanceStatus, 'ABSENT')
    assert.equal(afterAbsent?.role, 'PARTICIPANT')
    assert.equal(afterAbsent?.position, null)
    assert.equal(afterAbsent?.certificateRef, null)
    assert.equal(afterAbsent?.certificateUrl, null)

    // A01: ABSENT -> PRESENT without confirmation must set registrationStatus=REGISTERED
    await updateEventAttendance(principal, {
      eventId: evt.id,
      entries: [{ userId: s0.id, attendanceStatus: 'PRESENT', confirmParticipation: false }],
    })
    const afterRecover = await adminPrisma.eventParticipation.findUnique({
      where: { institutionId_eventId_userId: { institutionId: adminUser.institutionId, eventId: evt.id, userId: s0.id } },
    })
    assert.equal(afterRecover?.registrationStatus, 'REGISTERED')
    assert.equal(afterRecover?.attendanceStatus, 'PRESENT')

    // A04: Server-side pagination, clamping, and institutional ID search
    const page1 = await getEventParticipantsForManagement(principal, evt.id, { page: 1, pageSize: 25 })
    assert.equal(page1.allCount, 60)
    assert.equal(page1.total, 60)
    assert.equal(page1.totalPages, 3)
    assert.equal(page1.items.length, 25)

    const clamped = await getEventParticipantsForManagement(principal, evt.id, { page: 99, pageSize: 25 })
    assert.equal(clamped.page, 3)
    assert.equal(clamped.items.length, 10)

    const searchRes = await getEventParticipantsForManagement(principal, evt.id, {
      search: s0.student!.enrollmentNumber ?? undefined,
      page: 1,
      pageSize: 25,
    })
    assert.ok(searchRes.items.some((r) => r.userId === s0.id))

    const presentFilter = await getEventParticipantsForManagement(principal, evt.id, { status: 'PRESENT' })
    assert.equal(presentFilter.total, 1)
    assert.equal(presentFilter.items[0].userId, s0.id)

    // A05: Backend rejects >500 entries in a single call
    await assert.rejects(
      () =>
        updateEventAttendance(principal, {
          eventId: evt.id,
          entries: Array.from({ length: 501 }, (_, i) => ({
            userId: `fake-user-${i}`,
            attendanceStatus: 'PRESENT',
            confirmParticipation: false,
          })),
        }),
    )

    // A06: Concurrent cancel vs confirm must serialize cleanly via Event FOR UPDATE lock
    const sRace = students[1]
    const studentPrincipal = {
      userId: sRace.id,
      institutionId: adminUser.institutionId,
      roleId: 'student-role',
      permissions: ['event:participate'],
    }
    const [confirmRes, cancelRes] = await Promise.allSettled([
      updateEventAttendance(principal, {
        eventId: evt.id,
        entries: [{ userId: sRace.id, attendanceStatus: 'PRESENT', confirmParticipation: true }],
      }),
      cancelEventRegistration(studentPrincipal, evt.id),
    ])
    // Exactly one wins or cancel fails cleanly — DB must NEVER end up in an inconsistent state
    const raceFinal = await adminPrisma.eventParticipation.findUnique({
      where: { institutionId_eventId_userId: { institutionId: adminUser.institutionId, eventId: evt.id, userId: sRace.id } },
    })
    assert.ok(raceFinal)
    if (confirmRes.status === 'fulfilled' && cancelRes.status === 'rejected') {
      assert.equal(raceFinal.registrationStatus, 'CONFIRMED')
      assert.equal(raceFinal.attendanceStatus, 'PRESENT')
    } else if (cancelRes.status === 'fulfilled' && confirmRes.status === 'rejected') {
      assert.equal(raceFinal.registrationStatus, 'CANCELLED')
      assert.equal(raceFinal.confirmedAt, null)
    } else {
      assert.fail(`Unexpected concurrent race outcome: confirm=${confirmRes.status}, cancel=${cancelRes.status}`)
    }
  } finally {
    const testParts = await adminPrisma.eventParticipation.findMany({
      where: { institutionId: adminUser.institutionId, eventId: evt.id },
      select: { id: true },
    })
    const testPartIds = testParts.map((p) => p.id)
    if (testPartIds.length > 0) {
      await adminPrisma.verificationAuditLog.deleteMany({
        where: {
          institutionId: adminUser.institutionId,
          itemType: 'EVENT_PARTICIPATION',
          itemId: { in: testPartIds },
        },
      })
    }
    await adminPrisma.achievement.deleteMany({
      where: { institutionId: adminUser.institutionId, sourceEventId: evt.id },
    })
    if (manualAchId) {
      await adminPrisma.achievement.deleteMany({
        where: { institutionId: adminUser.institutionId, id: manualAchId },
      })
    }
    await adminPrisma.eventParticipation.deleteMany({ where: { institutionId: adminUser.institutionId, eventId: evt.id } })
    await adminPrisma.event.delete({ where: { institutionId_id: { institutionId: adminUser.institutionId, id: evt.id } } })
    await adminPrisma.$disconnect()
    await adminPool.end()
  }
})
