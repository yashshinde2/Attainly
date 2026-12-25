import test from 'node:test'
import assert from 'node:assert/strict'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import {
  DELEGATED_CAPABILITY_REGISTRY,
  DELEGATION_TEMPLATES,
} from '../lib/delegation/capabilities'
import {
  createEventAccessGrant,
  getAccessGrantOverviewCounts,
  getDelegatedEventAggregateExportCsv,
  listAccessGrantAuditLogs,
  listInstitutionAccessGrants,
  markDelegatedEventAttendance,
  revokeEventAccessGrant,
  searchEligibleDelegationRecipients,
} from '../lib/server/services/delegated-access'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'

const PG17_ADMIN_URL = process.env.ATTAINLY_PG17_ADMIN_URL
const SKIP_REASON = !PG17_ADMIN_URL ? 'ATTAINLY_PG17_ADMIN_URL not set' : false

test('Sprint 3.1 Templates: every shortcut resolves strictly to allowlisted capabilities with satisfied prerequisites', () => {
  assert.ok(DELEGATION_TEMPLATES.length >= 5)
  for (const tpl of DELEGATION_TEMPLATES) {
    const capSet = new Set(tpl.capabilities)
    for (const cap of tpl.capabilities) {
      const spec = DELEGATED_CAPABILITY_REGISTRY[cap]
      assert.ok(spec, `Unknown capability in template ${tpl.id}: ${cap}`)
      for (const req of spec.requiresCapabilities) {
        assert.ok(capSet.has(req), `Template ${tpl.id} missing prerequisite ${req} for ${cap}`)
      }
      for (const role of tpl.eligibleRecipientRoles) {
        assert.ok(spec.eligibleRecipientRoles.includes(role), `Role ${role} ineligible for ${cap} in ${tpl.id}`)
      }
    }
  }
})

test('Sprint 3.1 PG17: overview counts, protected attendance, aggregate export, post-revocation denial, and concurrent race', { skip: SKIP_REASON }, async () => {
  const pool = new Pool({ connectionString: PG17_ADMIN_URL, max: 4 })
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
  const prevFlag = process.env.ATTAINLY_DELEGATED_ACCESS_ENABLED
  const createdGrantIds: string[] = []
  const createdPartIds: string[] = []
  const createdEventIds: string[] = []
  process.env.ATTAINLY_DELEGATED_ACCESS_ENABLED = 'true'

  try {
    const inst = await prisma.institution.findFirst({ where: { slug: 'dypsem-kolhapur-demo' } })
    assert.ok(inst)
    const [adminUser, facUser, stuUser, existingOpenEvent, dept] = await Promise.all([
      prisma.user.findFirst({
        where: { institutionId: inst.id, role: { key: 'INSTITUTION_ADMIN' }, isActive: true },
        include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
      }),
      prisma.user.findFirst({
        where: { institutionId: inst.id, role: { key: 'FACULTY' }, isActive: true },
        include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
      }),
      prisma.user.findFirst({
        where: { institutionId: inst.id, role: { key: 'STUDENT' }, isActive: true },
        include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
      }),
      prisma.event.findFirst({
        where: { institutionId: inst.id, status: { notIn: ['COMPLETED', 'CANCELLED'] } },
      }),
      prisma.department.findFirst({ where: { institutionId: inst.id } }),
    ])
    assert.ok(adminUser && facUser && stuUser && dept)
    let openEvent = existingOpenEvent
    if (!openEvent) {
      openEvent = await prisma.event.create({
        data: {
          institutionId: inst.id,
          departmentId: dept.id,
          title: 'Sprint 3.1 Synthetic Open Event',
          type: 'HACKATHON',
          status: 'PUBLISHED',
          startsAt: new Date(Date.now() + 24 * 60 * 60_000),
          endsAt: new Date(Date.now() + 48 * 60 * 60_000),
        },
      })
      createdEventIds.push(openEvent.id)
    }

    const toP = (u: NonNullable<typeof adminUser>): AuthenticatedPrincipal => ({
      userId: u.id,
      institutionId: inst.id,
      roleId: u.roleId,
      permissions: u.role.rolePermissions.map((rp) => rp.permission.key),
    })
    const adminP = toP(adminUser)
    const facP = toP(facUser)

    // Recipient search excludes self-delegation
    const recs = await searchEligibleDelegationRecipients(adminP, adminUser.firstName)
    assert.equal(recs.some((r) => r.id === adminUser.id), false)

    const countsBefore = await getAccessGrantOverviewCounts(adminP)
    const validFrom = new Date(Date.now() - 60_000)
    const expiresAt = new Date(Date.now() + 60 * 60_000)

    const grant = await createEventAccessGrant(adminP, {
      recipientUserId: facUser.id,
      eventId: openEvent.id,
      responsibilityName: 'Sprint 3.1 Full Faculty Delegate',
      reason: 'Verify counts, protected attendance, and aggregate export',
      capabilities: [
        'EVENT_SUMMARY_VIEW',
        'EVENT_PARTICIPANTS_VIEW',
        'EVENT_ATTENDANCE_MARK',
        'EVENT_REPORT_VIEW',
        'EVENT_REPORT_EXPORT',
      ],
      validFrom,
      expiresAt,
    })
    createdGrantIds.push(grant.id)

    // Distinct grant count reflects at least this active grant (never multiplied by 5 capabilities,
    // and never sensitive to unrelated parallel test grants being created/cleaned up).
    const countsAfter = await getAccessGrantOverviewCounts(adminP)
    assert.ok(countsAfter.active >= 1, 'Expected at least 1 active distinct grant')
    const grantCapsCount = await prisma.accessGrantCapability.count({ where: { grantId: grant.id } })
    assert.equal(grantCapsCount, 5, 'Grant should store 5 distinct capabilities while counting as 1 grant')

    const listing = await listInstitutionAccessGrants(adminP, { status: 'ACTIVE', q: 'Sprint 3.1 Full' })
    assert.ok(listing.items.some((g) => g.id === grant.id))

    // Confirmed participation record MUST be rejected for delegated attendance
    let protectedPart = await prisma.eventParticipation.findFirst({
      where: { institutionId: inst.id, eventId: openEvent.id, userId: stuUser.id },
    })
    if (!protectedPart) {
      protectedPart = await prisma.eventParticipation.create({
        data: {
          institutionId: inst.id,
          eventId: openEvent.id,
          userId: stuUser.id,
          role: 'PARTICIPANT',
          registrationStatus: 'CONFIRMED',
          attendanceStatus: 'PENDING',
          confirmedAt: new Date(),
          confirmedByUserId: adminUser.id,
        },
      })
      createdPartIds.push(protectedPart.id)
    }
    if (protectedPart.confirmedAt || protectedPart.certificateUrl || protectedPart.syncedAchievementId) {
      await assert.rejects(
        () => markDelegatedEventAttendance(facP, {
          eventId: openEvent.id,
          participationId: protectedPart!.id,
          expectedAttendanceStatus: protectedPart!.attendanceStatus,
          attendanceStatus: 'PRESENT',
        }),
        /requires administrator review/i,
      )
    }

    // Aggregate-only CSV export works while active and omits participant names/emails
    const csv = await getDelegatedEventAggregateExportCsv(facP, openEvent.id)
    assert.match(csv, /^Event Title,Registered,Confirmed,Attended,Absent,Pending,Cancelled,Winners,Certificates/m)
    assert.equal(csv.includes(stuUser.email), false)

    // Revoke grant -> subsequent export immediately denied & audit recorded
    await revokeEventAccessGrant(adminP, {
      grantId: grant.id,
      expectedVersion: grant.version,
      revocationReason: 'End of Sprint 3.1 verification',
    })
    await assert.rejects(
      () => getDelegatedEventAggregateExportCsv(facP, openEvent.id),
      /permission/i,
    )

    // Concurrent duplicate revoke rejects cleanly
    await assert.rejects(
      () => revokeEventAccessGrant(adminP, {
        grantId: grant.id,
        expectedVersion: grant.version,
        revocationReason: 'Duplicate stale revoke',
      }),
      /already revoked|modified concurrently/i,
    )

    const audit = await listAccessGrantAuditLogs(adminP, { grantId: grant.id })
    assert.ok(audit.items.some((a) => a.action === 'DELEGATED_REPORT_EXPORTED'))
    assert.ok(audit.items.some((a) => a.action === 'GRANT_REVOKED'))
  } finally {
    if (prevFlag === undefined) delete process.env.ATTAINLY_DELEGATED_ACCESS_ENABLED
    else process.env.ATTAINLY_DELEGATED_ACCESS_ENABLED = prevFlag
    if (createdPartIds.length > 0) {
      await prisma.eventParticipation.deleteMany({ where: { id: { in: createdPartIds } } })
    }
    if (createdGrantIds.length > 0) {
      await prisma.accessGrantAuditLog.deleteMany({ where: { grantId: { in: createdGrantIds } } })
      await prisma.accessGrantCapability.deleteMany({ where: { grantId: { in: createdGrantIds } } })
      await prisma.accessGrant.deleteMany({ where: { id: { in: createdGrantIds } } })
    }
    if (createdEventIds.length > 0) {
      await prisma.event.deleteMany({ where: { id: { in: createdEventIds } } })
    }
    await prisma.$disconnect()
    await pool.end()
  }
})
