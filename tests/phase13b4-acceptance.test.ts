import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import { cleanupDypsemDemoDataset } from '../lib/demo-seed/cleanup'
import { escapeCsvCell } from '../lib/csv'
import { sanitizeCallbackUrl } from '../lib/auth-redirect'
import { sanitizeResumeUrl } from '../lib/resume-builder'
import { resolveLocalBlobPath } from '../lib/server/repositories/blob-document-storage'
import { sanitizeArchiveSegment } from '../lib/server/streaming-zip'
import { runStudioReport } from '../lib/server/services/report-studio'

const PG17_URL = process.env.ATTAINLY_PG17_TEST_URL

describe('Phase 13B.4/13B.5 — Performance, >50k Export, Same-Inst Cleanup & Security Closure', () => {
  it('verifies Indian local-time (Asia/Kolkata) deterministic semantics and security sanitization invariants', () => {
    // 2026-12-02T20:00:00Z is 2026-12-03 01:30 IST
    assert.equal(
      new Date('2026-12-02T20:00:00.000Z').toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }),
      '3/12/2026',
    )

    // CSV formula injection
    for (const payload of ['=CMD|calc', '+1+1', '-2+3', '@SUM(A1)', '\t=1', '\r=1']) {
      const safe = escapeCsvCell(payload)
      assert.ok(safe.startsWith("'") || safe.startsWith('"\''), `Unsafe CSV cell: ${safe}`)
    }

    // Open redirect / XSS / SSRF-like URLs
    assert.equal(sanitizeCallbackUrl('//evil.example.com', 'https://attainly.app'), null)
    assert.equal(sanitizeCallbackUrl('javascript:alert(1)', 'https://attainly.app'), null)
    assert.equal(sanitizeResumeUrl('javascript:alert(1)'), null)
    assert.equal(sanitizeResumeUrl('data:text/html,<script>1</script>'), null)

    // Path traversal stays jailed inside tmpdir/attainly-blobs
    const blobRoot = path.resolve(path.join(os.tmpdir(), 'attainly-blobs'))
    const safeBlob = resolveLocalBlobPath('../../etc/passwd')
    assert.equal(safeBlob.startsWith(`${blobRoot}${path.sep}`), true)
    assert.equal(safeBlob.includes('..'), false)
    assert.equal(sanitizeArchiveSegment('../../secret.pdf').includes('..'), false)
  })

  if (!PG17_URL) {
    it('skips PG17 Phase 13B.4 tests when ATTAINLY_PG17_TEST_URL is unset', { skip: true }, () => {})
    return
  }

  it('exports > 50,000 rows (50,100 rows) completely from PG17 without silent truncation', async () => {
    const adminUrl = process.env.ATTAINLY_PG17_ADMIN_URL ?? PG17_URL!
    const pool = new Pool({ connectionString: adminUrl, max: 5 })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    const instId = `bulk_50k_inst_${Date.now()}`
    const roleId = `${instId}_r`
    const userId = `${instId}_u`
    const spId = `${instId}_sp`
    const adminBulk = {
      institutionId: instId,
      userId,
      roleId,
      roleKey: 'INSTITUTION_ADMIN',
      email: 'admin@bulk50k.test',
      name: 'Bulk 50K',
      permissions: ['report:view', 'user:manage', 'institution:manage'],
    }
    try {
      await prisma.institution.create({ data: { id: instId, name: 'Bulk 50K', slug: instId } })
      await prisma.role.create({ data: { id: roleId, institutionId: instId, key: 'INSTITUTION_ADMIN', name: 'Admin' } })
      await prisma.user.create({ data: { id: userId, institutionId: instId, roleId, email: 'admin@bulk50k.test', firstName: 'B', lastName: '50K' } })
      await prisma.studentProfile.create({ data: { id: spId, institutionId: instId, userId, enrollmentNumber: 'B50K-1' } })

      const rows = Array.from({ length: 50100 }, (_, i) => ({
        institutionId: instId,
        studentProfileId: spId,
        title: `B50K_${i + 1}`,
        category: 'TECHNICAL' as const,
        categoryCode: 'TECHNICAL',
        status: 'PARTICIPATION' as const,
        verificationStatus: 'VERIFIED' as const,
        awardedAt: new Date('2026-03-10T00:00:00.000Z'),
      }))
      for (let i = 0; i < rows.length; i += 5000) {
        await prisma.achievement.createMany({ data: rows.slice(i, i + 5000) })
      }

      const report = await runStudioReport(adminBulk, 'ACHIEVEMENTS', {
        dateFrom: '2026-01-01',
        dateTo: '2026-12-31',
        exportAll: true,
      })
      assert.equal(report.rows.length, 50100)
      assert.equal(report.truncated, undefined)
    } finally {
      await prisma.institution.deleteMany({ where: { id: instId } })
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('cleanupDypsemDemoDataset preserves post-seed records within the same institution', async () => {
    const adminUrl = process.env.ATTAINLY_PG17_ADMIN_URL
    if (!adminUrl) return
    const pool = new Pool({ connectionString: adminUrl, max: 3 })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    const instId = `same_inst_preserve_${Date.now()}`
    const roleId = `${instId}_r`
    const manifestUserId = `${instId}_u_manifest`
    const postSeedUserId = `${instId}_u_postseed`
    const tmpManifest = path.join(os.tmpdir(), `phase13b4-manifest-${Date.now()}.json`)
    try {
      await prisma.institution.create({ data: { id: instId, name: 'Same Inst Preserve', slug: `${instId}-demo` } })
      await prisma.role.create({ data: { id: roleId, institutionId: instId, key: 'STUDENT', name: 'Student' } })
      await prisma.user.createMany({
        data: [
          { id: manifestUserId, institutionId: instId, roleId, email: 'm@t.demo', firstName: 'M', lastName: 'U' },
          { id: postSeedUserId, institutionId: instId, roleId, email: 'p@t.demo', firstName: 'P', lastName: 'U' },
        ],
      })
      fs.writeFileSync(
        tmpManifest,
        JSON.stringify({
          seedVersion: '13B.1',
          generatedAt: new Date().toISOString(),
          referenceDate: '2026-12-02',
          institutionId: instId,
          controlInstitutionId: instId,
          counts: {},
          ids: {
            institutionIds: [instId],
            userIds: [manifestUserId],
            eventIds: [],
            documentIds: [],
            inspectionIds: [],
            dataRequestIds: [],
            exportJobIds: [],
            importJobIds: [],
          },
          credentials: [],
        }),
      )

      const res = await cleanupDypsemDemoDataset(prisma, { manifestPath: tmpManifest })
      assert.equal(res.removedUsers, 1)
      assert.equal(res.removedInstitutions, 0, 'Must NOT delete institution when post-seed user remains')
      const kept = await prisma.user.findUnique({ where: { institutionId_id: { institutionId: instId, id: postSeedUserId } } })
      assert.ok(kept, 'Post-seed user in same institution must be preserved')
    } finally {
      await prisma.institution.deleteMany({ where: { id: instId } })
      if (fs.existsSync(tmpManifest)) fs.unlinkSync(tmpManifest)
      await prisma.$disconnect()
      await pool.end()
    }
  })
})
