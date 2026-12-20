import test from 'node:test'
import assert from 'node:assert/strict'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import { prisma } from '../lib/server/db'
import { runStudioReport } from '../lib/server/services/report-studio'

const PG17_URL = process.env.ATTAINLY_PG17_TEST_URL
const ADMIN_URL = process.env.ATTAINLY_PG17_ADMIN_URL
const skipReason = PG17_URL && ADMIN_URL ? false : 'ATTAINLY_PG17_TEST_URL/ADMIN_URL not set'

async function getPrincipal(email: string) {
  const user = await prisma.user.findFirst({
    where: { email, isActive: true },
    include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
  })
  assert.ok(user, `Missing synthetic user ${email}`)
  return {
    userId: user.id,
    institutionId: user.institutionId,
    roleId: user.roleId,
    permissions: user.role.rolePermissions.map((rp) => rp.permission.key),
  }
}

test('Phase 4C.1 PG17: A01 default HACKATHONS verified, A03 aging/coverage scope & A05 determinism', { skip: skipReason }, async () => {
  const admin = await getPrincipal('admin@dypsem.attainly.demo')
  const cseCoord = await getPrincipal('coordinator.cse@dypsem.attainly.demo')
  const cseDept = await prisma.department.findFirst({
    where: { institutionId: admin.institutionId, code: 'CSE' },
    select: { id: true },
  })
  assert.ok(cseDept)

  // Part A: CSE coordinator with NO explicit departmentId MUST match Admin explicit CSE
  const [adminAllLaggards, adminCseLaggards, coordNoFilterLaggards] = await Promise.all([
    runStudioReport(admin, 'COMPLETENESS_LAGGARDS', {}),
    runStudioReport(admin, 'COMPLETENESS_LAGGARDS', { departmentId: cseDept.id }),
    runStudioReport(cseCoord, 'COMPLETENESS_LAGGARDS', {}),
  ])
  assert.equal(coordNoFilterLaggards.totalRows, adminCseLaggards.totalRows)
  assert.ok(coordNoFilterLaggards.totalRows! < adminAllLaggards.totalRows!)

  const [adminAllCrp, adminCseCrp, coordNoFilterCrp] = await Promise.all([
    runStudioReport(admin, 'CERT_RESEARCH_PATENT', {}),
    runStudioReport(admin, 'CERT_RESEARCH_PATENT', { departmentId: cseDept.id }),
    runStudioReport(cseCoord, 'CERT_RESEARCH_PATENT', {}),
  ])
  assert.equal(coordNoFilterCrp.totalRows, adminCseCrp.totalRows)
  assert.ok(coordNoFilterCrp.totalRows! < adminAllCrp.totalRows!)

  // A03: VERIFICATION_AGING & CRITERION_COVERAGE must return [] for department-scoped coordinators
  const [adminAging, coordAging, adminCov, coordCov] = await Promise.all([
    runStudioReport(admin, 'VERIFICATION_AGING', {}),
    runStudioReport(cseCoord, 'VERIFICATION_AGING', {}),
    runStudioReport(admin, 'CRITERION_COVERAGE', {}),
    runStudioReport(cseCoord, 'CRITERION_COVERAGE', {}),
  ])
  assert.ok(adminAging.totalRows! > 0, 'Admin must see VERIFICATION_AGING rows')
  assert.equal(coordAging.totalRows, 0, 'Coordinator must not receive institution-wide VERIFICATION_AGING')
  assert.ok(adminCov.totalRows! > 0, 'Admin must see CRITERION_COVERAGE rows')
  assert.equal(coordCov.totalRows, 0, 'Coordinator must not receive institution-wide CRITERION_COVERAGE')

  // A01: Positive fixture — flip one internal hackathon participant to REGISTERED/PRESENT/confirmedAt=null
  const adminPool = new Pool({ connectionString: ADMIN_URL, max: 1 })
  const adminPrisma = new PrismaClient({ adapter: new PrismaPg(adminPool) })
  const targetPart = await adminPrisma.eventParticipation.findFirst({
    where: {
      institutionId: admin.institutionId,
      registrationStatus: 'CONFIRMED',
      confirmedAt: { not: null },
      event: { categoryCode: 'HACKATHON' },
      user: { student: { isNot: null } },
    },
    select: {
      id: true,
      registrationStatus: true,
      attendanceStatus: true,
      confirmedAt: true,
      confirmedByUserId: true,
    },
  })
  assert.ok(targetPart, 'Expected at least one confirmed internal hackathon student participation')

  try {
    await adminPrisma.eventParticipation.update({
      where: { institutionId_id: { institutionId: admin.institutionId, id: targetPart.id } },
      data: {
        registrationStatus: 'REGISTERED',
        attendanceStatus: 'PRESENT',
        confirmedAt: null,
        confirmedByUserId: null,
      },
    })

    const [hackDefault, hackVerified, hackPending, hackAll, hack1901] = await Promise.all([
      runStudioReport(admin, 'HACKATHONS', {}),
      runStudioReport(admin, 'HACKATHONS', { verificationStatus: 'VERIFIED' }),
      runStudioReport(admin, 'HACKATHONS', { verificationStatus: 'PENDING' }),
      runStudioReport(admin, 'HACKATHONS', { verificationStatus: 'ALL' }),
      runStudioReport(admin, 'HACKATHONS', { batchYear: 1901 }),
    ])
    assert.equal(
      hackDefault.totalRows,
      hackVerified.totalRows,
      'Default HACKATHONS baseline must strictly match explicit VERIFIED count',
    )
    assert.equal(hackPending.totalRows, 1, 'Explicit PENDING must return the 1 unconfirmed-present participant')
    assert.equal(hackPending.rows[0].verificationStatus, 'PENDING')
    assert.equal(hackAll.totalRows, hackVerified.totalRows! + hackPending.totalRows!)
    assert.equal(hack1901.totalRows, 0, 'batchYear=1901 must return 0 rows')

    // A05: Deterministic tie-breaker ordering across repeated calls
    const hackDefault2 = await runStudioReport(admin, 'HACKATHONS', { pageSize: 25 })
    assert.deepEqual(hackDefault.rows, hackDefault2.rows, 'HACKATHONS rows must be deterministically ordered')
  } finally {
    await adminPrisma.eventParticipation.update({
      where: { institutionId_id: { institutionId: admin.institutionId, id: targetPart.id } },
      data: {
        registrationStatus: targetPart.registrationStatus,
        attendanceStatus: targetPart.attendanceStatus,
        confirmedAt: targetPart.confirmedAt,
        confirmedByUserId: targetPart.confirmedByUserId,
      },
    })
    await adminPrisma.$disconnect()
    await adminPool.end()
  }

  // CERT_RESEARCH_PATENT Pending & Rejected must not return VERIFIED groups
  const [crpPending, crpRejected] = await Promise.all([
    runStudioReport(admin, 'CERT_RESEARCH_PATENT', { verificationStatus: 'PENDING' }),
    runStudioReport(admin, 'CERT_RESEARCH_PATENT', { verificationStatus: 'REJECTED' }),
  ])
  for (const r of crpPending.rows) assert.notEqual(r.verificationStatus, 'VERIFIED')
  for (const r of crpRejected.rows) assert.notEqual(r.verificationStatus, 'VERIFIED')

  // Phase 4C.2 A01: Streamed export rows MUST match full report rows in EXACT order (0 mismatches!)
  const fullHack = await runStudioReport(admin, 'HACKATHONS', { exportAll: true })
  const streamedHack: Array<Record<string, unknown>> = []
  await runStudioReport(
    admin,
    'HACKATHONS',
    { exportAll: true },
    async (_cols, batch) => {
      streamedHack.push(...batch)
    },
  )
  assert.equal(streamedHack.length, fullHack.rows.length, 'Streamed and full Hackathon row counts must match')
  assert.deepEqual(streamedHack, fullHack.rows, 'Every Hackathon row position must match between preview and streamed export')

  // Phase 4C.2 A05: CERTIFICATIONS batchYear=1901 must exclude faculty certifications and return 0 rows
  const cert1901 = await runStudioReport(admin, 'CERTIFICATIONS', { batchYear: 1901 })
  assert.equal(cert1901.totalRows, 0, 'CERTIFICATIONS batchYear=1901 must exclude faculty certifications')
})
