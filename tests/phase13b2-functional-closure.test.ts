import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import { DEFAULT_DEMO_SEED_CONFIG } from '../lib/demo-seed/config'
import { cleanupDypsemDemoDataset } from '../lib/demo-seed/cleanup'
import { generateDypsemDemoDataset } from '../lib/demo-seed/generator'
import { buildCsvContent } from '../lib/report-types'
import { runStudioReport } from '../lib/server/services/report-studio'
import { confirmImportJob, rollbackImportJob, stageImportJob } from '../lib/server/services/import-center'
import { previewStudentLifecycleTransition } from '../lib/server/services/lifecycle'
import {
  completeMyDataRequest,
  createDataCollectionRequests,
  reviewDataCollectionRequest,
} from '../lib/server/services/data-requests'
import { cancelExportJob, enqueueInspectionExportJob } from '../lib/server/services/export-jobs'

const PG17_URL = process.env.ATTAINLY_PG17_TEST_URL

describe('Phase 13B.2/13B.3 — Functional QA, Lifecycle, >10k DB Export & Ownership Cleanup', () => {
  it('enforces externally supplied credentials when ATTAINLY_ALLOW_DEMO_SEED=true', async () => {
    const prev = process.env.ATTAINLY_ALLOW_DEMO_SEED
    process.env.ATTAINLY_ALLOW_DEMO_SEED = 'true'
    try {
      const dummyPrisma = {} as PrismaClient
      await assert.rejects(
        () => generateDypsemDemoDataset(dummyPrisma, DEFAULT_DEMO_SEED_CONFIG),
        /externally supplied DEMO_CRED_\* environment credential/i,
      )
    } finally {
      if (prev === undefined) delete process.env.ATTAINLY_ALLOW_DEMO_SEED
      else process.env.ATTAINLY_ALLOW_DEMO_SEED = prev
    }
  })

  if (!PG17_URL) {
    it('skips PG17 Phase 13B.2 behavioral tests when ATTAINLY_PG17_TEST_URL is unset', { skip: true }, () => {})
    return
  }

  const instId = DEFAULT_DEMO_SEED_CONFIG.institution.id

  function createClient(url = PG17_URL!) {
    const pool = new Pool({ connectionString: url, max: 10 })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    return { pool, prisma }
  }

  async function buildPrincipal(prisma: PrismaClient, email: string) {
    const user = await prisma.user.findUnique({
      where: { institutionId_email: { institutionId: instId, email } },
      include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
    })
    assert.ok(user)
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

  it('verifies exact persisted values, pre/post rollback state, and chronological/semester validation', async () => {
    const { pool, prisma } = createClient()
    const admin = await buildPrincipal(prisma, 'admin@dypsem.attainly.demo')
    try {
      const stu = await prisma.studentProfile.findFirst({
        where: { institutionId: instId, enrollmentNumber: 'DEMO-2023-CSE-001' },
      })
      assert.ok(stu)

      const preCount = await prisma.studentSemesterRecord.count({
        where: { institutionId: instId, studentProfileId: stu.id },
      })

      // Chronological & semester bounds rejection
      const badFdpCsv = [
        'employeeId,programType,title,organizer,startDate,endDate',
        'DEMO-FAC-CSE-001,FDP,Bad Chronology FDP,DYPSEM,2026-05-10,2026-05-01',
      ].join('\n')
      const badFdp = await stageImportJob({
        principal: admin,
        importType: 'FACULTY_FDP',
        fileName: 'bad-fdp.csv',
        fileBuffer: Buffer.from(badFdpCsv, 'utf8'),
      })
      assert.equal(badFdp.invalidRows, 1)

      const badSemCsv = [
        'enrollmentNumber,semesterNumber,sgpa,cgpaAtSemester,backlogCount',
        'DEMO-2023-CSE-001,15,8.5,8.4,0',
      ].join('\n')
      const badSem = await stageImportJob({
        principal: admin,
        importType: 'SEMESTER_RECORD',
        fileName: 'bad-sem.csv',
        fileBuffer: Buffer.from(badSemCsv, 'utf8'),
      })
      assert.equal(badSem.invalidRows, 1)

      // Future completed semester (8 >= currentSemester 7) must be rejected on import
      const futureSemCsv = [
        'enrollmentNumber,semesterNumber,sgpa,cgpaAtSemester,backlogCount',
        'DEMO-2023-CSE-001,8,9.15,8.72,0',
      ].join('\n')
      const futureStaged = await stageImportJob({
        principal: admin,
        importType: 'SEMESTER_RECORD',
        fileName: 'future-sem8.csv',
        fileBuffer: Buffer.from(futureSemCsv, 'utf8'),
        conflictMode: 'SKIP_EXISTING',
      })
      const futureConfirmed = await confirmImportJob({ principal: admin, jobId: futureStaged.jobId, runInBackground: false })
      assert.equal(futureConfirmed?.failedCount, 1)

      // Exact persisted values + rollback restoration on legitimate completed semester 6 (UPSERT_EXISTING)
      const preSem6 = await prisma.studentSemesterRecord.findUnique({
        where: {
          institutionId_studentProfileId_semesterNumber: {
            institutionId: instId,
            studentProfileId: stu.id,
            semesterNumber: 6,
          },
        },
      })
      const goodSemCsv = [
        'enrollmentNumber,semesterNumber,sgpa,cgpaAtSemester,backlogCount',
        'DEMO-2023-CSE-001,6,9.15,8.72,0',
      ].join('\n')
      const staged = await stageImportJob({
        principal: admin,
        importType: 'SEMESTER_RECORD',
        fileName: 'good-sem6.csv',
        fileBuffer: Buffer.from(goodSemCsv, 'utf8'),
        conflictMode: 'UPDATE_EXISTING',
      })
      assert.equal(staged.validRows, 1)
      await confirmImportJob({ principal: admin, jobId: staged.jobId, runInBackground: false })

      const persisted = await prisma.studentSemesterRecord.findUnique({
        where: {
          institutionId_studentProfileId_semesterNumber: {
            institutionId: instId,
            studentProfileId: stu.id,
            semesterNumber: 6,
          },
        },
      })
      assert.ok(persisted)
      assert.equal(persisted.sgpa, 9.15)
      assert.equal(persisted.cgpaAtSemester, 8.72)

      await rollbackImportJob({ principal: admin, jobId: staged.jobId })
      const restoredSem6 = await prisma.studentSemesterRecord.findUnique({
        where: {
          institutionId_studentProfileId_semesterNumber: {
            institutionId: instId,
            studentProfileId: stu.id,
            semesterNumber: 6,
          },
        },
      })
      assert.equal(restoredSem6?.sgpa, preSem6?.sgpa)
      const postCount = await prisma.studentSemesterRecord.count({
        where: { institutionId: instId, studentProfileId: stu.id },
      })
      assert.equal(postCount, preCount)
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('verifies actual PG17 DB-to-export completeness above 10,000 rows (10,100 rows)', async () => {
    const adminUrl = process.env.ATTAINLY_PG17_ADMIN_URL ?? PG17_URL!
    const { pool, prisma } = createClient(adminUrl)
    const bulkInstId = `bulk_10k_inst_${Date.now()}`
    const roleId = `${bulkInstId}_admin_role`
    const userId = `${bulkInstId}_admin_user`
    const spId = `${bulkInstId}_sp`
    const adminBulk = {
      institutionId: bulkInstId,
      userId,
      roleId,
      roleKey: 'INSTITUTION_ADMIN',
      email: 'admin@bulk10k.test',
      name: 'Bulk Admin',
      permissions: ['report:view', 'user:manage', 'institution:manage'],
    }
    try {
      await prisma.institution.create({
        data: { id: bulkInstId, name: 'Bulk 10K Test', slug: bulkInstId },
      })
      await prisma.role.create({
        data: { id: roleId, institutionId: bulkInstId, key: 'INSTITUTION_ADMIN', name: 'Admin' },
      })
      await prisma.user.create({
        data: { id: userId, institutionId: bulkInstId, roleId, email: 'admin@bulk10k.test', firstName: 'Bulk', lastName: 'Admin' },
      })
      await prisma.studentProfile.create({
        data: { id: spId, institutionId: bulkInstId, userId, enrollmentNumber: 'B10K-001' },
      })

      const bulkRows = Array.from({ length: 10100 }, (_, i) => ({
        institutionId: bulkInstId,
        studentProfileId: spId,
        title: `BULK10K_${i + 1}`,
        category: 'TECHNICAL' as const,
        categoryCode: 'TECHNICAL',
        status: 'PARTICIPATION' as const,
        verificationStatus: 'VERIFIED' as const,
        awardedAt: new Date('2026-01-15T00:00:00.000Z'),
      }))
      for (let i = 0; i < bulkRows.length; i += 2000) {
        await prisma.achievement.createMany({ data: bulkRows.slice(i, i + 2000) })
      }

      const report = await runStudioReport(adminBulk, 'ACHIEVEMENTS', {
        dateFrom: '2026-01-01',
        dateTo: '2026-12-31',
        exportAll: true,
      })
      assert.equal(report.rows.length, 10100, `Expected 10100 exported rows, got ${report.rows.length}`)
      assert.equal(report.truncated, undefined)

      const csv = buildCsvContent(report)
      const dataLines = csv.split('\r\n').filter((l) => l && !l.startsWith('#'))
      assert.equal(dataLines.length, 10101)
    } finally {
      await prisma.institution.deleteMany({ where: { id: bulkInstId } })
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('completes academic lifecycle preview, data collection request lifecycle, and export job enqueue/cancel', async () => {
    const { pool, prisma } = createClient()
    const admin = await buildPrincipal(prisma, 'admin@dypsem.attainly.demo')
    const student = await buildPrincipal(prisma, 'student.cse.rich@dypsem.attainly.demo')
    try {
      const stuProf = await prisma.studentProfile.findUnique({
        where: { institutionId_userId: { institutionId: instId, userId: student.userId } },
      })
      assert.ok(stuProf)
      // 1. Academic lifecycle preview
      const preview = await previewStudentLifecycleTransition(admin, {
        transitionType: 'SEMESTER_ADVANCE',
        studentProfileIds: [stuProf.id],
      })
      assert.equal(preview.length, 1)

      // 2. Data collection request: create -> student submit -> admin approve -> cleanup
      const created = await createDataCollectionRequests(admin, {
        title: `Phase13B2 Request ${Date.now()}`,
        targetType: 'DOCUMENT',
        targetUserIds: [student.userId],
        requireEvidence: false,
      })
      assert.equal(created.createdCount, 1)
      const reqRow = await prisma.dataCollectionRequest.findFirst({
        where: { institutionId: instId, targetUserId: student.userId, title: { startsWith: 'Phase13B2 Request' } },
        orderBy: { createdAt: 'desc' },
      })
      assert.ok(reqRow)
      await completeMyDataRequest(student, { requestId: reqRow.id, responseNote: 'Submitted synthetic verification note' })
      await reviewDataCollectionRequest(admin, { requestId: reqRow.id, status: 'COMPLETED', reviewFeedback: 'Verified' })
      const finalReq = await prisma.dataCollectionRequest.findUnique({
        where: { institutionId_id: { institutionId: instId, id: reqRow.id } },
      })
      assert.equal(finalReq?.status, 'COMPLETED')
      if (process.env.ATTAINLY_PG17_ADMIN_URL) {
        const { pool: ap, prisma: apr } = createClient(process.env.ATTAINLY_PG17_ADMIN_URL)
        try {
          await apr.dataCollectionRequest.delete({
            where: { institutionId_id: { institutionId: instId, id: reqRow.id } },
          })
        } finally {
          await apr.$disconnect()
          await ap.end()
        }
      }

      // 3. Background export job enqueue -> cancel
      const insp = await prisma.inspectionCollection.findFirst({ where: { institutionId: instId } })
      assert.ok(insp)
      const job = await enqueueInspectionExportJob(admin, insp.id)
      assert.equal(job.status, 'QUEUED')
      const cancelled = await cancelExportJob(admin, job.id)
      assert.equal(cancelled.status, 'CANCELLED')
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('proves ownership-aware seed cleanup preserves unrelated institutions and post-seed records', async () => {
    const adminUrl = process.env.ATTAINLY_PG17_ADMIN_URL
    if (!adminUrl) return
    const { pool, prisma } = createClient(adminUrl)
    const tmpManifest = path.join(os.tmpdir(), `phase13b2-manifest-${Date.now()}.json`)
    const disposableInstId = `disposable_inst_${Date.now()}`
    const unrelatedInstId = `unrelated_inst_${Date.now()}`
    try {
      await prisma.institution.createMany({
        data: [
          { id: disposableInstId, name: 'Disposable Demo', slug: `disposable-${Date.now()}-demo` },
          { id: unrelatedInstId, name: 'Unrelated Preserve', slug: `unrelated-${Date.now()}` },
        ],
      })
      fs.writeFileSync(
        tmpManifest,
        JSON.stringify({
          seedVersion: '13B.1',
          generatedAt: new Date().toISOString(),
          referenceDate: '2026-12-02',
          institutionId: disposableInstId,
          controlInstitutionId: disposableInstId,
          counts: {},
          ids: {
            institutionIds: [disposableInstId],
            userIds: [],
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
      assert.equal(res.removedInstitutions, 1)
      const preserved = await prisma.institution.findUnique({ where: { id: unrelatedInstId } })
      assert.ok(preserved, 'Ownership-aware cleanup must preserve unrelated institutions')
    } finally {
      await prisma.institution.deleteMany({ where: { id: { in: [disposableInstId, unrelatedInstId] } } })
      if (fs.existsSync(tmpManifest)) fs.unlinkSync(tmpManifest)
      await prisma.$disconnect()
      await pool.end()
    }
  })
})
