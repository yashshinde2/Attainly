import { Writable } from 'node:stream'
import { writeNativeXlsx } from '../lib/server/xlsx-export'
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
import { formatCalendarDate, formatInstitutionTimestamp } from '../lib/date-time'
import { getMaxCompletedSemester, validateCompletedSemesterChronology } from '../lib/academic-chronology'

const PG17_URL = process.env.ATTAINLY_PG17_TEST_URL

describe('Phase 13B.4/13B.5 — Performance, >50k Export, Same-Inst Cleanup & Security Closure', () => {
  it('verifies Indian local-time (Asia/Kolkata) timestamp vs calendar-date semantics, chronology, and security invariants', () => {
    // 2026-12-02T20:00:00Z is 2026-12-03 01:30 IST (timestamp) vs 2026-12-02 (UTC calendar date)
    const midnightBoundary = new Date('2026-12-02T20:00:00.000Z')
    assert.equal(formatInstitutionTimestamp(midnightBoundary), '03/12/2026')
    assert.equal(formatCalendarDate(midnightBoundary), '02/12/2026')

    // Academic chronology: reject future/current completed semester for ACTIVE, allow historical/lateral/graduated
    assert.ok(validateCompletedSemesterChronology(5, { currentSemester: 5, academicStatus: 'ACTIVE' }))
    assert.ok(validateCompletedSemesterChronology(7, { currentSemester: 5, academicStatus: 'ACTIVE' }))
    assert.equal(validateCompletedSemesterChronology(4, { currentSemester: 5, academicStatus: 'ACTIVE' }), null)
    assert.equal(validateCompletedSemesterChronology(3, { currentSemester: 5, academicStatus: 'ACTIVE' }), null)
    assert.equal(validateCompletedSemesterChronology(8, { currentSemester: 8, academicStatus: 'GRADUATED' }), null)
    assert.equal(getMaxCompletedSemester({ currentSemester: 5, academicStatus: 'ACTIVE' }), 4)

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

  it('exports 100,000 rows completely and marks 100,001 rows explicitly truncated without duplicates', async () => {
    const adminUrl = process.env.ATTAINLY_PG17_ADMIN_URL ?? PG17_URL!
    const pool = new Pool({ connectionString: adminUrl, max: 5 })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    const instId = `bulk_100k_inst_${Date.now()}`
    const roleId = `${instId}_r`
    const userId = `${instId}_u`
    const spId = `${instId}_sp`
    const adminBulk = {
      institutionId: instId,
      userId,
      roleId,
      roleKey: 'INSTITUTION_ADMIN',
      email: 'admin@bulk100k.test',
      name: 'Bulk 100K',
      permissions: ['report:view', 'user:manage', 'institution:manage'],
    }
    try {
      await prisma.institution.create({ data: { id: instId, name: 'Bulk 100K', slug: instId } })
      await prisma.role.create({ data: { id: roleId, institutionId: instId, key: 'INSTITUTION_ADMIN', name: 'Admin' } })
      await prisma.user.create({ data: { id: userId, institutionId: instId, roleId, email: 'admin@bulk100k.test', firstName: 'B', lastName: '100K' } })
      await prisma.studentProfile.create({ data: { id: spId, institutionId: instId, userId, enrollmentNumber: 'B100K-1' } })

      // Insert 100,000 rows via fast SQL generate_series
      await prisma.$executeRawUnsafe(
        `INSERT INTO "Achievement" (
          id, institution_id, "studentProfileId", title, category, "categoryCode", status,
          "verificationStatus", "awardedAt", "createdAt"
        )
        SELECT
          $1 || '_' || g,
          $2,
          $3,
          'B100K_' || g,
          'TECHNICAL',
          'TECHNICAL',
          'PARTICIPATION',
          'VERIFIED',
          '2026-03-10T00:00:00.000Z'::timestamptz,
          '2026-03-10T00:00:00.000Z'::timestamptz
        FROM generate_series(1, 100000) AS g`,
        instId,
        instId,
        spId,
      )

      let workbookBytes = 0
      let exportedRows = 0
      let largestBatch = 0
      const baselineRss = process.memoryUsage().rss
      const started = performance.now()
      const report100k = await writeNativeXlsx(new Writable({
        write(chunk: Buffer, _encoding, done) {
          workbookBytes += chunk.length
          done()
        },
      }), (writeBatch) => runStudioReport(adminBulk, 'ACHIEVEMENTS', {
        dateFrom: '2026-01-01',
        dateTo: '2026-12-31',
        exportAll: true,
      }, async (columns, batch) => {
        largestBatch = Math.max(largestBatch, batch.length)
        exportedRows += batch.length
        await writeBatch(columns, batch)
      }))
      assert.equal(exportedRows, 100000)
      assert.equal(report100k.rows.length, 0)
      assert.ok(largestBatch <= 5000)
      assert.ok(workbookBytes > 0)
      console.log('100k PostgreSQL XLSX', {
        workbookBytes, largestBatch, elapsedMs: Math.round(performance.now() - started),
        baselineMiB: Math.round(baselineRss / 1048576),
        processPeakMiB: Math.round(process.resourceUsage().maxRSS / 1024),
      })
      assert.equal(report100k.totalRows, 100000)
      assert.equal(report100k.truncated, undefined)

      // Add 100,001st row -> bounded at 100,000 with explicit truncated=true and totalRows=100001
      await prisma.achievement.create({
        data: {
          institutionId: instId,
          studentProfileId: spId,
          title: 'B100K_100001',
          category: 'TECHNICAL',
          categoryCode: 'TECHNICAL',
          status: 'PARTICIPATION',
          verificationStatus: 'VERIFIED',
          awardedAt: new Date('2026-03-10T00:00:00.000Z'),
        },
      })
      const report100k1 = await runStudioReport(adminBulk, 'ACHIEVEMENTS', {
        dateFrom: '2026-01-01',
        dateTo: '2026-12-31',
        exportAll: true,
      })
      assert.equal(report100k1.rows.length, 100000)
      assert.equal(report100k1.totalRows, 100001)
      assert.equal(report100k1.truncated, true)
    } finally {
      await prisma.institution.deleteMany({ where: { id: instId } })
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('cleanupDypsemDemoDataset preserves post-seed records within the same institution and on manifest-owned users/events', async () => {
    const adminUrl = process.env.ATTAINLY_PG17_ADMIN_URL
    if (!adminUrl) return
    const pool = new Pool({ connectionString: adminUrl, max: 3 })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    const instId = `same_inst_preserve_${Date.now()}`
    const roleId = `${instId}_r`
    const deptId = `${instId}_d`
    const manifestUserId = `${instId}_u_manifest`
    const protectedManifestUserId = `${instId}_u_manifest_post`
    const protectedSpId = `${instId}_sp_post`
    const postSeedUserId = `${instId}_u_postseed`
    const manifestEventId = `${instId}_evt_manifest`
    const tmpManifest = path.join(os.tmpdir(), `phase13b4-manifest-${Date.now()}.json`)
    try {
      await prisma.institution.create({ data: { id: instId, name: 'Same Inst Preserve', slug: `${instId}-demo` } })
      await prisma.role.create({ data: { id: roleId, institutionId: instId, key: 'STUDENT', name: 'Student' } })
      await prisma.department.create({ data: { id: deptId, institutionId: instId, code: 'CSE', name: 'CSE' } })
      await prisma.user.createMany({
        data: [
          { id: manifestUserId, institutionId: instId, roleId, email: 'm@t.demo', firstName: 'M', lastName: 'U' },
          { id: protectedManifestUserId, institutionId: instId, roleId, email: 'mp@t.demo', firstName: 'MP', lastName: 'U' },
          { id: postSeedUserId, institutionId: instId, roleId, email: 'p@t.demo', firstName: 'P', lastName: 'U' },
        ],
      })
      await prisma.studentProfile.create({
        data: { id: protectedSpId, institutionId: instId, userId: protectedManifestUserId, departmentId: deptId, enrollmentNumber: 'MP-1' },
      })
      await prisma.event.create({
        data: {
          id: manifestEventId,
          institutionId: instId,
          departmentId: deptId,
          title: 'Manifest Event',
          type: 'WORKSHOP',
          startsAt: new Date('2026-03-01T00:00:00.000Z'),
          endsAt: new Date('2026-03-01T10:00:00.000Z'),
        },
      })

      const seedTime = new Date(Date.now() + 500)
      const postSeedTime = new Date(Date.now() + 60_000)
      // Post-seed achievement & participation attached to manifest-owned user & event
      await prisma.achievement.create({
        data: {
          institutionId: instId,
          studentProfileId: protectedSpId,
          title: 'Post-seed achievement',
          category: 'TECHNICAL',
          categoryCode: 'TECHNICAL',
          status: 'PARTICIPATION',
          createdAt: postSeedTime,
        },
      })
      await prisma.eventParticipation.create({
        data: {
          institutionId: instId,
          eventId: manifestEventId,
          userId: protectedManifestUserId,
          role: 'PARTICIPANT',
          registrationStatus: 'REGISTERED',
          createdAt: postSeedTime,
        },
      })

      fs.writeFileSync(
        tmpManifest,
        JSON.stringify({
          seedVersion: '13B.1',
          generatedAt: seedTime.toISOString(),
          referenceDate: '2026-12-02',
          institutionId: instId,
          controlInstitutionId: instId,
          counts: {},
          ids: {
            institutionIds: [instId],
            userIds: [manifestUserId, protectedManifestUserId],
            eventIds: [manifestEventId],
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
      assert.equal(res.preservedManifestUsers, 1)
      assert.equal(res.preservedManifestEvents, 1)
      assert.equal(res.removedInstitutions, 0, 'Must NOT delete institution when post-seed records remain')
      const keptPostUser = await prisma.user.findUnique({ where: { institutionId_id: { institutionId: instId, id: postSeedUserId } } })
      const keptProtectedUser = await prisma.user.findUnique({ where: { institutionId_id: { institutionId: instId, id: protectedManifestUserId } } })
      const keptProtectedEvent = await prisma.event.findUnique({ where: { institutionId_id: { institutionId: instId, id: manifestEventId } } })
      assert.ok(keptPostUser, 'Post-seed user in same institution must be preserved')
      assert.ok(keptProtectedUser, 'Manifest user with post-seed records must be preserved')
      assert.ok(keptProtectedEvent, 'Manifest event with post-seed participation must be preserved')
    } finally {
      await prisma.institution.deleteMany({ where: { id: instId } })
      if (fs.existsSync(tmpManifest)) fs.unlinkSync(tmpManifest)
      await prisma.$disconnect()
      await pool.end()
    }
  })
})
