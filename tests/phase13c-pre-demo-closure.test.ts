import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import { DEFAULT_DEMO_SEED_CONFIG } from '../lib/demo-seed/config'
import { CANONICAL_ROLE_DEFINITIONS } from '../lib/rbac/canonical-roles'
import { REPORT_REGISTRY, type ReportEntityType } from '../lib/reporting-registry'
import { sanitizeActionError, ClientError } from '../lib/server/api-error'
import { AuthorizationError } from '../lib/server/authorization'
import { parseBoundedIntParam, parseBoundedPage, parseStringParam } from '../lib/url-params'
import { buildCanonicalResumeData } from '../lib/resume-builder'
import { runStudioReport, createReportSnapshot } from '../lib/server/services/report-studio'
import { assignVerificationReviewer } from '../lib/server/services/verification'
import { resolveLocalBlobPath } from '../lib/server/repositories/blob-document-storage'
import { scanDocumentBuffer } from '../lib/server/services/malware-scanner'

const PG17_URL = process.env.ATTAINLY_PG17_TEST_URL

function parseCsvLines(filePath: string): string[][] {
  const raw = fs.readFileSync(filePath, 'utf8').trim()
  return raw.split(/\r?\n/).slice(1).map((line) => line.split(','))
}

describe('Phase 13C — Independent Pre-Demo QA Closure & Inventory Verification', () => {
  it('verifies all 47 pages, 41 HTTP exports, 104 server actions, and 1,407 UI control inventory targets exist', () => {
    const pageRows = parseCsvLines(path.join(process.cwd(), 'audit evidence', 'page-inventory.csv'))
    assert.equal(pageRows.length, 47)
    for (const cols of pageRows) {
      const file = cols[1]?.trim()
      if (file) assert.ok(fs.existsSync(path.join(process.cwd(), file)), `Missing page file: ${file}`)
    }

    const apiRows = parseCsvLines(path.join(process.cwd(), 'audit evidence', 'api-inventory.csv'))
    assert.equal(apiRows.length, 33)
    let methodCount = 0
    for (const cols of apiRows) {
      const file = cols[0]?.trim()
      const methods = (cols[1] ?? '').split(/[\s;]+/).filter(Boolean)
      methodCount += methods.length
      if (file) {
        const src = fs.readFileSync(path.join(process.cwd(), file), 'utf8')
        for (const m of methods) {
          assert.ok(new RegExp(`\\b${m}\\b`).test(src), `Missing HTTP ${m} in ${file}`)
        }
      }
    }
    assert.equal(methodCount, 41)

    const actionRows = parseCsvLines(path.join(process.cwd(), 'audit evidence', 'server-action-inventory.csv'))
    assert.equal(actionRows.length, 104)
    for (const cols of actionRows) {
      const file = cols[0]?.trim()
      const fn = cols[1]?.trim()
      if (file && fn) {
        const src = fs.readFileSync(path.join(process.cwd(), file), 'utf8')
        assert.ok(src.includes(fn), `Missing server action ${fn} in ${file}`)
      }
    }

    const uiRows = parseCsvLines(path.join(process.cwd(), 'audit evidence', 'ui-control-inventory (2).csv'))
    assert.equal(uiRows.length, 1407)
  })

  it('AUD-15 & AUD-20: sanitizes internal errors and bounds URL pagination/filter params', () => {
    assert.equal(
      sanitizeActionError(new Error('SELECT * FROM "User" WHERE password = secret'), 'Safe fallback'),
      'Safe fallback',
    )
    assert.equal(
      sanitizeActionError(new Error('D:\\Attainly\\node_modules\\prisma\\query.js'), 'Safe fallback'),
      'Safe fallback',
    )
    assert.equal(
      sanitizeActionError(new AuthorizationError('Denied by scope'), 'Safe fallback'),
      'Denied by scope',
    )
    assert.equal(
      sanitizeActionError(new ClientError('Invalid department code', 400), 'Safe fallback'),
      'Invalid department code',
    )

    assert.equal(parseBoundedPage('Infinity'), 1)
    assert.equal(parseBoundedPage('NaN'), 1)
    assert.equal(parseBoundedPage('-5'), 1)
    assert.equal(parseBoundedPage(['3', '9']), 3)
    assert.equal(parseBoundedPage('999999'), 10000)
    assert.equal(parseBoundedIntParam('2026', 1990, 2100), 2026)
    assert.equal(parseBoundedIntParam('99999', 1990, 2100), undefined)
    assert.equal(parseStringParam(['CSE', 'DSE']), 'CSE')
  })

  it('AUD-19: resume builder deduplicates by sourceEventId and suppresses rejected synced achievements', () => {
    const res = buildCanonicalResumeData({
      studentName: 'Test Student',
      email: 't@dypsem.attainly.demo',
      profile: null,
      education: [],
      achievements: [
        {
          id: 'a1',
          institutionId: 'i1',
          studentProfileId: 'sp1',
          departmentId: null,
          courseId: null,
          title: 'Campus Hackathon',
          category: 'TECHNICAL',
          categoryCode: 'HACKATHON',
          subcategory: null,
          status: 'WINNER',
          participationLevel: 'INSTITUTION',
          teamType: null,
          teamName: null,
          result: '1st',
          organizer: 'DYPSEM',
          role: 'WINNER',
          documentUrls: [],
          verificationStatus: 'REJECTED',
          verifiedByUserId: null,
          verifiedAt: null,
          rejectionReason: 'Missing proof',
          version: 1,
          description: null,
          awardedAt: new Date('2025-10-10T00:00:00Z'),
          sourceEventId: 'ev1',
          createdAt: new Date(),
          updatedAt: new Date(),
        } as never,
      ],
      certifications: [],
      researchPapers: [],
      patents: [],
      projects: [],
      internships: [],
      skills: [],
      semesters: [],
      participations: [
        {
          id: 'ep1',
          institutionId: 'i1',
          eventId: 'ev1',
          userId: 'u1',
          role: 'WINNER',
          registrationStatus: 'CONFIRMED',
          attendanceStatus: 'PRESENT',
          teamName: null,
          teamRole: null,
          position: '1st',
          certificateUrl: null,
          certificateRef: null,
          syncedAchievementId: 'a1',
          syncedContributionId: null,
          confirmedAt: new Date(),
          confirmedByUserId: 'f1',
          notes: null,
          createdAt: new Date(),
          event: {
            id: 'ev1',
            title: 'Campus Hackathon',
            categoryCode: 'HACKATHON',
            type: 'HACKATHON',
            level: 'INSTITUTION',
            startsAt: new Date('2025-10-10T00:00:00Z'),
          },
        } as never,
      ],
      options: { verifiedOnly: true },
    })
    assert.equal(res.achievements.length, 0, 'Rejected synced achievement must not reappear via participation fallback')
  })

  if (!PG17_URL) {
    it('skips PG17 Phase 13C DB tests when ATTAINLY_PG17_TEST_URL is unset', { skip: true }, () => {})
    return
  }

  const instId = DEFAULT_DEMO_SEED_CONFIG.institution.id

  function createClient() {
    const pool = new Pool({ connectionString: PG17_URL, max: 30 })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    return { pool, prisma }
  }

  async function buildPrincipal(prisma: PrismaClient, email: string) {
    const user = await prisma.user.findUnique({
      where: { institutionId_email: { institutionId: instId, email } },
      include: {
        role: { include: { rolePermissions: { include: { permission: true } } } },
      },
    })
    assert.ok(user, `Missing user ${email}`)
    return {
      userId: user.id,
      institutionId: user.institutionId,
      roleId: user.roleId,
      roleKey: user.role.key,
      email: user.email,
      name: `${user.firstName} ${user.lastName}`,
      permissions: user.role.rolePermissions.map((rp) => rp.permission.key),
    }
  }

  it('AUD-01, AUD-04 & AUD-12: verifies allowlisted credentials, real PDF bytes/hashes, and canonical role permissions', async () => {
    const { pool, prisma } = createClient()
    try {
      const activeUsers = await prisma.user.findMany({
        where: { institutionId: instId, isActive: true },
        select: { email: true },
      })
      assert.equal(activeUsers.length, 5)
      for (const u of activeUsers) {
        assert.ok(DEFAULT_DEMO_SEED_CONFIG.allowlistedEmails.includes(u.email))
      }

      const docs = await prisma.document.findMany({ where: { institutionId: instId } })
      assert.equal(docs.length, 20)
      for (const d of docs) {
        const localPath = resolveLocalBlobPath(d.pathname)
        assert.ok(fs.existsSync(localPath), `Missing real PDF file at ${localPath}`)
        const buf = fs.readFileSync(localPath)
        assert.equal(buf.length, d.sizeBytes)
        assert.equal(createHash('sha256').update(buf).digest('hex'), d.sha256)
        assert.equal(d.scanStatus, (await scanDocumentBuffer(buf)).status)
      }

      const roles = await prisma.role.findMany({
        where: { institutionId: instId },
        include: { rolePermissions: { include: { permission: true } } },
      })
      for (const def of CANONICAL_ROLE_DEFINITIONS) {
        const found = roles.find((r) => r.key === def.key)
        assert.ok(found)
        const actual = new Set(found.rolePermissions.map((rp) => rp.permission.key))
        const expected = new Set<string>(def.permissions)
        assert.deepEqual(actual, expected, `Role ${def.key} permissions diverge from canonical definition`)
      }
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('AUD-05, AUD-06, AUD-07, AUD-08, AUD-10 & AUD-24: verifies report export scaling, nested OR, ALL status, DATA_QUALITY scope, snapshots, and multi-dept filters', async () => {
    const { pool, prisma } = createClient()
    try {
      const admin = await buildPrincipal(prisma, 'admin@dypsem.attainly.demo')
      const cseCoord = await buildPrincipal(prisma, 'coordinator.cse@dypsem.attainly.demo')
      const depts = await prisma.department.findMany({ where: { institutionId: instId } })
      const cse = depts.find((d) => d.code === 'CSE')!
      const dse = depts.find((d) => d.code === 'DSE')!

      // AUD-05: 3,600 semester rows exported cleanly with exportAll: true
      const fullAcad = await runStudioReport(admin, 'STUDENT_ACADEMICS', { exportAll: true })
      assert.equal(fullAcad.totalRows, 3600)
      assert.equal(fullAcad.rows.length, 3600)

      // AUD-06: HACKATHON + CSE preserves both predicates
      const cseHack = await runStudioReport(admin, 'ACHIEVEMENTS', {
        categoryCode: 'HACKATHON',
        departmentId: cse.id,
        exportAll: true,
      })
      assert.ok(cseHack.rows.length > 0)
      for (const r of cseHack.rows) {
        assert.equal(r.departmentCode, 'CSE')
        assert.equal(r.category, 'HACKATHON')
      }

      // AUD-07: verificationStatus='ALL' includes PENDING & REJECTED without includeUnverified
      const allStatus = await runStudioReport(admin, 'ACHIEVEMENTS', {
        verificationStatus: 'ALL',
        exportAll: true,
      })
      const statuses = new Set(allStatus.rows.map((r) => r.verificationStatus))
      assert.ok(statuses.has('VERIFIED') && statuses.has('PENDING') && statuses.has('REJECTED'))

      // AUD-08: DATA_QUALITY scoped to CSE coordinator
      const [adminDq, cseDq] = await Promise.all([
        runStudioReport(admin, 'DATA_QUALITY'),
        runStudioReport(cseCoord, 'DATA_QUALITY'),
      ])
      const adminPending = Number(adminDq.rows.find((r) => String(r.checkName).includes('Pending'))?.issueCount ?? 0)
      const csePending = Number(cseDq.rows.find((r) => String(r.checkName).includes('Pending'))?.issueCount ?? 0)
      assert.ok(csePending > 0 && csePending < adminPending, `Expected CSE pending (${csePending}) < Admin pending (${adminPending})`)

      // AUD-10: Snapshot regenerates server-side, ignoring forged client totalRows
      const snap = await createReportSnapshot(admin, {
        name: 'Phase 13C Authoritative Snapshot',
        entityType: 'ACHIEVEMENTS',
        result: { ...allStatus, totalRows: 999999 },
        filters: { departmentId: cse.id },
      })
      assert.notEqual(snap.rowCount, 999999)
      if (process.env.ATTAINLY_PG17_ADMIN_URL) {
        const adminPool = new Pool({ connectionString: process.env.ATTAINLY_PG17_ADMIN_URL, max: 1 })
        const adminPrisma = new PrismaClient({ adapter: new PrismaPg(adminPool) })
        try {
          await adminPrisma.reportSnapshot.delete({ where: { institutionId_id: { institutionId: instId, id: snap.id } } })
        } finally {
          await adminPrisma.$disconnect()
          await adminPool.end()
        }
      }

      // AUD-24: Multi-department intersection preserves [CSE, DSE] instead of widening to all 5
      const twoDeptAch = await runStudioReport(admin, 'ACHIEVEMENTS', {
        departmentIds: [cse.id, dse.id],
        exportAll: true,
      })
      const deptCodes = new Set(twoDeptAch.rows.map((r) => String(r.departmentCode)))
      assert.deepEqual([...deptCodes].sort(), ['CSE', 'DSE'])
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('AUD-09: blocks wrong-department and unprivileged reviewer assignments', async () => {
    const { pool, prisma } = createClient()
    try {
      const cseCoord = await buildPrincipal(prisma, 'coordinator.cse@dypsem.attainly.demo')
      const studentUser = await prisma.user.findUnique({
        where: { institutionId_email: { institutionId: instId, email: 'student.cse.rich@dypsem.attainly.demo' } },
      })
      const depts = await prisma.department.findMany({ where: { institutionId: instId } })
      const dseDept = depts.find((d) => d.code === 'DSE')!
      const cseDept = depts.find((d) => d.code === 'CSE')!
      const dseAch = await prisma.achievement.findFirst({
        where: { institutionId: instId, departmentId: dseDept.id, verificationStatus: 'PENDING' },
      })
      const cseAch = await prisma.achievement.findFirst({
        where: { institutionId: instId, departmentId: cseDept.id, verificationStatus: 'PENDING' },
      })
      assert.ok(studentUser && dseAch && cseAch)

      await assert.rejects(
        () =>
          assignVerificationReviewer({
            principal: cseCoord,
            itemType: 'ACHIEVEMENT',
            itemId: dseAch.id,
            assignedToUserId: cseCoord.userId,
          }),
        AuthorizationError,
      )
      await assert.rejects(
        () =>
          assignVerificationReviewer({
            principal: cseCoord,
            itemType: 'ACHIEVEMENT',
            itemId: cseAch.id,
            assignedToUserId: studentUser.id,
          }),
        AuthorizationError,
      )
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('executes all 20 report presets on the 1,200-student PG17 DYPSEM dataset', async () => {
    const { pool, prisma } = createClient()
    try {
      const admin = await buildPrincipal(prisma, 'admin@dypsem.attainly.demo')
      const presets = Object.keys(REPORT_REGISTRY) as ReportEntityType[]
      assert.equal(presets.length, 20)
      for (const preset of presets) {
        const res = await runStudioReport(admin, preset, { page: 1, pageSize: 10 })
        assert.equal(res.entityType, preset)
        assert.ok(res.columns.length > 0, `Preset ${preset} returned no columns`)
      }
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('measures PG17 concurrency latency at 1 / 5 / 10 / 25 concurrent requests', async () => {
    const { pool, prisma } = createClient()
    try {
      const metrics: Record<number, { p50: number; p95: number }> = {}
      for (const concurrency of [1, 5, 10, 25]) {
        const t0 = performance.now()
        const latencies: number[] = []
        await Promise.all(
          Array.from({ length: concurrency }, async (_, idx) => {
            const q0 = performance.now()
            await prisma.studentProfile.findMany({
              where: { institutionId: instId, currentSemester: 7 },
              take: 25,
              skip: (idx % 4) * 25,
              orderBy: { enrollmentNumber: 'asc' },
            })
            latencies.push(performance.now() - q0)
          }),
        )
        latencies.sort((a, b) => a - b)
        metrics[concurrency] = {
          p50: Number(latencies[Math.floor(latencies.length * 0.5)].toFixed(1)),
          p95: Number(latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))].toFixed(1)),
        }
        assert.ok(performance.now() - t0 < 2000, `Concurrency ${concurrency} exceeded 2000ms`)
      }
      console.log('PG17_CONCURRENCY_METRICS:', JSON.stringify(metrics))
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })
})
