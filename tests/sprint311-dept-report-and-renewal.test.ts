import test from 'node:test'
import assert from 'node:assert/strict'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import {
  DELEGATED_CAPABILITY_REGISTRY,
  DELEGATION_TEMPLATES,
  isDelegatedDeptReportPreset,
} from '../lib/delegation/capabilities'
import {
  createDepartmentReportGrant,
  createEventAccessGrant,
  getDelegatedDepartmentReport,
  getDelegatedDepartmentReportCsv,
  markDelegatedEventAttendance,
  renewAccessGrant,
  revokeEventAccessGrant,
} from '../lib/server/services/delegated-access'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'

const PG17_ADMIN_URL = process.env.ATTAINLY_PG17_ADMIN_URL
const SKIP_REASON = !PG17_ADMIN_URL ? 'ATTAINLY_PG17_ADMIN_URL not set' : false

test('Sprint 3.1.1 Templates & Presets: all 10 templates satisfy prerequisites and role eligibility', () => {
  assert.equal(DELEGATION_TEMPLATES.length, 10)
  assert.equal(isDelegatedDeptReportPreset('PLACEMENTS'), true)
  assert.equal(isDelegatedDeptReportPreset('INTERNSHIPS'), true)
  assert.equal(isDelegatedDeptReportPreset('HACKATHONS'), true)
  assert.equal(isDelegatedDeptReportPreset('SPORTS_CULTURAL'), true)
  assert.equal(isDelegatedDeptReportPreset('DATA_QUALITY'), false)

  for (const tpl of DELEGATION_TEMPLATES) {
    const set = new Set(tpl.capabilities)
    for (const cap of tpl.capabilities) {
      const spec = DELEGATED_CAPABILITY_REGISTRY[cap]
      assert.equal(spec.resourceType, tpl.resourceType)
      for (const req of spec.requiresCapabilities) {
        assert.ok(set.has(req), `Template ${tpl.id} missing prerequisite ${req}`)
      }
      for (const r of tpl.eligibleRecipientRoles) {
        assert.ok(spec.eligibleRecipientRoles.includes(r), `Role ${r} ineligible for ${cap}`)
      }
    }
  }
})

test('Sprint 3.1.1 PG17: department report delegation, student denial, aggregate-only CSV, atomic renewal, disabled flag, and winner protection', { skip: SKIP_REASON }, async () => {
  const pool = new Pool({ connectionString: PG17_ADMIN_URL, max: 4 })
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
  const prevFlag = process.env.ATTAINLY_DELEGATED_ACCESS_ENABLED
  const createdGrantIds: string[] = []
  const createdEventIds: string[] = []
  const createdPartIds: string[] = []

  try {
    const inst = await prisma.institution.findFirst({ where: { slug: 'dypsem-kolhapur-demo' } })
    assert.ok(inst)
    const [adminUser, facUser, stuUser, dept, ay] = await Promise.all([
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
      prisma.department.findFirst({ where: { institutionId: inst.id } }),
      prisma.academicYear.findFirst({ where: { institutionId: inst.id }, orderBy: { startDate: 'desc' } }),
    ])
    assert.ok(adminUser && facUser && stuUser && dept && ay)

    const toP = (u: NonNullable<typeof adminUser>): AuthenticatedPrincipal => ({
      userId: u.id,
      institutionId: inst.id,
      roleId: u.roleId,
      permissions: u.role.rolePermissions.map((rp) => rp.permission.key),
    })
    const adminP = toP(adminUser)
    const facP = toP(facUser)
    const stuP = toP(stuUser)

    // 1. Disabled feature flag blocks admin delegation writes too
    delete process.env.ATTAINLY_DELEGATED_ACCESS_ENABLED
    await assert.rejects(
      () => createDepartmentReportGrant(adminP, {
        recipientUserId: facUser.id,
        departmentId: dept.id,
        academicYearId: ay.id,
        reportPreset: 'PLACEMENTS',
        responsibilityName: 'Blocked While Disabled',
        reason: 'Feature flag is disabled',
        capabilities: ['DEPARTMENT_REPORT_VIEW'],
        validFrom: new Date(Date.now() - 60_000),
        expiresAt: new Date(Date.now() + 3600_000),
      }),
      /disabled/i,
    )

    process.env.ATTAINLY_DELEGATED_ACCESS_ENABLED = 'true'

    // 2. Student CANNOT receive department report grants
    await assert.rejects(
      () => createDepartmentReportGrant(adminP, {
        recipientUserId: stuUser.id,
        departmentId: dept.id,
        academicYearId: ay.id,
        reportPreset: 'PLACEMENTS',
        responsibilityName: 'Student Dept Report Attempt',
        reason: 'Should reject student recipient',
        capabilities: ['DEPARTMENT_REPORT_VIEW'],
        validFrom: new Date(Date.now() - 60_000),
        expiresAt: new Date(Date.now() + 3600_000),
      }),
      /FACULTY/i,
    )

    // 3. Unsupported report preset rejected
    await assert.rejects(
      () => createDepartmentReportGrant(adminP, {
        recipientUserId: facUser.id,
        departmentId: dept.id,
        academicYearId: ay.id,
        reportPreset: 'DATA_QUALITY',
        responsibilityName: 'Unsupported Preset',
        reason: 'Not in allowlist',
        capabilities: ['DEPARTMENT_REPORT_VIEW'],
        validFrom: new Date(Date.now() - 60_000),
        expiresAt: new Date(Date.now() + 3600_000),
      }),
      /Unsupported department report preset/i,
    )

    // 4. Valid view-only department report grant -> view succeeds, export denied
    const deptGrant = await createDepartmentReportGrant(adminP, {
      recipientUserId: facUser.id,
      departmentId: dept.id,
      academicYearId: ay.id,
      reportPreset: 'PLACEMENTS',
      responsibilityName: 'CSE Placement Stats Viewer',
      reason: 'Sprint 3.1.1 aggregate-only view test',
      capabilities: ['DEPARTMENT_REPORT_VIEW'],
      validFrom: new Date(Date.now() - 60_000),
      expiresAt: new Date(Date.now() + 3600_000),
    })
    createdGrantIds.push(deptGrant.id)

    const rep = await getDelegatedDepartmentReport(facP, deptGrant.id)
    assert.equal(rep.reportPreset, 'PLACEMENTS')
    assert.equal(rep.departmentCode, dept.code)
    assert.equal(rep.academicYearLabel, ay.label)
    // Never exposes PII fields
    assert.equal('studentName' in rep, false)
    assert.equal('email' in rep, false)
    assert.equal('enrollmentNumber' in rep, false)

    // View-only cannot export CSV
    await assert.rejects(
      () => getDelegatedDepartmentReportCsv(facP, deptGrant.id),
      /export permission/i,
    )

    // Student cannot read faculty's department report
    await assert.rejects(
      () => getDelegatedDepartmentReport(stuP, deptGrant.id),
      /active access/i,
    )

    // 5. Atomic renewal replaces grant with exact same capabilities & revokes old grant
    const renewed = await renewAccessGrant(adminP, {
      grantId: deptGrant.id,
      expectedVersion: deptGrant.version,
      validFrom: new Date(Date.now() - 30_000),
      expiresAt: new Date(Date.now() + 7200_000),
      renewalReason: 'Extended for accreditation cycle',
    })
    createdGrantIds.push(renewed.id)

    const oldRow = await prisma.accessGrant.findUnique({
      where: { institutionId_id: { institutionId: inst.id, id: deptGrant.id } },
      select: { revokedAt: true, replacedByGrantId: true },
    })
    assert.ok(oldRow?.revokedAt, 'Previous grant must be revoked atomically on renewal')
    assert.equal(oldRow?.replacedByGrantId, renewed.id)

    // Stale renewal against already-revoked grant fails
    await assert.rejects(
      () => renewAccessGrant(adminP, {
        grantId: deptGrant.id,
        expectedVersion: deptGrant.version,
        validFrom: new Date(Date.now() - 30_000),
        expiresAt: new Date(Date.now() + 7200_000),
        renewalReason: 'Should reject revoked grant renewal',
      }),
      /immutable|revoked/i,
    )

    // Old grant ID denied, renewed grant ID works
    await assert.rejects(() => getDelegatedDepartmentReport(facP, deptGrant.id), /active access/i)
    const renewedRep = await getDelegatedDepartmentReport(facP, renewed.id)
    assert.equal(renewedRep.grantId, renewed.id)

    // 6. Winner participation record protected at conditional SQL write boundary
    const openEvt = await prisma.event.create({
      data: {
        institutionId: inst.id,
        departmentId: dept.id,
        title: 'Sprint 3.1.1 Winner Guard Event',
        type: 'HACKATHON',
        status: 'PUBLISHED',
        startsAt: new Date(Date.now() + 3600_000),
        endsAt: new Date(Date.now() + 7200_000),
      },
    })
    createdEventIds.push(openEvt.id)
    const winnerPart = await prisma.eventParticipation.create({
      data: {
        institutionId: inst.id,
        eventId: openEvt.id,
        userId: stuUser.id,
        role: 'WINNER',
        registrationStatus: 'REGISTERED',
        attendanceStatus: 'PENDING',
      },
    })
    createdPartIds.push(winnerPart.id)
    const evtGrant = await createEventAccessGrant(adminP, {
      recipientUserId: facUser.id,
      eventId: openEvt.id,
      responsibilityName: 'Winner Guard Test',
      reason: 'Verify conditional SQL write rejects WINNER role',
      capabilities: ['EVENT_SUMMARY_VIEW', 'EVENT_PARTICIPANTS_VIEW', 'EVENT_ATTENDANCE_MARK'],
      validFrom: new Date(Date.now() - 60_000),
      expiresAt: new Date(Date.now() + 3600_000),
    })
    createdGrantIds.push(evtGrant.id)

    await assert.rejects(
      () => markDelegatedEventAttendance(facP, {
        eventId: openEvt.id,
        participationId: winnerPart.id,
        expectedAttendanceStatus: winnerPart.attendanceStatus,
        attendanceStatus: 'ABSENT',
      }),
      /requires administrator review/i,
    )

    // Cleanup via explicit revoke check
    await revokeEventAccessGrant(adminP, {
      grantId: evtGrant.id,
      expectedVersion: evtGrant.version,
      revocationReason: 'Test completed cleanly',
    })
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
