import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { Client } from 'pg'

const RUNTIME_URL =
  process.env.DATABASE_URL ??
  'postgresql://attainly_runtime:ci_pg17_runtime_pw@127.0.0.1:55435/attainly_13d'
const ADMIN_URL =
  process.env.DIRECT_URL ??
  process.env.ADMIN_DATABASE_URL ??
  'postgresql://postgres:postgres@127.0.0.1:55435/attainly_13d'

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = RUNTIME_URL
}

import type { AuthenticatedPrincipal } from '../lib/server/authorization'
import {
  assignMissingProfileDepartment,
  runDataIntegrityAudit,
} from '../lib/server/services/data-integrity'
import { listVerificationCenterQueuePaged } from '../lib/server/services/verification'
import { prisma } from '../lib/server/db'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'

const createdIds: {
  userIds: string[]
  studentProfileIds: string[]
  auditLogIds: string[]
} = {
  userIds: [],
  studentProfileIds: [],
  auditLogIds: [],
}

let institutionId = ''
let deptId = ''
let studentRoleId = ''
let adminPrincipal: AuthenticatedPrincipal
let studentPrincipal: AuthenticatedPrincipal
let syntheticStudentProfileId = ''

before(async () => {
  await assertSafeDisposablePgTargets(RUNTIME_URL, ADMIN_URL)
  const admin = await prisma.user.findFirst({
    where: {
      isActive: true,
      role: {
        key: 'INSTITUTION_ADMIN',
        rolePermissions: { some: { permission: { key: 'user:manage' } } },
      },
    },
    select: {
      id: true,
      institutionId: true,
      roleId: true,
      role: {
        select: {
          rolePermissions: { select: { permission: { select: { key: true } } } },
        },
      },
    },
  })
  assert.ok(admin, 'Expected at least one active INSTITUTION_ADMIN in isolated PG17')
  institutionId = admin.institutionId

  const dept = await prisma.department.findFirst({
    where: { institutionId },
    select: { id: true, code: true },
  })
  assert.ok(dept, 'Expected at least one department in isolated PG17')
  deptId = dept.id

  const studentRole = await prisma.role.findFirst({
    where: { institutionId, key: 'STUDENT' },
    select: { id: true },
  })
  assert.ok(studentRole, 'Expected STUDENT role in isolated PG17')
  studentRoleId = studentRole.id

  adminPrincipal = {
    userId: admin.id,
    institutionId: admin.institutionId,
    roleId: admin.roleId,
    permissions: admin.role.rolePermissions.map((rp) => rp.permission.key),
  }

  studentPrincipal = {
    userId: 'synthetic-student-authz-check',
    institutionId: admin.institutionId,
    roleId: studentRole.id,
    permissions: ['profile:self'],
  }

  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`
  const user = await prisma.user.create({
    data: {
      institutionId,
      roleId: studentRoleId,
      email: `phase02.missingdept.${suffix}@example.test`,
      firstName: 'Phase02',
      lastName: 'MissingDept',
      isActive: true,
      mustChangePassword: false,
    },
    select: { id: true },
  })
  createdIds.userIds.push(user.id)

  const sp = await prisma.studentProfile.create({
    data: {
      institutionId,
      userId: user.id,
      departmentId: null,
      enrollmentNumber: `PH02-${suffix}`,
    },
    select: { id: true },
  })
  syntheticStudentProfileId = sp.id
  createdIds.studentProfileIds.push(sp.id)
})

after(async () => {
  await prisma.$disconnect()
  const pg = new Client({ connectionString: ADMIN_URL })
  await pg.connect()
  try {
    if (createdIds.studentProfileIds.length > 0) {
      await pg.query(
        `DELETE FROM "VerificationAuditLog" WHERE institution_id = $1 AND "itemId" = ANY($2::text[])`,
        [institutionId, createdIds.studentProfileIds],
      )
      await pg.query(
        `DELETE FROM "StudentProfile" WHERE institution_id = $1 AND id = ANY($2::text[])`,
        [institutionId, createdIds.studentProfileIds],
      )
    }
    if (createdIds.userIds.length > 0) {
      await pg.query(
        `DELETE FROM "User" WHERE institution_id = $1 AND id = ANY($2::text[])`,
        [institutionId, createdIds.userIds],
      )
    }
  } finally {
    await pg.end()
  }
})

describe('Phase 02 — Data Integrity & Verification Quick Views', () => {
  it('blocks non-admin callers from running data integrity audits', async () => {
    await assert.rejects(() => runDataIntegrityAudit(studentPrincipal))
  })

  it('detects synthetic student missing department in read-only audit', async () => {
    const audit = await runDataIntegrityAudit(adminPrincipal)
    assert.ok(audit.checks.studentsMissingDepartment >= 1)
    assert.equal(audit.healthy, false)
    assert.ok(
      audit.missingDepartmentProfiles.some(
        (p) => p.profileType === 'STUDENT' && p.profileId === syntheticStudentProfileId,
      ),
    )
  })

  it('rejects missing-department assignment with invalid reason or non-existent department', async () => {
    await assert.rejects(() =>
      assignMissingProfileDepartment({
        principal: adminPrincipal,
        profileType: 'STUDENT',
        profileId: syntheticStudentProfileId,
        departmentId: deptId,
        reason: 'ok',
      }),
    )
    await assert.rejects(() =>
      assignMissingProfileDepartment({
        principal: adminPrincipal,
        profileType: 'STUDENT',
        profileId: syntheticStudentProfileId,
        departmentId: 'non-existent-dept-id',
        reason: 'Verified against admission register.',
      }),
    )
  })

  it('assigns missing department once, logs audit trail, and refuses silent overwrite', async () => {
    const res = await assignMissingProfileDepartment({
      principal: adminPrincipal,
      profileType: 'STUDENT',
      profileId: syntheticStudentProfileId,
      departmentId: deptId,
      reason: 'Verified against synthetic admission register.',
    })
    assert.equal(res.profileId, syntheticStudentProfileId)

    const updated = await prisma.studentProfile.findUnique({
      where: { institutionId_id: { institutionId, id: syntheticStudentProfileId } },
      select: { departmentId: true },
    })
    assert.equal(updated?.departmentId, deptId)

    const auditEntry = await prisma.verificationAuditLog.findFirst({
      where: {
        institutionId,
        itemType: 'STUDENT_PROFILE_DEPARTMENT',
        itemId: syntheticStudentProfileId,
        action: 'MISSING_DEPARTMENT_ASSIGNED',
      },
      select: { id: true, actorUserId: true },
    })
    assert.ok(auditEntry, 'Expected audit log entry for missing department assignment')
    assert.equal(auditEntry.actorUserId, adminPrincipal.userId)

    // Refuses to overwrite an already-assigned department
    await assert.rejects(() =>
      assignMissingProfileDepartment({
        principal: adminPrincipal,
        profileType: 'STUDENT',
        profileId: syntheticStudentProfileId,
        departmentId: deptId,
        reason: 'Attempting duplicate assignment.',
      }),
    )
  })

  it('supports missingEvidenceOnly and unassignedOnly quick-view predicates cleanly', async () => {
    const [allRes, missingRes, unassignedRes, combinedRes] = await Promise.all([
      listVerificationCenterQueuePaged({ principal: adminPrincipal, limit: 50 }),
      listVerificationCenterQueuePaged({
        principal: adminPrincipal,
        missingEvidenceOnly: true,
        limit: 50,
      }),
      listVerificationCenterQueuePaged({
        principal: adminPrincipal,
        unassignedOnly: true,
        limit: 50,
      }),
      listVerificationCenterQueuePaged({
        principal: adminPrincipal,
        unassignedOnly: true,
        missingEvidenceOnly: true,
        limit: 50,
      }),
    ])

    assert.ok(missingRes.totalCount <= allRes.totalCount)
    assert.ok(unassignedRes.totalCount <= allRes.totalCount)
    assert.ok(combinedRes.totalCount <= unassignedRes.totalCount)
    assert.ok(combinedRes.totalCount <= missingRes.totalCount)
    for (const row of missingRes.items) {
      assert.equal(row.fileUrl, null, 'missingEvidenceOnly must only return rows without fileUrl')
    }
    for (const row of unassignedRes.items) {
      assert.equal(row.assignedToUserId, null, 'unassignedOnly must only return unassigned rows')
    }
  })
})
