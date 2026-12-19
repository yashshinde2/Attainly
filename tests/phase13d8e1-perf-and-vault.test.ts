import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { prisma } from '../lib/server/db'
import { listDocumentVault } from '../lib/server/services/document-vault'
import { checkApplicationSchemaReadiness } from '../lib/server/schema-readiness'

const PG17_URL = process.env.ATTAINLY_PG17_TEST_URL
const skipReason = PG17_URL ? false : 'ATTAINLY_PG17_TEST_URL not set'

test('Document Vault uses DB-level count, skip/take, deterministic orderBy, and page clamping', () => {
  const src = readFileSync('lib/server/services/document-vault.ts', 'utf8')
  assert.match(src, /prisma\.document\.count/)
  assert.match(src, /skip:\s*\(page\s*-\s*1\)\s*\*\s*pageSize/)
  assert.match(src, /take:\s*pageSize/)
  assert.match(src, /orderBy:\s*\[\{\s*createdAt:\s*'desc'\s*\},\s*\{\s*id:\s*'desc'\s*\}\]/)
  assert.equal(/\.slice\(start/.test(src), false, 'Must not paginate using JS slice')

  const uiSrc = readFileSync('components/admin/document-vault.tsx', 'utf8')
  assert.match(uiSrc, /if\s*\(entityType\)\s*p\.set\('entityType'/)
  assert.match(uiSrc, /setSelectedIds\(\[\]\)/)
})

test('Document Vault handles empty dataset & page clamping on PG17', { skip: skipReason }, async () => {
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

  const res = await listDocumentVault(principal, { page: 999, pageSize: 25 })
  assert.equal(res.pageSize, 25)
  assert.ok(res.page >= 1)
  assert.ok(res.page <= Math.max(1, Math.ceil(res.total / res.pageSize)))
})

test('Schema readiness check reports ready=true on isolated PG17', { skip: skipReason }, async () => {
  const readiness = await checkApplicationSchemaReadiness()
  assert.equal(readiness.ready, true, `Missing tables/columns: ${JSON.stringify(readiness)}`)
  assert.deepEqual(readiness.missingTables, [])
  assert.deepEqual(readiness.missingColumns, [])
})
