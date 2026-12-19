import test from 'node:test'
import assert from 'node:assert/strict'
import { prisma } from '../lib/server/db'
import { VALID_DOCUMENT_OWNER_ROLES, listDocumentVault } from '../lib/server/services/document-vault'
import { parseBoundedPage, parseStringParam } from '../lib/url-params'

const PG17_URL = process.env.ATTAINLY_PG17_TEST_URL
const skipReason = PG17_URL ? false : 'ATTAINLY_PG17_TEST_URL not set'

test('A01: Document Vault uses canonical role keys (INSTITUTION_ADMIN, not ADMIN)', () => {
  assert.equal(VALID_DOCUMENT_OWNER_ROLES.has('INSTITUTION_ADMIN'), true)
  assert.equal(VALID_DOCUMENT_OWNER_ROLES.has('DEPARTMENT_COORDINATOR'), true)
  assert.equal(VALID_DOCUMENT_OWNER_ROLES.has('STUDENT'), true)
  assert.equal(VALID_DOCUMENT_OWNER_ROLES.has('FACULTY'), true)
  assert.equal(VALID_DOCUMENT_OWNER_ROLES.has('ADMIN'), false)
})

test('A02: parseBoundedPage and parseStringParam reject partial/malformed/negative/decimal/array params', () => {
  assert.equal(parseBoundedPage(undefined), 1)
  assert.equal(parseBoundedPage('12abc'), 1)
  assert.equal(parseBoundedPage('-5'), 1)
  assert.equal(parseBoundedPage('1.5'), 1)
  assert.equal(parseBoundedPage('0'), 1)
  assert.equal(parseBoundedPage('999999999999'), 10000)
  assert.equal(parseBoundedPage(['3', '9']), 3)
  assert.equal(parseStringParam(['  CSE  ', 'DSE']), 'CSE')
  assert.equal(parseStringParam('   '), undefined)
})

test('A01/A05: Document Vault filters by INSTITUTION_ADMIN/STUDENT/FACULTY canonically on PG17', { skip: skipReason }, async () => {
  const admin = await prisma.user.findFirst({
    where: { email: 'admin@dypsem.attainly.demo', isActive: true },
    include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
  })
  assert.ok(admin)
  const principal = {
    userId: admin.id,
    institutionId: admin.institutionId,
    roleId: admin.roleId,
    permissions: admin.role.rolePermissions.map((rp) => rp.permission.key),
  }

  for (const role of ['STUDENT', 'FACULTY', 'INSTITUTION_ADMIN', 'DEPARTMENT_COORDINATOR'] as const) {
    const res = await listDocumentVault(principal, { ownerRole: role, page: 1, pageSize: 25 })
    assert.ok(res.items.every((item) => item.ownerRole === role))
  }
})
