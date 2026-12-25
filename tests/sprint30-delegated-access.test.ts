import test from 'node:test'
import assert from 'node:assert/strict'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import {
  deriveGrantEffectiveState,
  isDelegatedCapabilityKey,
} from '../lib/delegation/capabilities'
import {
  authorizeResourceAction,
  canManageDelegations,
  createEventAccessGrant,
  getDelegatedEventReport,
  getDelegatedEventSummary,
  isDelegatedAccessEnabled,
  listDelegatedEventParticipants,
  listMyActiveResponsibilities,
  markDelegatedEventAttendance,
  revokeEventAccessGrant,
} from '../lib/server/services/delegated-access'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'

const PG17_ADMIN_URL = process.env.ATTAINLY_PG17_ADMIN_URL
const PG17_RUNTIME_URL = process.env.ATTAINLY_PG17_TEST_URL
const SKIP_REASON = !PG17_ADMIN_URL ? 'ATTAINLY_PG17_ADMIN_URL not set' : false

test('Sprint 3.0 Capabilities: allowlist rejects wildcards/arbitrary strings and enforces exact expiry boundary', () => {
  assert.equal(isDelegatedCapabilityKey('EVENT_SUMMARY_VIEW'), true)
  assert.equal(isDelegatedCapabilityKey('EVENT_ATTENDANCE_MARK'), true)
  assert.equal(isDelegatedCapabilityKey('*'), false)
  assert.equal(isDelegatedCapabilityKey('report:view'), false)
  assert.equal(isDelegatedCapabilityKey('user:manage'), false)

  const validFrom = new Date('2026-12-24T00:00:00.000Z')
  const expiresAt = new Date('2026-12-25T00:00:00.000Z')
  assert.equal(
    deriveGrantEffectiveState({ validFrom, expiresAt, revokedAt: null }, new Date('2026-12-23T23:59:59.999Z')),
    'SCHEDULED',
  )
  assert.equal(
    deriveGrantEffectiveState({ validFrom, expiresAt, revokedAt: null }, new Date('2026-12-24T00:00:00.000Z')),
    'ACTIVE',
  )
  // Exact expiry instant MUST be EXPIRED (denied)
  assert.equal(
    deriveGrantEffectiveState({ validFrom, expiresAt, revokedAt: null }, new Date('2026-12-25T00:00:00.000Z')),
    'EXPIRED',
  )
  assert.equal(
    deriveGrantEffectiveState({ validFrom, expiresAt, revokedAt: new Date('2026-12-24T12:00:00.000Z') }, new Date('2026-12-24T12:00:00.000Z')),
    'REVOKED',
  )
})

test('Sprint 3.0 Security Matrix PG17: faculty/student grants, isolation, expiry, revocation, self-attendance, audit, and runtime DB privileges', { skip: SKIP_REASON }, async () => {
  const adminPool = new Pool({ connectionString: PG17_ADMIN_URL, max: 2 })
  const adminPrisma = new PrismaClient({ adapter: new PrismaPg(adminPool) })
  const createdGrantIds: string[] = []
  const prevFlag = process.env.ATTAINLY_DELEGATED_ACCESS_ENABLED

  try {
    const inst = await adminPrisma.institution.findFirst({ where: { slug: 'dypsem-kolhapur-demo' } })
    assert.ok(inst, 'DYPSEM institution required')

    const [adminUser, coordUser, facultyUsers, studentUsers, events] = await Promise.all([
      adminPrisma.user.findFirst({
        where: { institutionId: inst.id, role: { key: 'INSTITUTION_ADMIN' }, isActive: true },
        include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
      }),
      adminPrisma.user.findFirst({
        where: { institutionId: inst.id, role: { key: 'DEPARTMENT_COORDINATOR' }, isActive: true },
        include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
      }),
      adminPrisma.user.findMany({
        where: { institutionId: inst.id, role: { key: 'FACULTY' }, isActive: true },
        include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
        take: 2,
      }),
      adminPrisma.user.findMany({
        where: { institutionId: inst.id, role: { key: 'STUDENT' }, isActive: true },
        include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
        take: 2,
      }),
      adminPrisma.event.findMany({ where: { institutionId: inst.id }, take: 2 }),
    ])

    assert.ok(
      adminUser && coordUser && facultyUsers.length >= 1 && studentUsers.length >= 2 && events.length >= 2,
      `Missing fixture: admin=${Boolean(adminUser)} coord=${Boolean(coordUser)} fac=${facultyUsers.length} stu=${studentUsers.length} evt=${events.length}`,
    )
    const facA = facultyUsers[0]
    const facB = facultyUsers[1] ?? null
    const [stuA, stuB] = studentUsers
    const [evt1, evt2] = events

    const toPrincipal = (u: NonNullable<typeof adminUser>): AuthenticatedPrincipal => ({
      userId: u.id,
      institutionId: inst.id,
      roleId: u.roleId,
      permissions: u.role.rolePermissions.map((rp) => rp.permission.key),
    })
    const adminP = toPrincipal(adminUser)
    const coordP = toPrincipal(coordUser)
    const facAP = toPrincipal(facA)
    const facBP: AuthenticatedPrincipal = facB
      ? toPrincipal(facB)
      : { ...facAP, userId: 'other_ungranted_faculty_xyz' }
    const stuAP = toPrincipal(stuA)
    const stuBP = toPrincipal(stuB)

    // 1. Feature disabled fails closed
    delete process.env.ATTAINLY_DELEGATED_ACCESS_ENABLED
    assert.equal(isDelegatedAccessEnabled(), false)
    assert.deepEqual(await listMyActiveResponsibilities(facAP), [])
    const disabledDecision = await authorizeResourceAction(facAP, {
      resourceType: 'EVENT',
      eventId: evt1.id,
      capability: 'EVENT_REPORT_VIEW',
    })
    assert.equal(disabledDecision.allowed, false)
    assert.equal(disabledDecision.denialReason, 'FEATURE_DISABLED')

    // Enable feature for behavioral tests
    process.env.ATTAINLY_DELEGATED_ACCESS_ENABLED = 'true'

    // 2. Non-admins cannot delegate
    assert.equal(canManageDelegations(adminP), true)
    assert.equal(canManageDelegations(coordP), false)
    assert.equal(canManageDelegations(facAP), false)
    assert.equal(canManageDelegations(stuAP), false)

    const now = new Date()
    const validFrom = new Date(now.getTime() - 60_000)
    const expiresAt = new Date(now.getTime() + 60 * 60_000)

    await assert.rejects(
      () => createEventAccessGrant(coordP, {
        recipientUserId: facA.id,
        eventId: evt1.id,
        responsibilityName: 'Unauthorized Coord Grant',
        reason: 'Coordinator should be denied',
        capabilities: ['EVENT_SUMMARY_VIEW'],
        validFrom,
        expiresAt,
      }),
      /administrators/i,
    )

    // 3. Self-delegation denied
    await assert.rejects(
      () => createEventAccessGrant(adminP, {
        recipientUserId: adminUser.id,
        eventId: evt1.id,
        responsibilityName: 'Self Grant',
        reason: 'Must reject self-delegation',
        capabilities: ['EVENT_SUMMARY_VIEW'],
        validFrom,
        expiresAt,
      }),
      /Self-delegation/i,
    )

    // 4. Unsupported capabilities & prerequisite violations rejected
    await assert.rejects(
      () => createEventAccessGrant(adminP, {
        recipientUserId: facA.id,
        eventId: evt1.id,
        responsibilityName: 'Bad Cap',
        reason: 'Unsupported capability check',
        capabilities: ['report:view'],
        validFrom,
        expiresAt,
      }),
      /Unsupported or non-delegatable/i,
    )
    await assert.rejects(
      () => createEventAccessGrant(adminP, {
        recipientUserId: facA.id,
        eventId: evt1.id,
        responsibilityName: 'Missing Prereq',
        reason: 'Report export requires report view',
        capabilities: ['EVENT_SUMMARY_VIEW', 'EVENT_REPORT_EXPORT'],
        validFrom,
        expiresAt,
      }),
      /requires prerequisite/i,
    )

    // 5. Student cannot receive EVENT_REPORT_VIEW or EVENT_REPORT_EXPORT
    await assert.rejects(
      () => createEventAccessGrant(adminP, {
        recipientUserId: stuA.id,
        eventId: evt1.id,
        responsibilityName: 'Too Broad Student Grant',
        reason: 'Should reject report export for student',
        capabilities: ['EVENT_SUMMARY_VIEW', 'EVENT_REPORT_VIEW'],
        validFrom,
        expiresAt,
      }),
      /not permitted for recipient role STUDENT/i,
    )

    // 6. Grant view + report (WITHOUT export) to Faculty A for Event 1 ONLY
    const facGrant = await createEventAccessGrant(adminP, {
      recipientUserId: facA.id,
      eventId: evt1.id,
      responsibilityName: 'Event Coordinator Assistant',
      reason: 'Assist with event tracking for Sprint 3.0 test',
      capabilities: ['EVENT_SUMMARY_VIEW', 'EVENT_PARTICIPANTS_VIEW', 'EVENT_ATTENDANCE_MARK', 'EVENT_REPORT_VIEW'],
      validFrom,
      expiresAt,
    })
    createdGrantIds.push(facGrant.id)

    // Duplicate overlapping grant rejected
    await assert.rejects(
      () => createEventAccessGrant(adminP, {
        recipientUserId: facA.id,
        eventId: evt1.id,
        responsibilityName: 'Duplicate Grant',
        reason: 'Overlapping grant should fail',
        capabilities: ['EVENT_SUMMARY_VIEW'],
        validFrom,
        expiresAt,
      }),
      /overlapping/i,
    )

    // Faculty A can access Event 1 summary, participants, report — NOT export, NOT Event 2
    const summary = await getDelegatedEventSummary(facAP, evt1.id)
    assert.equal(summary.id, evt1.id)
    const report = await getDelegatedEventReport(facAP, evt1.id)
    assert.equal(report.eventId, evt1.id)
    assert.equal(report.attended + report.absent + report.pending, report.registered)

    const exportDenied = await authorizeResourceAction(facAP, {
      resourceType: 'EVENT',
      eventId: evt1.id,
      capability: 'EVENT_REPORT_EXPORT',
    })
    assert.equal(exportDenied.allowed, false)

    const otherEvtDenied = await authorizeResourceAction(facAP, {
      resourceType: 'EVENT',
      eventId: evt2.id,
      capability: 'EVENT_REPORT_VIEW',
    })
    assert.equal(otherEvtDenied.allowed, false)

    // Faculty B remains unauthorized
    const facBDenied = await authorizeResourceAction(facBP, {
      resourceType: 'EVENT',
      eventId: evt1.id,
      capability: 'EVENT_REPORT_VIEW',
    })
    assert.equal(facBDenied.allowed, false)

    // 7. Student A receives narrow minimal projection (no email/enrollment exposure)
    const stuGrant = await createEventAccessGrant(adminP, {
      recipientUserId: stuA.id,
      eventId: evt1.id,
      responsibilityName: 'Student Desk Volunteer',
      reason: 'Check-in desk volunteer for Sprint 3.0 test',
      capabilities: ['EVENT_SUMMARY_VIEW', 'EVENT_PARTICIPANTS_VIEW', 'EVENT_ATTENDANCE_MARK'],
      validFrom,
      expiresAt,
    })
    createdGrantIds.push(stuGrant.id)

    const stuParticipants = await listDelegatedEventParticipants(stuAP, evt1.id, { limit: 10 })
    for (const item of stuParticipants.items) {
      assert.equal(item.identifier, null, 'Student projection must omit institutional identifiers')
      assert.equal('email' in item, false, 'Student projection must omit emails')
    }

    // Student B remains unauthorized
    const stuBDenied = await authorizeResourceAction(stuBP, {
      resourceType: 'EVENT',
      eventId: evt1.id,
      capability: 'EVENT_PARTICIPANTS_VIEW',
    })
    assert.equal(stuBDenied.allowed, false)

    // 8. Student A cannot mark own attendance (separation of duty)
    const selfPart = await adminPrisma.eventParticipation.findFirst({
      where: { institutionId: inst.id, eventId: evt1.id, userId: stuA.id },
    })
    if (selfPart) {
      await assert.rejects(
        () => markDelegatedEventAttendance(stuAP, {
          eventId: evt1.id,
          participationId: selfPart.id,
          expectedAttendanceStatus: selfPart.attendanceStatus,
          attendanceStatus: 'PRESENT',
        }),
        /own attendance/i,
      )
    }

    // 9. Immediate revocation removes access without re-login and logs audit entry
    await revokeEventAccessGrant(adminP, {
      grantId: facGrant.id,
      expectedVersion: facGrant.version,
      revocationReason: 'Event duty completed',
    })
    const postRevoke = await authorizeResourceAction(facAP, {
      resourceType: 'EVENT',
      eventId: evt1.id,
      capability: 'EVENT_REPORT_VIEW',
    })
    assert.equal(postRevoke.allowed, false)

    const audits = await adminPrisma.accessGrantAuditLog.findMany({
      where: { institutionId: inst.id, grantId: facGrant.id },
    })
    assert.ok(audits.some((a) => a.action === 'GRANT_CREATED'))
    assert.ok(audits.some((a) => a.action === 'GRANT_REVOKED'))

    // 10. Restricted runtime DB role cannot DELETE from AccessGrantAuditLog or AccessGrant
    if (PG17_RUNTIME_URL) {
      const rtPool = new Pool({ connectionString: PG17_RUNTIME_URL, max: 1 })
      try {
        await assert.rejects(
          () => rtPool.query('DELETE FROM public."AccessGrantAuditLog" WHERE 1=0'),
          /permission denied/i,
        )
        await assert.rejects(
          () => rtPool.query('DELETE FROM public."AccessGrant" WHERE 1=0'),
          /permission denied/i,
        )
        await assert.rejects(
          () => rtPool.query('UPDATE public."AccessGrantAuditLog" SET action = \'TAMPER\' WHERE 1=0'),
          /permission denied/i,
        )
      } finally {
        await rtPool.end()
      }
    }
  } finally {
    if (prevFlag === undefined) delete process.env.ATTAINLY_DELEGATED_ACCESS_ENABLED
    else process.env.ATTAINLY_DELEGATED_ACCESS_ENABLED = prevFlag
    if (createdGrantIds.length > 0) {
      await adminPrisma.accessGrantAuditLog.deleteMany({ where: { grantId: { in: createdGrantIds } } })
      await adminPrisma.accessGrantCapability.deleteMany({ where: { grantId: { in: createdGrantIds } } })
      await adminPrisma.accessGrant.deleteMany({ where: { id: { in: createdGrantIds } } })
    }
    await adminPrisma.$disconnect()
    await adminPool.end()
  }
})
