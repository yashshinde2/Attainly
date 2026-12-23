import test from 'node:test'
import assert from 'node:assert/strict'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import {
  authorizeResourceAction,
  createDepartmentReportGrant,
  listMyActiveResponsibilities,
  renewAccessGrant,
} from '../lib/server/services/delegated-access'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'

const PG17_ADMIN_URL = process.env.ATTAINLY_PG17_ADMIN_URL
const SKIP_REASON = !PG17_ADMIN_URL ? 'ATTAINLY_PG17_ADMIN_URL not set' : false

test('Sprint 3.1.2 PG17: DB CHECK rejects NULL reportPreset, feature flag blocks admin too, renewal blocks shortening/gap, and responsibilities are discriminated', { skip: SKIP_REASON }, async () => {
  const pool = new Pool({ connectionString: PG17_ADMIN_URL, max: 3 })
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
  const prevFlag = process.env.ATTAINLY_DELEGATED_ACCESS_ENABLED
  const createdGrantIds: string[] = []

  try {
    const inst = await prisma.institution.findFirst({ where: { slug: 'dypsem-kolhapur-demo' } })
    assert.ok(inst)
    const [adminUser, facUser, dept, ay, evt] = await Promise.all([
      prisma.user.findFirst({
        where: { institutionId: inst.id, role: { key: 'INSTITUTION_ADMIN' }, isActive: true },
        include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
      }),
      prisma.user.findFirst({
        where: { institutionId: inst.id, role: { key: 'FACULTY' }, isActive: true },
        include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
      }),
      prisma.department.findFirst({ where: { institutionId: inst.id } }),
      prisma.academicYear.findFirst({ where: { institutionId: inst.id }, orderBy: { startDate: 'desc' } }),
      prisma.event.findFirst({ where: { institutionId: inst.id } }),
    ])
    assert.ok(adminUser && facUser && dept && ay && evt)

    const adminP: AuthenticatedPrincipal = {
      userId: adminUser.id,
      institutionId: inst.id,
      roleId: adminUser.roleId,
      permissions: adminUser.role.rolePermissions.map((rp) => rp.permission.key),
    }
    const facP: AuthenticatedPrincipal = {
      userId: facUser.id,
      institutionId: inst.id,
      roleId: facUser.roleId,
      permissions: facUser.role.rolePermissions.map((rp) => rp.permission.key),
    }

    // A03: Disabled feature flag fails closed EVEN for institution admins
    delete process.env.ATTAINLY_DELEGATED_ACCESS_ENABLED
    const adminDisabled = await authorizeResourceAction(adminP, {
      resourceType: 'EVENT',
      eventId: evt.id,
      capability: 'EVENT_SUMMARY_VIEW',
    })
    assert.equal(adminDisabled.allowed, false)
    assert.equal(adminDisabled.denialReason, 'FEATURE_DISABLED')

    // A07: PostgreSQL directly rejects DEPARTMENT_REPORT with NULL reportPreset
    await assert.rejects(
      () =>
        pool.query(
          `INSERT INTO public."AccessGrant" ("id", "institution_id", "recipientUserId", "grantedByUserId", "resourceType", "departmentId", "academicYearId", "reportPreset", "responsibilityName", "reason", "validFrom", "expiresAt", "updatedAt")
           VALUES ($1, $2, $3, $4, 'DEPARTMENT_REPORT', $5, $6, NULL, 'Invalid Null Preset', 'DB check test', NOW(), NOW() + interval '1 day', NOW())`,
          [`chk_null_${Date.now()}`, inst.id, facUser.id, adminUser.id, dept.id, ay.id],
        ),
      /AccessGrant_scope_exclusivity_chk|check constraint/i,
    )

    // Enable feature for renewal & discriminated union checks
    process.env.ATTAINLY_DELEGATED_ACCESS_ENABLED = 'true'
    const baseFrom = new Date(Date.now() - 60_000)
    const baseExpires = new Date(Date.now() + 3600_000)

    const deptGrant = await createDepartmentReportGrant(adminP, {
      recipientUserId: facUser.id,
      departmentId: dept.id,
      academicYearId: ay.id,
      reportPreset: 'HACKATHONS',
      responsibilityName: 'Sprint 3.1.2 Hackathon Stats',
      reason: 'Verify renewal continuity and discriminated union',
      capabilities: ['DEPARTMENT_REPORT_VIEW'],
      validFrom: baseFrom,
      expiresAt: baseExpires,
    })
    createdGrantIds.push(deptGrant.id)

    // A09: Discriminated union returns DEPARTMENT_REPORT with real department/AY/preset (no empty eventId)
    const mine = await listMyActiveResponsibilities(facP)
    const found = mine.find((r) => r.grantId === deptGrant.id)
    assert.ok(found)
    assert.equal(found.resourceType, 'DEPARTMENT_REPORT')
    if (found.resourceType === 'DEPARTMENT_REPORT') {
      assert.equal(found.reportPreset, 'HACKATHONS')
      assert.equal(found.departmentId, dept.id)
    }

    // A05: Active grant renewal rejects accidental shortening
    await assert.rejects(
      () =>
        renewAccessGrant(adminP, {
          grantId: deptGrant.id,
          expectedVersion: deptGrant.version,
          validFrom: baseFrom,
          expiresAt: new Date(baseExpires.getTime() - 1000),
          renewalReason: 'Accidental shortening should fail',
        }),
      /extend beyond/i,
    )

    // A05: Active grant renewal rejects future gap
    await assert.rejects(
      () =>
        renewAccessGrant(adminP, {
          grantId: deptGrant.id,
          expectedVersion: deptGrant.version,
          validFrom: new Date(baseExpires.getTime() + 60_000),
          expiresAt: new Date(baseExpires.getTime() + 3600_000),
          renewalReason: 'Future gap should fail',
        }),
      /access gap|interrupts access/i,
    )

    // A07: PostgreSQL directly rejects self-replacement
    await assert.rejects(
      () =>
        pool.query(
          `UPDATE public."AccessGrant" SET "replacedByGrantId" = "id" WHERE "institution_id" = $1 AND "id" = $2`,
          [inst.id, deptGrant.id],
        ),
      /AccessGrant_no_self_replace_chk|check constraint/i,
    )
  } finally {
    if (prevFlag === undefined) delete process.env.ATTAINLY_DELEGATED_ACCESS_ENABLED
    else process.env.ATTAINLY_DELEGATED_ACCESS_ENABLED = prevFlag
    if (createdGrantIds.length > 0) {
      await prisma.accessGrantAuditLog.deleteMany({ where: { grantId: { in: createdGrantIds } } })
      await prisma.accessGrantCapability.deleteMany({ where: { grantId: { in: createdGrantIds } } })
      await prisma.accessGrant.deleteMany({ where: { id: { in: createdGrantIds } } })
    }
    await prisma.$disconnect()
    await pool.end()
  }
})
