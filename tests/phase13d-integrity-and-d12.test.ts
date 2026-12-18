import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { prisma } from '../lib/server/db'
import { ClientError, parseOptionalStrictInt, sanitizeExplicitClientError } from '../lib/server/api-error'
import { AuthorizationError } from '../lib/server/authorization'
import { bulkDecideVerifications, assignVerificationReviewer, setVerificationStatus } from '../lib/server/services/verification'
import { assertCanAccessImportCenter } from '../lib/server/services/import-center'
import { addOwnTeachingLoad } from '../lib/server/services/faculty-portfolio'
import { PrismaStudentAchievementRepository } from '../lib/server/repositories/student-achievement-repository'
import { addOwnAchievement, updateOwnAchievement } from '../lib/server/services/student-achievements'
import { listAuthorizedScopedDepartments, listAuthorizedScopedUsersForWorkspace } from '../lib/server/services/admin-command'
import { listInstitutionDepartments } from '../lib/server/services/department'
import { listInstitutionUsers } from '../lib/server/services/institution-user'
import { PrismaDepartmentRepository } from '../lib/server/repositories/department-repository'
import { PrismaInstitutionUserRepository } from '../lib/server/repositories/institution-user-repository'

describe('Phase 13D.1–13D.3 — D1.2 & Integrity Regressions', () => {
  it('D1.2.2: sanitizeExplicitClientError hides unexpected ordinary Error messages', () => {
    const fallback = 'Unable to process this record. Refresh and try again.'
    assert.equal(sanitizeExplicitClientError(new Error('Internal null pointer in foo'), fallback), fallback)
    assert.equal(sanitizeExplicitClientError(new TypeError('Cannot read properties of undefined'), fallback), fallback)
    assert.equal(sanitizeExplicitClientError(new ClientError('Record already modified.', 409), fallback), 'Record already modified.')
    assert.equal(sanitizeExplicitClientError(new AuthorizationError('Forbidden.'), fallback), 'Forbidden.')
  })

  it('D1.2.4: parseOptionalStrictInt rejects malformed numbers without silent truncation', () => {
    assert.equal(parseOptionalStrictInt(null, 'Student count'), null)
    assert.equal(parseOptionalStrictInt('   ', 'Student count'), null)
    assert.equal(parseOptionalStrictInt('45', 'Student count'), 45)
    assert.equal(parseOptionalStrictInt('0', 'Student count'), 0)
    assert.throws(() => parseOptionalStrictInt('12abc', 'Student count'), ClientError)
    assert.throws(() => parseOptionalStrictInt('12.5', 'Student count'), ClientError)
    assert.throws(() => parseOptionalStrictInt('1e3', 'Student count'), ClientError)
  })

  it('D1.2.1: assertCanAccessImportCenter permits Coordinator (record:verify + report:view) and blocks Student', () => {
    assert.doesNotThrow(() =>
      assertCanAccessImportCenter({
        userId: 'u-coord',
        institutionId: 'inst-1',
        roleId: 'role-coord',
        permissions: ['record:verify', 'report:view'],
      }),
    )
    assert.throws(
      () =>
        assertCanAccessImportCenter({
          userId: 'u-stu',
          institutionId: 'inst-1',
          roleId: 'role-stu',
          permissions: ['student_profile:edit_own'],
        }),
      AuthorizationError,
    )
  })

  it('D1.2.2 / D1.2.5: bulkDecideVerifications & assignVerificationReviewer enforce limits and eligibility', async () => {
    const inst = await prisma.institution.findFirst({ where: { slug: 'dypsem-kolhapur' } })
    if (!inst) return

    const admin = await prisma.user.findFirst({
      where: { institutionId: inst.id, role: { key: 'INSTITUTION_ADMIN' }, isActive: true },
      include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
    })
    const faculty = await prisma.user.findFirst({
      where: { institutionId: inst.id, role: { key: 'FACULTY' }, isActive: true },
    })
    const achievement = await prisma.achievement.findFirst({
      where: { institutionId: inst.id },
    })
    if (!admin || !faculty || !achievement) return

    const principal = {
      userId: admin.id,
      institutionId: inst.id,
      roleId: admin.roleId,
      permissions: admin.role.rolePermissions.map((rp) => rp.permission.key),
    }

    // Assigning a FACULTY user without record:verify must fail
    await assert.rejects(
      () =>
        assignVerificationReviewer({
          principal,
          itemType: 'ACHIEVEMENT',
          itemId: achievement.id,
          assignedToUserId: faculty.id,
        }),
      AuthorizationError,
    )

    // Bulk decision with malformed nonexistent ID must return generic sanitized message, not internal details
    const bulkRes = await bulkDecideVerifications({
      principal,
      items: [{ itemType: 'ACHIEVEMENT', itemId: 'nonexistent-id-13d', expectedVersion: 0 }],
      decision: 'VERIFIED',
    })
    assert.equal(bulkRes.failedCount, 1)
    assert.equal(bulkRes.results[0]?.status, 'FAILED')
    assert.ok(bulkRes.results[0]?.error && !bulkRes.results[0].error.includes('prisma'))
  })

  it('Workflow 1 & 8: Student -> Coordinator reject -> resubmit -> approve + stale expectedVersion rejection', async () => {
    const inst = await prisma.institution.findFirst({ where: { slug: 'dypsem-kolhapur' } })
    if (!inst) return

    const student = await prisma.user.findUnique({
      where: { institutionId_email: { institutionId: inst.id, email: 'student.cse.rich@dypsem.attainly.demo' } },
      include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
    })
    const coord = await prisma.user.findUnique({
      where: { institutionId_email: { institutionId: inst.id, email: 'coordinator.cse@dypsem.attainly.demo' } },
      include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
    })
    if (!student || !coord) return

    const stuPrincipal = {
      userId: student.id,
      institutionId: inst.id,
      roleId: student.roleId,
      permissions: student.role.rolePermissions.map((rp) => rp.permission.key),
    }
    const coordPrincipal = {
      userId: coord.id,
      institutionId: inst.id,
      roleId: coord.roleId,
      permissions: coord.role.rolePermissions.map((rp) => rp.permission.key),
    }

    const repo = new PrismaStudentAchievementRepository()
    const created = await addOwnAchievement({
      principal: stuPrincipal,
      repository: repo,
      data: {
        title: `13D Lifecycle Achievement ${Date.now()}`,
        category: 'HACKATHON',
        level: 'NATIONAL',
        awardedAt: '2026-10-10',
        organizer: 'DYPSEM',
      },
    })
    assert.equal(created.verificationStatus, 'PENDING')

    // Coordinator rejects with reason
    await setVerificationStatus({
      principal: coordPrincipal,
      data: {
        itemType: 'ACHIEVEMENT',
        itemId: created.id,
        status: 'REJECTED',
        rejectionReason: 'Attach certificate PDF',
        expectedVersion: created.version,
      },
    })

    const rejected = await prisma.achievement.findUniqueOrThrow({ where: { institutionId_id: { institutionId: inst.id, id: created.id } } })
    assert.equal(rejected.verificationStatus, 'REJECTED')
    assert.equal(rejected.rejectionReason, 'Attach certificate PDF')

    // Student actually corrects and resubmits the record
    const resubmitted = await updateOwnAchievement({
      principal: stuPrincipal,
      repository: repo,
      id: created.id,
      data: {
        title: `${created.title} (Corrected)`,
        category: 'HACKATHON',
        level: 'NATIONAL',
        awardedAt: '2026-10-10',
        organizer: 'DYPSEM Kolhapur',
      },
    })
    assert.equal(resubmitted.verificationStatus, 'PENDING')
    assert.equal(resubmitted.rejectionReason, null)

    // Stale expectedVersion (old version) must fail
    await assert.rejects(() =>
      setVerificationStatus({
        principal: coordPrincipal,
        data: {
          itemType: 'ACHIEVEMENT',
          itemId: created.id,
          status: 'VERIFIED',
          expectedVersion: created.version,
        },
      }),
    )

    // Approve with current resubmitted version
    await setVerificationStatus({
      principal: coordPrincipal,
      data: {
        itemType: 'ACHIEVEMENT',
        itemId: created.id,
        status: 'VERIFIED',
        expectedVersion: resubmitted.version,
      },
    })

    const verified = await prisma.achievement.findUniqueOrThrow({ where: { institutionId_id: { institutionId: inst.id, id: created.id } } })
    assert.equal(verified.verificationStatus, 'VERIFIED')

    const logs = await prisma.verificationAuditLog.findMany({
      where: { institutionId: inst.id, itemType: 'ACHIEVEMENT', itemId: created.id },
    })
    assert.ok(logs.length >= 2, 'Audit log must record reject and verify transitions')
  })

  it('Workflow 2 & Duplicate Prevention: Faculty Teaching sem 11/12 + divisionCode A/B + same-division rejection', async () => {
    const inst = await prisma.institution.findFirst({ where: { slug: 'dypsem-kolhapur' } })
    if (!inst) return
    const faculty = await prisma.user.findUnique({
      where: { institutionId_email: { institutionId: inst.id, email: 'faculty.cse.rich@dypsem.attainly.demo' } },
      include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
    })
    if (!faculty) return

    const facPrincipal = {
      userId: faculty.id,
      institutionId: inst.id,
      roleId: faculty.roleId,
      permissions: faculty.role.rolePermissions.map((rp) => rp.permission.key),
    }

    const code = `CS13D${Date.now() % 10000}`
    const loadA = await addOwnTeachingLoad(facPrincipal, {
      academicYear: '2025-26',
      semester: 11,
      subjectName: `Cloud Architecture ${code}`,
      subjectCode: code,
      divisionCode: 'A',
      hoursPerWeek: 4,
      studentCount: 60,
    })
    assert.equal(loadA.semester, 11)
    assert.equal(loadA.divisionCode, 'A')

    // Duplicate in same division A must reject
    await assert.rejects(() =>
      addOwnTeachingLoad(facPrincipal, {
        academicYear: '2025-26',
        semester: 11,
        subjectName: `Cloud Architecture ${code}`,
        subjectCode: code,
        divisionCode: 'A',
        hoursPerWeek: 4,
        studentCount: 60,
      }),
    )

    // Same subject in division B (semester 12) must succeed
    const loadB = await addOwnTeachingLoad(facPrincipal, {
      academicYear: '2025-26',
      semester: 12,
      subjectName: `Cloud Architecture ${code}`,
      subjectCode: code,
      divisionCode: 'B',
      hoursPerWeek: 4,
      studentCount: 55,
    })
    assert.equal(loadB.semester, 12)
    assert.equal(loadB.divisionCode, 'B')
  })

  it('A06: Coordinator can read scoped departments/users for Events & Inspections while institution-wide management stays blocked', async () => {
    const inst = await prisma.institution.findFirst({ where: { slug: 'dypsem-kolhapur' } })
    if (!inst) return
    const coord = await prisma.user.findUnique({
      where: { institutionId_email: { institutionId: inst.id, email: 'coordinator.cse@dypsem.attainly.demo' } },
      include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
    })
    if (!coord) return

    const coordPrincipal = {
      userId: coord.id,
      institutionId: inst.id,
      roleId: coord.roleId,
      permissions: coord.role.rolePermissions.map((rp) => rp.permission.key),
    }

    const scopedDepts = await listAuthorizedScopedDepartments(coordPrincipal)
    assert.ok(scopedDepts.length >= 1, 'Coordinator should receive their assigned department(s)')
    assert.ok(scopedDepts.every((d) => d.coordinatorUserId === coord.id))

    const scopedUsers = await listAuthorizedScopedUsersForWorkspace(coordPrincipal)
    assert.ok(scopedUsers.length >= 1)

    const deptRepo = new PrismaDepartmentRepository()
    const userRepo = new PrismaInstitutionUserRepository()
    await assert.rejects(() => listInstitutionDepartments({ principal: coordPrincipal, repository: deptRepo }), AuthorizationError)
    await assert.rejects(() => listInstitutionUsers({ principal: coordPrincipal, repository: userRepo }), AuthorizationError)
  })
})
