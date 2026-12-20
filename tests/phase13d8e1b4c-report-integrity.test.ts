import test from 'node:test'
import assert from 'node:assert/strict'
import { prisma } from '../lib/server/db'
import { runStudioReport } from '../lib/server/services/report-studio'

const PG17_URL = process.env.ATTAINLY_PG17_TEST_URL
const skipReason = PG17_URL ? false : 'ATTAINLY_PG17_TEST_URL not set'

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

test('Phase 4C PG17: Coordinator dept scope, HACKATHONS & CERT_RESEARCH_PATENT filters', { skip: skipReason }, async () => {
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
  assert.equal(
    coordNoFilterLaggards.totalRows,
    adminCseLaggards.totalRows,
    'CSE coordinator COMPLETENESS_LAGGARDS without filter must equal explicit CSE count',
  )
  assert.ok(
    coordNoFilterLaggards.totalRows! < adminAllLaggards.totalRows!,
    'CSE coordinator must not receive institution-wide completeness laggards',
  )

  const [adminAllCrp, adminCseCrp, coordNoFilterCrp] = await Promise.all([
    runStudioReport(admin, 'CERT_RESEARCH_PATENT', {}),
    runStudioReport(admin, 'CERT_RESEARCH_PATENT', { departmentId: cseDept.id }),
    runStudioReport(cseCoord, 'CERT_RESEARCH_PATENT', {}),
  ])
  assert.equal(
    coordNoFilterCrp.totalRows,
    adminCseCrp.totalRows,
    'CSE coordinator CERT_RESEARCH_PATENT without filter must equal explicit CSE count',
  )
  assert.ok(
    coordNoFilterCrp.totalRows! < adminAllCrp.totalRows!,
    'CSE coordinator must not receive institution-wide CERT_RESEARCH_PATENT groups',
  )

  // Part C: HACKATHONS Pending, Rejected & batchYear=1901 must NOT return verified rows
  const [hackPending, hackRejected, hack1901] = await Promise.all([
    runStudioReport(admin, 'HACKATHONS', { verificationStatus: 'PENDING' }),
    runStudioReport(admin, 'HACKATHONS', { verificationStatus: 'REJECTED' }),
    runStudioReport(admin, 'HACKATHONS', { batchYear: 1901 }),
  ])
  for (const r of hackPending.rows) {
    assert.notEqual(r.verificationStatus, 'VERIFIED', 'HACKATHONS Pending must not include VERIFIED rows')
  }
  for (const r of hackRejected.rows) {
    assert.notEqual(r.verificationStatus, 'VERIFIED', 'HACKATHONS Rejected must not include VERIFIED rows')
  }
  assert.equal(hack1901.totalRows, 0, 'HACKATHONS batchYear=1901 must return 0 rows')

  // Part C: CERT_RESEARCH_PATENT Pending & Rejected must NOT return VERIFIED groups
  const [crpPending, crpRejected] = await Promise.all([
    runStudioReport(admin, 'CERT_RESEARCH_PATENT', { verificationStatus: 'PENDING' }),
    runStudioReport(admin, 'CERT_RESEARCH_PATENT', { verificationStatus: 'REJECTED' }),
  ])
  for (const r of crpPending.rows) {
    assert.notEqual(r.verificationStatus, 'VERIFIED', 'CERT_RESEARCH_PATENT Pending must not include VERIFIED groups')
  }
  for (const r of crpRejected.rows) {
    assert.notEqual(r.verificationStatus, 'VERIFIED', 'CERT_RESEARCH_PATENT Rejected must not include VERIFIED groups')
  }
})
