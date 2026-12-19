import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as zlib from 'node:zlib'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import { resolveDemoSeedCredentials, DEFAULT_DEMO_SEED_CONFIG, DEMO_CREDENTIAL_ENV_KEYS } from '../lib/demo-seed/config'
import { generateDypsemDemoDataset } from '../lib/demo-seed/generator'
import { cleanupDypsemDemoDataset } from '../lib/demo-seed/cleanup'
import { resolveSeedOrCleanupTarget, computeTargetFingerprint, verifyConnectedMaintenanceTarget } from '../lib/demo-seed/target-guard'
import {
  validateCompletedSemesterChronology,
  resolveProgrammeMaxSemesters,
  getMaxCompletedSemester,
} from '../lib/academic-chronology'
import { parseIstDatetimeInput, formatIstDatetimeInput } from '../lib/date-time'
import { generateReportPackage } from '../lib/server/services/report-packages'
import { buildReportPackageZipBuffer, PDF_ROW_CAP_PER_SECTION } from '../lib/server/services/report-package-renderers'
import { runStudioReport } from '../lib/server/services/report-studio'
import { resolveLocalBlobPath } from '../lib/server/repositories/blob-document-storage'
import {
  bulkImportEventParticipants,
  updateEventAttendance,
  confirmAndSyncEventParticipations,
  enterEventResults,
} from '../lib/server/services/event'
import { PrismaEventRepository } from '../lib/server/repositories/event-repository'
import { generateInspectionZipPackage } from '../lib/server/services/inspection'
import { stageImportJob, confirmImportJob, rollbackImportJob } from '../lib/server/services/import-center'
import { previewImportRollback, executeConflictAwareRollback } from '../lib/server/services/import-rollback'
import { uploadDocument } from '../lib/server/services/uploads'
import { enqueueInspectionExportJob, processExportJob } from '../lib/server/services/export-jobs'
import { PrismaInstitutionUserRepository } from '../lib/server/repositories/institution-user-repository'
import { createInstitutionUser, listInstitutionUsers, resetInstitutionUserPassword } from '../lib/server/services/institution-user'
import { PrismaCredentialAuthenticator } from '../lib/server/repositories/credential-authenticator'
import { resolveActivePrincipalFromRecord } from '../lib/server/current-principal'
import { resolvePostLoginDestination } from '../lib/auth-redirect'
import { addOwnTeachingLoad, updateOwnTeachingLoad, addOwnCanonicalPublication } from '../lib/server/services/faculty-portfolio'
import { PrismaDepartmentRepository } from '../lib/server/repositories/department-repository'
import { createInstitutionDepartment, createInstitutionCourse } from '../lib/server/services/department'

const PG17_URL = process.env.ATTAINLY_PG17_TEST_URL

describe('Phase 13B.5 Independent Reverification — P0/P1/P2 Behavioral Regressions', () => {
  it('P0.2: blocks live seed flag without ATTAINLY_ALLOW_DEMO_SEED and rejects fallback/duplicate DEMO_CRED_*', async () => {
    const prevDemo = process.env.ATTAINLY_ALLOW_DEMO_SEED
    const prevLive = process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED
    delete process.env.ATTAINLY_ALLOW_DEMO_SEED
    process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED = 'true'
    let reachedWrite = false
    const dummyPrisma = {
      institution: {
        upsert: async () => {
          reachedWrite = true
          throw new Error('SHOULD_NOT_WRITE')
        },
      },
    } as unknown as PrismaClient

    try {
      await assert.rejects(
        () => generateDypsemDemoDataset(dummyPrisma, DEFAULT_DEMO_SEED_CONFIG),
        /blocked in live\/production mode/i,
      )
      assert.equal(reachedWrite, false)

      // Missing named env var when requireExternal=true
      assert.throws(
        () =>
          resolveDemoSeedCredentials({
            allowlistedEmails: ['admin@dypsem.attainly.demo'],
            requireExternal: true,
          }),
        /DEMO_CRED_ADMIN/,
      )

      // Duplicate credential rejection
      assert.throws(
        () =>
          resolveDemoSeedCredentials({
            allowlistedEmails: ['a@test.demo', 'b@test.demo'],
            overrides: { 'a@test.demo': 'UniqueStrongPass#1', 'b@test.demo': 'UniqueStrongPass#1' },
            requireExternal: false,
          }),
        /unique per allowlisted account/i,
      )
    } finally {
      if (prevDemo === undefined) delete process.env.ATTAINLY_ALLOW_DEMO_SEED
      else process.env.ATTAINLY_ALLOW_DEMO_SEED = prevDemo
      if (prevLive === undefined) delete process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED
      else process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED = prevLive
    }
  })

  it('P1.11: enforces programme-specific semester limits for active, graduated, and alumni profiles', () => {
    assert.equal(resolveProgrammeMaxSemesters({ courseCode: 'BTECH-CSE' }), 8)
    assert.equal(resolveProgrammeMaxSemesters({ courseCode: 'MTECH-AI' }), 4)
    assert.equal(resolveProgrammeMaxSemesters({ courseCode: 'DIPLOMA-EE' }), 6)

    assert.ok(validateCompletedSemesterChronology(9, { courseCode: 'BTECH-CSE', academicStatus: 'GRADUATED' }))
    assert.equal(validateCompletedSemesterChronology(8, { courseCode: 'BTECH-CSE', academicStatus: 'GRADUATED' }), null)
    assert.ok(validateCompletedSemesterChronology(5, { courseCode: 'MTECH-AI', academicStatus: 'ALUMNI' }))
    assert.equal(validateCompletedSemesterChronology(4, { courseCode: 'MTECH-AI', academicStatus: 'ALUMNI' }), null)
    assert.ok(validateCompletedSemesterChronology(5, { courseCode: 'BTECH-CSE', currentSemester: 5, academicStatus: 'ACTIVE' }))
    assert.equal(validateCompletedSemesterChronology(3, { courseCode: 'BTECH-CSE', currentSemester: 5, academicStatus: 'ACTIVE' }), null)
  })

  it('P2.13: auth and events server actions use sanitizeActionError instead of raw error.message', () => {
    for (const rel of ['app/actions/auth.ts', 'app/actions/events.ts']) {
      const src = fs.readFileSync(path.join(process.cwd(), rel), 'utf8')
      assert.equal(/error instanceof Error \? error\.message/.test(src), false, `Raw error.message found in ${rel}`)
      assert.ok(src.includes('sanitizeActionError('), `${rel} must call sanitizeActionError`)
    }
  })

  if (!PG17_URL) {
    it('skips PG17 Phase 13B.5 reverification tests when ATTAINLY_PG17_TEST_URL is unset', { skip: true }, () => {})
    return
  }

  it('P0.1, P1.4, P1.5, P1.6: enforces CLEAN-only evidence ZIP, IST event boundaries, and student package period/department scope on PG17', async () => {
    const adminUrl = process.env.ATTAINLY_PG17_ADMIN_URL ?? PG17_URL!
    const pool = new Pool({ connectionString: adminUrl, max: 3 })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    const instId = `p13b5_pkg_${Date.now()}`
    const roleId = `${instId}_r`
    const deptCseId = `${instId}_cse`
    const deptOtherId = `${instId}_ee`
    const userId = `${instId}_stu`
    const spId = `${instId}_sp`

    const paths = {
      clean: `institutions/${instId}/users/${userId}/clean.pdf`,
      notScanned: `institutions/${instId}/users/${userId}/not-scanned.pdf`,
      quarantined: `institutions/${instId}/users/${userId}/quarantined.pdf`,
      scanFailed: `institutions/${instId}/users/${userId}/scan-failed.pdf`,
      missingMeta: `institutions/${instId}/users/${userId}/missing-meta.pdf`,
    }

    try {
      await prisma.institution.create({ data: { id: instId, name: 'Reverify Pkg', slug: instId } })
      await prisma.role.create({ data: { id: roleId, institutionId: instId, key: 'INSTITUTION_ADMIN', name: 'Admin' } })
      await prisma.department.createMany({
        data: [
          { id: deptCseId, institutionId: instId, code: 'CSE', name: 'CSE' },
          { id: deptOtherId, institutionId: instId, code: 'EE', name: 'EE' },
        ],
      })
      await prisma.user.create({ data: { id: userId, institutionId: instId, roleId, email: 's@p13b5.test', firstName: 'Stu', lastName: 'One' } })
      await prisma.studentProfile.create({ data: { id: spId, institutionId: instId, userId, departmentId: deptCseId, enrollmentNumber: 'P13B5-1' } })

      // Write real PDF bytes locally for all 5 paths so only metadata/scanStatus gates ZIP inclusion
      for (const p of Object.values(paths)) {
        const lp = resolveLocalBlobPath(p)
        fs.mkdirSync(path.dirname(lp), { recursive: true })
        fs.writeFileSync(lp, Buffer.from('%PDF-1.4\n%%EOF\n', 'utf8'))
      }

      await prisma.document.createMany({
        data: [
          { institutionId: instId, ownerUserId: userId, pathname: paths.clean, originalFilename: 'clean.pdf', mimeType: 'application/pdf', sizeBytes: 16, sha256: 'a'.repeat(64), scanStatus: 'CLEAN' },
          { institutionId: instId, ownerUserId: userId, pathname: paths.notScanned, originalFilename: 'ns.pdf', mimeType: 'application/pdf', sizeBytes: 16, sha256: 'b'.repeat(64), scanStatus: 'NOT_SCANNED' },
          { institutionId: instId, ownerUserId: userId, pathname: paths.quarantined, originalFilename: 'q.pdf', mimeType: 'application/pdf', sizeBytes: 16, sha256: 'c'.repeat(64), scanStatus: 'QUARANTINED' },
          { institutionId: instId, ownerUserId: userId, pathname: paths.scanFailed, originalFilename: 'sf.pdf', mimeType: 'application/pdf', sizeBytes: 16, sha256: 'd'.repeat(64), scanStatus: 'SCAN_FAILED' },
        ],
      })

      await prisma.achievement.createMany({
        data: [
          {
            institutionId: instId,
            studentProfileId: spId,
            departmentId: deptCseId,
            title: 'In-Range Achievement',
            category: 'TECHNICAL',
            categoryCode: 'TECHNICAL',
            status: 'WINNER',
            verificationStatus: 'VERIFIED',
            awardedAt: new Date('2026-12-10T00:00:00.000Z'),
            documentUrls: [paths.clean, paths.notScanned, paths.quarantined, paths.scanFailed, paths.missingMeta],
          },
          {
            institutionId: instId,
            studentProfileId: spId,
            departmentId: deptCseId,
            title: 'Out-Of-Range Achievement',
            category: 'TECHNICAL',
            categoryCode: 'TECHNICAL',
            status: 'WINNER',
            verificationStatus: 'VERIFIED',
            awardedAt: new Date('2023-08-01T00:00:00.000Z'),
            documentUrls: [],
          },
        ],
      })

      // P1.4: IST Event boundaries (2026-12-02T20:00Z = Dec 3 01:30 IST; 2026-12-03T20:00Z = Dec 4 01:30 IST)
      await prisma.event.createMany({
        data: [
          { institutionId: instId, departmentId: deptCseId, title: 'Early IST', type: 'TECHNICAL', status: 'COMPLETED', startsAt: new Date('2026-12-02T20:00:00.000Z'), endsAt: new Date('2026-12-02T22:00:00.000Z') },
          { institutionId: instId, departmentId: deptCseId, title: 'Next IST day', type: 'TECHNICAL', status: 'COMPLETED', startsAt: new Date('2026-12-03T20:00:00.000Z'), endsAt: new Date('2026-12-03T22:00:00.000Z') },
        ],
      })

      const admin = { institutionId: instId, userId, roleId, roleKey: 'INSTITUTION_ADMIN', email: 's@p13b5.test', name: 'A', permissions: ['report:view', 'institution:manage'] }

      // P1.4 check
      const evReport = await runStudioReport(admin, 'EVENTS', { dateFrom: '2026-12-03', dateTo: '2026-12-03' })
      assert.deepEqual(evReport.rows.map((r) => r.title), ['Early IST'])
      assert.equal(evReport.rows[0]?.startDate, '2026-12-03')

      // P1.5 department mismatch rejected
      await assert.rejects(
        () => generateReportPackage(admin, { packageKey: 'STUDENT_ACADEMIC_PORTFOLIO', sectionIds: ['achievements'], targetUserId: userId, departmentId: deptOtherId, persistSnapshot: false }),
        /does not belong to the requested department/i,
      )

      // P0.1 + P1.5 + P1.6 check
      assert.equal(PDF_ROW_CAP_PER_SECTION, 50)
      const pkg = await generateReportPackage(admin, {
        packageKey: 'STUDENT_ACADEMIC_PORTFOLIO',
        sectionIds: ['achievements'],
        targetUserId: userId,
        dateFrom: '2026-12-01',
        dateTo: '2026-12-31',
        persistSnapshot: false,
      })
      assert.deepEqual(pkg.sections[0].rows.map((r) => r.title), ['In-Range Achievement'])
      assert.deepEqual(pkg.evidenceVersions.map((v) => v.pathname), [paths.clean])

      const zipBuf = await buildReportPackageZipBuffer(instId, pkg)
      const zipStr = zipBuf.toString('latin1')
      assert.ok(zipStr.includes('evidence/clean.pdf'), 'CLEAN evidence must be in ZIP')
      assert.equal(zipStr.includes('evidence/not-scanned.pdf'), false, 'NOT_SCANNED must be excluded')
      assert.equal(zipStr.includes('evidence/quarantined.pdf'), false, 'QUARANTINED must be excluded')
      assert.equal(zipStr.includes('evidence/scan-failed.pdf'), false, 'SCAN_FAILED must be excluded')
      assert.equal(zipStr.includes('evidence/missing-meta.pdf'), false, 'Missing metadata must be excluded')
    } finally {
      for (const p of Object.values(paths)) {
        try { fs.unlinkSync(resolveLocalBlobPath(p)) } catch { /* ignore */ }
      }
      await prisma.institution.deleteMany({ where: { id: instId } })
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('P0.3 & P1.8: cleanup preserves post-seed StudentCertification and event bulk/attendance reject non-COMPLETED without partial writes', async () => {
    const adminUrl = process.env.ATTAINLY_PG17_ADMIN_URL ?? PG17_URL!
    const pool = new Pool({ connectionString: adminUrl, max: 3 })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    const instId = `p13b5_clean_evt_${Date.now()}`
    const roleId = `${instId}_r`
    const deptId = `${instId}_d`
    const userId = `${instId}_u`
    const spId = `${instId}_sp`
    const evtId = `${instId}_evt`
    const tmpManifest = path.join(os.tmpdir(), `p13b5-clean-${Date.now()}.json`)
    try {
      await prisma.institution.create({ data: { id: instId, name: 'Clean Evt', slug: `${instId}-demo` } })
      await prisma.role.create({ data: { id: roleId, institutionId: instId, key: 'INSTITUTION_ADMIN', name: 'Admin' } })
      await prisma.department.create({ data: { id: deptId, institutionId: instId, code: 'CSE', name: 'CSE' } })
      await prisma.user.create({ data: { id: userId, institutionId: instId, roleId, email: 'ce@p13b5.test', firstName: 'C', lastName: 'E' } })
      await prisma.studentProfile.create({ data: { id: spId, institutionId: instId, userId, departmentId: deptId, enrollmentNumber: 'CE-1' } })
      await prisma.event.create({
        data: { id: evtId, institutionId: instId, departmentId: deptId, title: 'Live Workshop', type: 'WORKSHOP', status: 'PUBLISHED', capacity: 1, startsAt: new Date('2026-12-03T10:00:00Z'), endsAt: new Date('2026-12-03T12:00:00Z') },
      })

      // P1.8: bulkImportEventParticipants with CONFIRMED on PUBLISHED event must reject atomically (0 rows written)
      const admin = { institutionId: instId, userId, roleId, roleKey: 'INSTITUTION_ADMIN', email: 'ce@p13b5.test', name: 'C', permissions: ['event:enter_results', 'institution:manage'] }
      await assert.rejects(
        () => bulkImportEventParticipants(admin, { eventId: evtId, userIds: [userId], registrationStatus: 'CONFIRMED' }),
        /COMPLETED/i,
      )
      assert.equal(await prisma.eventParticipation.count({ where: { institutionId: instId, eventId: evtId } }), 0)

      // P0.3: post-seed StudentCertification attached to manifest user must preserve user & certification
      const seedTime = new Date(Date.now() - 60_000)
      await prisma.studentCertification.create({
        data: { institutionId: instId, studentProfileId: spId, name: 'Post-Seed Cert', createdAt: new Date() },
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
          ids: { institutionIds: [instId], userIds: [userId], eventIds: [evtId], documentIds: [], inspectionIds: [], dataRequestIds: [], exportJobIds: [], importJobIds: [] },
          credentials: [],
        }),
      )
      const dry = await cleanupDypsemDemoDataset(prisma, { manifestPath: tmpManifest, dryRun: true })
      assert.equal(dry.dryRun, true)
      assert.equal(dry.preservedManifestUsers, 1)
      const real = await cleanupDypsemDemoDataset(prisma, { manifestPath: tmpManifest })
      assert.equal(real.removedUsers, 0)
      assert.equal(real.preservedManifestUsers, 1)
      assert.equal(await prisma.studentCertification.count({ where: { institutionId: instId, studentProfileId: spId } }), 1)
    } finally {
      await prisma.institution.deleteMany({ where: { id: instId } })
      if (fs.existsSync(tmpManifest)) fs.unlinkSync(tmpManifest)
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('Cross-module: inspection ZIP enforces CLEAN binaries & import rollback preserves post-import modifications', async () => {
    const adminUrl = process.env.ATTAINLY_PG17_ADMIN_URL ?? PG17_URL!
    const pool = new Pool({ connectionString: adminUrl, max: 3 })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    const instId = `p13b5_xmod_${Date.now()}`
    const roleId = `${instId}_r`
    const stuRoleId = `${instId}_sr`
    const deptId = `${instId}_d`
    const userId = `${instId}_u`
    const stuUserId = `${instId}_su`
    const spId = `${instId}_sp`
    const cleanPath = `institutions/${instId}/users/${stuUserId}/insp-clean.pdf`
    const nsPath = `institutions/${instId}/users/${stuUserId}/insp-ns.pdf`
    try {
      await prisma.institution.create({ data: { id: instId, name: 'CrossMod', slug: instId } })
      await prisma.role.createMany({
        data: [
          { id: roleId, institutionId: instId, key: 'INSTITUTION_ADMIN', name: 'Admin' },
          { id: stuRoleId, institutionId: instId, key: 'STUDENT', name: 'Student' },
        ],
      })
      await prisma.department.create({ data: { id: deptId, institutionId: instId, code: 'CSE', name: 'CSE' } })
      await prisma.user.createMany({
        data: [
          { id: userId, institutionId: instId, roleId, email: 'adm@xmod.test', firstName: 'A', lastName: 'M' },
          { id: stuUserId, institutionId: instId, roleId: stuRoleId, email: 'stu@xmod.test', firstName: 'S', lastName: 'T' },
        ],
      })
      await prisma.studentProfile.create({
        data: { id: spId, institutionId: instId, userId: stuUserId, departmentId: deptId, enrollmentNumber: 'XMOD-1', currentSemester: 5 },
      })

      for (const p of [cleanPath, nsPath]) {
        const lp = resolveLocalBlobPath(p)
        fs.mkdirSync(path.dirname(lp), { recursive: true })
        fs.writeFileSync(lp, Buffer.from('%PDF-1.4\n%%EOF\n', 'utf8'))
      }
      const cleanDoc = await prisma.document.create({
        data: { institutionId: instId, ownerUserId: stuUserId, pathname: cleanPath, originalFilename: 'insp-clean.pdf', mimeType: 'application/pdf', sizeBytes: 16, sha256: 'e'.repeat(64), scanStatus: 'CLEAN' },
      })
      const nsDoc = await prisma.document.create({
        data: { institutionId: instId, ownerUserId: stuUserId, pathname: nsPath, originalFilename: 'insp-ns.pdf', mimeType: 'application/pdf', sizeBytes: 16, sha256: 'f'.repeat(64), scanStatus: 'NOT_SCANNED' },
      })
      const coll = await prisma.inspectionCollection.create({
        data: {
          institutionId: instId,
          title: 'NAAC Test',
          framework: 'NAAC',
          createdByUserId: userId,
          documentIds: [cleanDoc.id, nsDoc.id],
        },
      })
      const admin = {
        institutionId: instId,
        userId,
        roleId,
        roleKey: 'INSTITUTION_ADMIN',
        email: 'adm@xmod.test',
        name: 'A M',
        permissions: ['report:view', 'institution:manage', 'import:manage', 'user:manage'],
      }
      const inspZip = await generateInspectionZipPackage(admin, coll.id)
      const inspStr = inspZip.buffer.toString('latin1')
      assert.ok(inspStr.includes('insp-clean.pdf'), 'CLEAN doc must be included in inspection ZIP')
      assert.equal(inspStr.includes('insp-ns.pdf'), false, 'NOT_SCANNED doc must be excluded from inspection ZIP')

      // Post-import modification must NOT be overwritten by rollbackImportJob (using StudentProfile.updatedAt)
      const csv = 'enrollmentNumber,email,firstName,lastName,departmentCode,currentSemester\nXMOD-2,xmod2@xmod.test,Post,Mod,CSE,3\n'
      const staged = await stageImportJob({
        principal: admin,
        importType: 'STUDENT_IDENTITY',
        fileName: 'xmod-stu.csv',
        fileBuffer: Buffer.from(csv, 'utf8'),
      })
      await confirmImportJob({ principal: admin, jobId: staged.jobId, runInBackground: false })
      const importedProfile = await prisma.studentProfile.findFirst({
        where: { institutionId: instId, enrollmentNumber: 'XMOD-2' },
      })
      assert.ok(importedProfile)
      await prisma.$executeRawUnsafe(
        `UPDATE "StudentProfile" SET "currentSemester" = 4, "updatedAt" = NOW() + interval '10 seconds' WHERE institution_id = $1 AND id = $2`,
        instId,
        importedProfile.id,
      )
      const rb = await rollbackImportJob({ principal: admin, jobId: staged.jobId })
      assert.ok(rb.skippedOrConflictedCount >= 1)
      const afterRb = await prisma.studentProfile.findUnique({
        where: { institutionId_id: { institutionId: instId, id: importedProfile.id } },
      })
      assert.equal(afterRb?.currentSemester, 4, 'Post-import modification must be preserved by conflict-aware rollback')
    } finally {
      for (const p of [cleanPath, nsPath]) {
        try { fs.unlinkSync(resolveLocalBlobPath(p)) } catch { /* ignore */ }
      }
      await prisma.institution.deleteMany({ where: { id: instId } })
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('R01-R03, R08, R09, R11: dry-run no-write, fail-closed cleanup, target guard, IST datetime roundtrip, login gating & graduate limits', async () => {
    // R01 dry-run writes nothing
    let anyWrite = false
    const noWritePrisma = new Proxy({}, {
      get() {
        return new Proxy({}, {
          get() {
            return async () => {
              anyWrite = true
              throw new Error('NO_WRITE_ALLOWED')
            }
          },
        })
      },
    }) as unknown as PrismaClient
    const dryRes = await generateDypsemDemoDataset(noWritePrisma, DEFAULT_DEMO_SEED_CONFIG, { dryRun: true })
    assert.equal(dryRes.dryRun, true)
    assert.equal(anyWrite, false)

    // R02 fail-closed cleanup on query error
    const tmpManifest = path.join(os.tmpdir(), `r02-fail-${Date.now()}.json`)
    fs.writeFileSync(
      tmpManifest,
      JSON.stringify({
        seedVersion: '13B.1',
        generatedAt: new Date(Date.now() - 10_000).toISOString(),
        baselineTimestamp: new Date(Date.now() - 10_000).toISOString(),
        referenceDate: '2026-12-02',
        institutionId: 'demo',
        controlInstitutionId: 'ctrl',
        counts: {},
        ids: { institutionIds: ['demo'], userIds: ['u1'], eventIds: [], documentIds: [], inspectionIds: [], dataRequestIds: [], exportJobIds: [], importJobIds: [] },
        credentials: [],
      }),
    )
    let deleteCalled = false
    const failingCleanupPrisma = new Proxy({}, {
      get(_, model) {
        if (model === '$transaction') return (fn: (tx: unknown) => Promise<unknown>) => fn(failingCleanupPrisma)
        if (model === 'facultyEducation') {
          return { findMany: async () => { throw new Error('DB_QUERY_FAILED') } }
        }
        return {
          findMany: async () => [],
          deleteMany: async () => { deleteCalled = true; return { count: 0 } },
          findUnique: async () => null,
          count: async () => 0,
        }
      },
    }) as unknown as PrismaClient
    try {
      await assert.rejects(() => cleanupDypsemDemoDataset(failingCleanupPrisma, { manifestPath: tmpManifest }), /DB_QUERY_FAILED/)
      assert.equal(deleteCalled, false, 'Cleanup must fail closed and never delete when any safety query fails')
    } finally {
      if (fs.existsSync(tmpManifest)) fs.unlinkSync(tmpManifest)
    }

    // R03 target guard: rejects non-local test URL and pooler-suffixed attainly_runtime
    const prevTestUrl = process.env.ATTAINLY_PG17_TEST_URL
    const prevDirect = process.env.DIRECT_URL
    const prevLive = process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED
    const prevDemo = process.env.ATTAINLY_ALLOW_DEMO_SEED
    const prevHost = process.env.ATTAINLY_CONFIRM_DB_HOST
    const prevDb = process.env.ATTAINLY_CONFIRM_DB_NAME
    try {
      process.env.ATTAINLY_PG17_TEST_URL = 'postgresql://postgres:pw@remote.example.com:5432/prod'
      assert.throws(() => resolveSeedOrCleanupTarget([], 'seed'), /localhost\/127\.0\.0\.1/)

      process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED = 'true'
      process.env.ATTAINLY_ALLOW_DEMO_SEED = 'true'
      process.env.DIRECT_URL = 'postgresql://attainly_runtime.proj:pw@db.example.com:5432/postgres'
      process.env.ATTAINLY_CONFIRM_DB_HOST = 'db.example.com'
      process.env.ATTAINLY_CONFIRM_DB_NAME = 'postgres'
      assert.throws(
        () => resolveSeedOrCleanupTarget(['--target-live', `--confirm-institution=${DEFAULT_DEMO_SEED_CONFIG.institution.slug}`], 'seed'),
        /runtime-only/i,
      )
    } finally {
      if (prevTestUrl === undefined) delete process.env.ATTAINLY_PG17_TEST_URL; else process.env.ATTAINLY_PG17_TEST_URL = prevTestUrl
      if (prevDirect === undefined) delete process.env.DIRECT_URL; else process.env.DIRECT_URL = prevDirect
      if (prevLive === undefined) delete process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED; else process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED = prevLive
      if (prevDemo === undefined) delete process.env.ATTAINLY_ALLOW_DEMO_SEED; else process.env.ATTAINLY_ALLOW_DEMO_SEED = prevDemo
      if (prevHost === undefined) delete process.env.ATTAINLY_CONFIRM_DB_HOST; else process.env.ATTAINLY_CONFIRM_DB_HOST = prevHost
      if (prevDb === undefined) delete process.env.ATTAINLY_CONFIRM_DB_NAME; else process.env.ATTAINLY_CONFIRM_DB_NAME = prevDb
    }

    // R08 IST datetime-local roundtrip
    const parsedIst = parseIstDatetimeInput('2026-12-03T09:00')
    assert.equal(parsedIst?.toISOString(), '2026-12-03T03:30:00.000Z')
    assert.equal(formatIstDatetimeInput(parsedIst), '2026-12-03T09:00')

    // R09 1-click demo buttons gated in LoginForm
    const loginSrc = fs.readFileSync(path.join(process.cwd(), 'components', 'login-form.tsx'), 'utf8')
    assert.ok(loginSrc.includes("NEXT_PUBLIC_ENABLE_LOCAL_DEMO_BUTTONS === 'true'"))

    // R11 graduated student UI max matches validator
    assert.equal(getMaxCompletedSemester({ courseCode: 'BTECH-CSE', currentSemester: 6, academicStatus: 'GRADUATED' }), 8)
    assert.equal(validateCompletedSemesterChronology(8, { courseCode: 'BTECH-CSE', currentSemester: 6, academicStatus: 'GRADUATED' }), null)
  })

  it('R04, R05, R06, R08, R12: 1s rollback conflict, event reject/absent revocation, portfolio attendance, noncontiguous AY & inspection omissions', async () => {
    const adminUrl = process.env.ATTAINLY_PG17_ADMIN_URL ?? PG17_URL!
    const pool = new Pool({ connectionString: adminUrl, max: 3 })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    const instId = `p13b5_r04_r12_${Date.now()}`
    const roleId = `${instId}_r`
    const stuRoleId = `${instId}_sr`
    const deptCse = `${instId}_cse`
    const deptEe = `${instId}_ee`
    const adminId = `${instId}_adm`
    const stuId = `${instId}_stu`
    const spId = `${instId}_sp`
    const evtId = `${instId}_evt`
    try {
      await prisma.institution.create({ data: { id: instId, name: 'R04-R12', slug: instId } })
      await prisma.role.createMany({
        data: [
          { id: roleId, institutionId: instId, key: 'INSTITUTION_ADMIN', name: 'Admin' },
          { id: stuRoleId, institutionId: instId, key: 'STUDENT', name: 'Student' },
        ],
      })
      await prisma.department.createMany({
        data: [
          { id: deptCse, institutionId: instId, code: 'CSE', name: 'CSE' },
          { id: deptEe, institutionId: instId, code: 'EE', name: 'EE' },
        ],
      })
      await prisma.user.createMany({
        data: [
          { id: adminId, institutionId: instId, roleId, email: 'adm@r04.test', firstName: 'A', lastName: 'B' },
          { id: stuId, institutionId: instId, roleId: stuRoleId, email: 'stu@r04.test', firstName: 'S', lastName: 'T' },
        ],
      })
      await prisma.studentProfile.create({
        data: { id: spId, institutionId: instId, userId: stuId, departmentId: deptCse, enrollmentNumber: 'R04-1', currentSemester: 5 },
      })

      const admin = {
        institutionId: instId,
        userId: adminId,
        roleId,
        roleKey: 'INSTITUTION_ADMIN',
        email: 'adm@r04.test',
        name: 'A B',
        permissions: ['report:view', 'institution:manage', 'import:manage', 'user:manage', 'event:enter_results'],
      }

      // R04: 1-second post-import edit -> CONFLICT (no +2000ms tolerance)
      const staged = await stageImportJob({
        principal: admin,
        importType: 'STUDENT_IDENTITY',
        fileName: 'r04-1s.csv',
        fileBuffer: Buffer.from('enrollmentNumber,email,firstName,lastName,departmentCode,currentSemester\nR04-2,r04_2@r04.test,One,Sec,CSE,3\n', 'utf8'),
      })
      await confirmImportJob({ principal: admin, jobId: staged.jobId, runInBackground: false })
      const impSp = await prisma.studentProfile.findFirst({ where: { institutionId: instId, enrollmentNumber: 'R04-2' } })
      assert.ok(impSp)
      await prisma.$executeRawUnsafe(
        `UPDATE "StudentProfile" SET "updatedAt" = (SELECT "updatedAt" FROM "ImportJobRow" WHERE "importJobId" = $2 LIMIT 1) + interval '1 second' WHERE institution_id = $1 AND id = $3`,
        instId,
        staged.jobId,
        impSp.id,
      )
      const prev = await previewImportRollback({ principal: admin, jobId: staged.jobId })
      assert.equal(prev.conflictCount, 1, '1-second post-import edit must trigger CONFLICT')

      // R05 + R06: event COMPLETED sync -> REJECTED preserved on repeat sync -> ABSENT revokes -> portfolio attendance predicate
      await prisma.event.create({
        data: {
          id: evtId,
          institutionId: instId,
          departmentId: deptCse,
          title: 'R05 Event',
          type: 'TECHNICAL',
          status: 'COMPLETED',
          startsAt: new Date('2026-12-03T05:00:00Z'),
          endsAt: new Date('2026-12-03T08:00:00Z'),
        },
      })
      await prisma.eventParticipation.create({
        data: {
          institutionId: instId,
          eventId: evtId,
          userId: stuId,
          role: 'PARTICIPANT',
          registrationStatus: 'CONFIRMED',
          attendanceStatus: 'PRESENT',
        },
      })
      await confirmAndSyncEventParticipations(admin, evtId, [stuId])

      // R06: confirmed + present appears in student portfolio events
      const pkgPresent = await generateReportPackage(admin, {
        packageKey: 'STUDENT_ACADEMIC_PORTFOLIO',
        sectionIds: ['events'],
        targetUserId: stuId,
        persistSnapshot: false,
      })
      assert.equal(pkgPresent.sections[0].rows.length, 1)

      // R05: mark achievement REJECTED, repeat sync -> REJECTED preserved
      await prisma.achievement.update({
        where: { institutionId_studentProfileId_sourceEventId: { institutionId: instId, studentProfileId: spId, sourceEventId: evtId } },
        data: { verificationStatus: 'REJECTED', rejectionReason: 'Insufficient proof' },
      })
      await confirmAndSyncEventParticipations(admin, evtId, [stuId])
      const achAfterRepeat = await prisma.achievement.findUnique({
        where: { institutionId_studentProfileId_sourceEventId: { institutionId: instId, studentProfileId: spId, sourceEventId: evtId } },
      })
      assert.equal(achAfterRepeat?.verificationStatus, 'REJECTED', 'Repeat sync must not overwrite REJECTED with VERIFIED')

      // R05 / Phase 13D.8E.1B.3D A03: mark participant ABSENT -> non-destructively withdraws synced achievement (never deletes historical record)
      await updateEventAttendance(admin, { eventId: evtId, entries: [{ userId: stuId, attendanceStatus: 'ABSENT', confirmParticipation: false }] })
      const achAfterAbsent = await prisma.achievement.findUnique({
        where: { institutionId_studentProfileId_sourceEventId: { institutionId: instId, studentProfileId: spId, sourceEventId: evtId } },
      })
      assert.ok(achAfterAbsent, 'Marking participant ABSENT must preserve historical Achievement record non-destructively')
      assert.equal(achAfterAbsent.verificationStatus, 'REJECTED', 'Withdrawn Achievement must be REJECTED')

      // R08: noncontiguous academic years (2023-24 & 2025-26) exclude 2024-25 achievement
      const [ay1, ay2, ay3] = await Promise.all([
        prisma.academicYear.create({ data: { institutionId: instId, label: '2023-24', startDate: new Date('2023-07-01T00:00:00Z'), endDate: new Date('2024-06-30T23:59:59Z'), isCurrent: false } }),
        prisma.academicYear.create({ data: { institutionId: instId, label: '2024-25', startDate: new Date('2024-07-01T00:00:00Z'), endDate: new Date('2025-06-30T23:59:59Z'), isCurrent: false } }),
        prisma.academicYear.create({ data: { institutionId: instId, label: '2025-26', startDate: new Date('2025-07-01T00:00:00Z'), endDate: new Date('2026-06-30T23:59:59Z'), isCurrent: true } }),
      ])
      await prisma.achievement.createMany({
        data: [
          { institutionId: instId, studentProfileId: spId, departmentId: deptCse, title: 'AY23', category: 'TECHNICAL', categoryCode: 'TECHNICAL', status: 'PARTICIPATION', verificationStatus: 'VERIFIED', awardedAt: new Date('2023-10-01T00:00:00Z') },
          { institutionId: instId, studentProfileId: spId, departmentId: deptCse, title: 'AY24_GAP', category: 'TECHNICAL', categoryCode: 'TECHNICAL', status: 'PARTICIPATION', verificationStatus: 'VERIFIED', awardedAt: new Date('2024-10-01T00:00:00Z') },
          { institutionId: instId, studentProfileId: spId, departmentId: deptCse, title: 'AY25', category: 'TECHNICAL', categoryCode: 'TECHNICAL', status: 'PARTICIPATION', verificationStatus: 'VERIFIED', awardedAt: new Date('2025-10-01T00:00:00Z') },
        ],
      })
      const nonContig = await runStudioReport(admin, 'ACHIEVEMENTS', { academicYearIds: [ay1.id, ay3.id] })
      assert.deepEqual(nonContig.rows.map((r) => r.title).sort(), ['AY23', 'AY25'])
      assert.ok(ay2.id)

      // R12: inspection ZIP records failedReports & omittedDocuments accurately
      const badDoc = await prisma.document.create({
        data: { institutionId: instId, ownerUserId: stuId, pathname: `institutions/${instId}/users/${stuId}/ns.pdf`, originalFilename: 'ns.pdf', mimeType: 'application/pdf', sizeBytes: 10, sha256: '1'.repeat(64), scanStatus: 'NOT_SCANNED' },
      })
      const coll = await prisma.inspectionCollection.create({
        data: {
          institutionId: instId,
          title: 'R12 Coll',
          framework: 'NAAC',
          createdByUserId: adminId,
          reportIds: ['NON_EXISTENT_REPORT'],
          documentIds: [badDoc.id],
        },
      })
      const inspOut = await generateInspectionZipPackage(admin, coll.id)
      // Parse actual PKZIP entries and inflate manifest.json
      const zipBuf = inspOut.buffer
      const entries = new Map<string, Buffer>()
      let pos = 0
      while (pos + 30 <= zipBuf.length && zipBuf.readUInt32LE(pos) === 0x04034b50) {
        const compMethod = zipBuf.readUInt16LE(pos + 8)
        const compSize = zipBuf.readUInt32LE(pos + 18)
        const nameLen = zipBuf.readUInt16LE(pos + 26)
        const extraLen = zipBuf.readUInt16LE(pos + 28)
        const name = zipBuf.subarray(pos + 30, pos + 30 + nameLen).toString('utf8')
        const dataStart = pos + 30 + nameLen + extraLen
        const raw = zipBuf.subarray(dataStart, dataStart + compSize)
        entries.set(name, compMethod === 8 ? zlib.inflateRawSync(raw) : raw)
        pos = dataStart + compSize
      }
      const manifestRaw = entries.get('manifest.json')?.toString('utf8')
      assert.ok(manifestRaw, 'Inspection ZIP must contain manifest.json')
      const parsedManifest = JSON.parse(manifestRaw)
      assert.equal(parsedManifest.complete, false)
      assert.equal(parsedManifest.failedReports?.[0]?.reportType, 'NON_EXISTENT_REPORT')
      assert.equal(parsedManifest.omittedDocuments?.[0]?.originalFilename, 'ns.pdf')

      // F01: EVENTS noncontiguous academicYearIds preserves intervals in resolveIstTimestampWindow
      await prisma.event.createMany({
        data: [
          { institutionId: instId, departmentId: deptCse, title: 'EVT_AY23', type: 'TECHNICAL', status: 'COMPLETED', startsAt: new Date('2023-10-05T05:00:00Z'), endsAt: new Date('2023-10-05T08:00:00Z') },
          { institutionId: instId, departmentId: deptCse, title: 'EVT_AY24_GAP', type: 'TECHNICAL', status: 'COMPLETED', startsAt: new Date('2024-10-05T05:00:00Z'), endsAt: new Date('2024-10-05T08:00:00Z') },
          { institutionId: instId, departmentId: deptCse, title: 'EVT_AY25', type: 'TECHNICAL', status: 'COMPLETED', startsAt: new Date('2025-10-05T05:00:00Z'), endsAt: new Date('2025-10-05T08:00:00Z') },
        ],
      })
      const evNonContig = await runStudioReport(admin, 'EVENTS', { academicYearIds: [ay1.id, ay3.id] })
      assert.deepEqual(evNonContig.rows.map((r) => r.title).sort(), ['EVT_AY23', 'EVT_AY25'])

      // F02: enterEventResults on non-COMPLETED event rejects atomically with 0 persisted position updates
      const draftEvtId = `${instId}_draft_evt`
      await prisma.event.create({
        data: { id: draftEvtId, institutionId: instId, departmentId: deptCse, title: 'Draft Evt', type: 'TECHNICAL', status: 'PUBLISHED', startsAt: new Date('2026-12-03T05:00:00Z'), endsAt: new Date('2026-12-03T08:00:00Z') },
      })
      await prisma.eventParticipation.create({
        data: { institutionId: instId, eventId: draftEvtId, userId: stuId, role: 'PARTICIPANT', registrationStatus: 'CONFIRMED', attendanceStatus: 'PRESENT' },
      })
      await assert.rejects(
        () => enterEventResults({
          principal: admin,
          repository: new PrismaEventRepository(),
          eventId: draftEvtId,
          results: [{ userId: stuId, role: 'WINNER', position: '1st Place' }],
        }),
        /COMPLETED/i,
      )
      const partAfterFail = await prisma.eventParticipation.findUnique({
        where: { institutionId_eventId_userId: { institutionId: instId, eventId: draftEvtId, userId: stuId } },
      })
      assert.equal(partAfterFail?.position, null)

      // F04: port-aware fingerprint & unbound manifest rejection
      assert.notEqual(
        computeTargetFingerprint('db.example.com', '5432', 'postgres'),
        computeTargetFingerprint('db.example.com', '6543', 'postgres'),
      )
      const unboundManifest = path.join(os.tmpdir(), `f04-unbound-${Date.now()}.json`)
      fs.writeFileSync(
        unboundManifest,
        JSON.stringify({
          seedVersion: '13B.1',
          generatedAt: new Date().toISOString(),
          referenceDate: '2026-12-02',
          institutionId: instId,
          controlInstitutionId: instId,
          counts: {},
          ids: { institutionIds: [instId], userIds: [], eventIds: [], documentIds: [], inspectionIds: [], dataRequestIds: [], exportJobIds: [], importJobIds: [] },
          credentials: [],
        }),
      )
      try {
        await assert.rejects(
          () => cleanupDypsemDemoDataset(prisma, { manifestPath: unboundManifest, expectedTargetFingerprint: 'abc123' }),
          /unbound manifest lacks targetFingerprint/i,
        )
      } finally {
        if (fs.existsSync(unboundManifest)) fs.unlinkSync(unboundManifest)
      }

      // F07: destructive identity rollback (StudentProfile) is blocked server-side in controlled/production mode
      const prevAEnv = process.env.ATTAINLY_ENV
      const prevCtrlRb = process.env.ATTAINLY_ALLOW_CONTROLLED_ROLLBACK
      process.env.ATTAINLY_ENV = 'production'
      process.env.ATTAINLY_ALLOW_CONTROLLED_ROLLBACK = 'true'
      try {
        const rbIdentity = await rollbackImportJob({ principal: admin, jobId: staged.jobId })
        assert.ok(rbIdentity.skippedOrConflictedCount >= 1)
        const stillExists = await prisma.studentProfile.findUnique({
          where: { institutionId_id: { institutionId: instId, id: impSp.id } },
        })
        assert.ok(stillExists, 'Destructive identity rollback must be blocked server-side')
      } finally {
        if (prevAEnv === undefined) delete process.env.ATTAINLY_ENV
        else process.env.ATTAINLY_ENV = prevAEnv
        if (prevCtrlRb === undefined) delete process.env.ATTAINLY_ALLOW_CONTROLLED_ROLLBACK
        else process.env.ATTAINLY_ALLOW_CONTROLLED_ROLLBACK = prevCtrlRb
      }
    } finally {
      await prisma.institution.deleteMany({ where: { id: instId } })
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('G01: uploadDocument blocks disabled/non-CLEAN scans in production with zero storage writes and accurate scannedAt', async () => {
    const prevEnv = process.env.ATTAINLY_ENV
    const prevClam = process.env.ATTAINLY_ENABLE_CLAMAV
    const prevUnscanned = process.env.ATTAINLY_ALLOW_UNSCANNED_UPLOADS
    try {
      process.env.ATTAINLY_ENV = 'production'
      delete process.env.ATTAINLY_ENABLE_CLAMAV
      delete process.env.ATTAINLY_ALLOW_UNSCANNED_UPLOADS

      let storageWrites = 0
      const storage = {
        async upload() {
          storageWrites += 1
          return { fileUrl: 'local://x' }
        },
        async read() { return Buffer.from('x') },
        async delete() {},
      }
      const g01Principal = {
        userId: 'user_g01',
        institutionId: 'inst_g01',
        email: 'g01@test.local',
        firstName: 'G01',
        lastName: 'User',
        roleKey: 'STUDENT' as const,
        roleId: 'r_g01',
        permissions: ['document:upload'] as const,
        departmentId: null,
        sessionVersion: 1,
      }
      await assert.rejects(
        () =>
          uploadDocument({
            principal: g01Principal as never,
            file: new File([Buffer.from('%PDF-1.4\nhello')], 'doc.pdf', { type: 'application/pdf' }),
            storage,
          }),
        /Uploads are disabled/i,
      )
      assert.equal(storageWrites, 0)

      const prevPort = process.env.ATTAINLY_CLAMAV_PORT
      process.env.ATTAINLY_ENABLE_CLAMAV = 'true'
      process.env.ATTAINLY_CLAMAV_PORT = '1'
      await assert.rejects(
        () =>
          uploadDocument({
            principal: g01Principal as never,
            file: new File([Buffer.from('%PDF-1.4\nhello')], 'doc.pdf', { type: 'application/pdf' }),
            storage,
          }),
      )
      assert.equal(storageWrites, 0)
      if (prevPort === undefined) delete process.env.ATTAINLY_CLAMAV_PORT
      else process.env.ATTAINLY_CLAMAV_PORT = prevPort

      delete process.env.ATTAINLY_ENV
      delete process.env.ATTAINLY_ENABLE_CLAMAV
      process.env.ATTAINLY_ALLOW_UNSCANNED_UPLOADS = 'true'
      const devUnscanned = await uploadDocument({
        principal: g01Principal as never,
        file: new File([Buffer.from('%PDF-1.4\nhello')], 'doc.pdf', { type: 'application/pdf' }),
        storage,
      })
      assert.equal(devUnscanned.scannedAt, null)
    } finally {
      if (prevEnv === undefined) delete process.env.ATTAINLY_ENV
      else process.env.ATTAINLY_ENV = prevEnv
      if (prevClam === undefined) delete process.env.ATTAINLY_ENABLE_CLAMAV
      else process.env.ATTAINLY_ENABLE_CLAMAV = prevClam
      if (prevUnscanned === undefined) delete process.env.ATTAINLY_ALLOW_UNSCANNED_UPLOADS
      else process.env.ATTAINLY_ALLOW_UNSCANNED_UPLOADS = prevUnscanned
    }
  })

  it('G02: computeTargetFingerprint binds projectRef/systemIdentifier and dryRun runs live collision check', async () => {
    const fpA = computeTargetFingerprint('db.host', '5432', 'postgres', 'proj_alpha', 'sys_111')
    const fpB = computeTargetFingerprint('db.host', '5432', 'postgres', 'proj_beta', 'sys_111')
    const fpC = computeTargetFingerprint('db.host', '5432', 'postgres', 'proj_alpha', 'sys_222')
    assert.notEqual(fpA, fpB)
    assert.notEqual(fpA, fpC)

    const prevDemo = process.env.ATTAINLY_ALLOW_DEMO_SEED
    const prevLive = process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED
    const prevCreds: Record<string, string | undefined> = {}
    try {
      process.env.ATTAINLY_ALLOW_DEMO_SEED = 'true'
      process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED = 'true'
      DEFAULT_DEMO_SEED_CONFIG.allowlistedEmails.forEach((email, idx) => {
        const envKey = DEMO_CREDENTIAL_ENV_KEYS[email]
        if (envKey) {
          prevCreds[envKey] = process.env[envKey]
          process.env[envKey] = `UniquePass_${idx}_2026_Secure!`
        }
      })
      const dummyPrisma = {
        institution: {
          async findFirst() {
            return { id: 'existing_inst', slug: 'dypsem-kolhapur' }
          },
        },
        user: { async count() { return 0 } },
      }
      await assert.rejects(
        () =>
          generateDypsemDemoDataset(
            dummyPrisma as unknown as PrismaClient,
            DEFAULT_DEMO_SEED_CONFIG,
            { dryRun: true, manifestPath: path.join(os.tmpdir(), 'nonexistent-g02-manifest.json') },
          ),
        /Live reseed is disabled/i,
      )
    } finally {
      for (const [k, v] of Object.entries(prevCreds)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
      if (prevDemo === undefined) delete process.env.ATTAINLY_ALLOW_DEMO_SEED
      else process.env.ATTAINLY_ALLOW_DEMO_SEED = prevDemo
      if (prevLive === undefined) delete process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED
      else process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED = prevLive
    }
  })

  it('G04: resolveIstTimestampWindow converts academic-year boundaries into Asia/Kolkata window for EVENTS report', async (t) => {
    const adminUrl = process.env.ATTAINLY_PG17_ADMIN_URL ?? PG17_URL
    if (!adminUrl) return t.skip('ATTAINLY_PG17_TEST_URL not set')
    const pool = new Pool({ connectionString: adminUrl })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    const instId = `inst_g04_${Date.now()}`
    try {
      await prisma.institution.create({ data: { id: instId, name: 'G04 Inst', slug: instId } })
      const role = await prisma.role.create({ data: { institutionId: instId, key: 'INSTITUTION_ADMIN', name: 'Admin' } })
      const user = await prisma.user.create({
        data: { institutionId: instId, roleId: role.id, email: `${instId}@test.local`, firstName: 'G04', lastName: 'Admin' },
      })
      const dept = await prisma.department.create({ data: { institutionId: instId, name: 'CSE', code: 'CSE' } })
      const ay = await prisma.academicYear.create({
        data: {
          institutionId: instId,
          label: '2023-24',
          startDate: new Date('2023-07-01T00:00:00.000Z'),
          endDate: new Date('2024-06-30T00:00:00.000Z'),
          isCurrent: false,
        },
      })
      // July 1 01:00 AM IST = 2023-06-30T19:30:00.000Z -> MUST BE INCLUDED in 2023-24
      await prisma.event.create({
        data: {
          institutionId: instId,
          departmentId: dept.id,
          title: 'July 1 Early IST Event',
          type: 'TECHNICAL',
          startsAt: new Date('2023-06-30T19:30:00.000Z'),
          endsAt: new Date('2023-06-30T20:30:00.000Z'),
          status: 'COMPLETED',
        },
      })
      // June 30 11:30 PM IST = 2023-06-30T18:00:00.000Z -> MUST BE EXCLUDED from 2023-24
      await prisma.event.create({
        data: {
          institutionId: instId,
          departmentId: dept.id,
          title: 'June 30 Late IST Event',
          type: 'TECHNICAL',
          startsAt: new Date('2023-06-30T18:00:00.000Z'),
          endsAt: new Date('2023-06-30T18:20:00.000Z'),
          status: 'COMPLETED',
        },
      })

      const principal = {
        userId: user.id,
        institutionId: instId,
        email: user.email,
        firstName: 'G04',
        lastName: 'Admin',
        roleKey: 'INSTITUTION_ADMIN' as const,
        roleId: role.id,
        permissions: ['report:view', 'institution:manage'] as const,
        departmentId: null,
        sessionVersion: 1,
      }
      const res = await runStudioReport(principal as never, 'EVENTS', { academicYearId: ay.id })
      const titles = res.rows.map((r) => String(r.title ?? ''))
      assert.ok(titles.includes('July 1 Early IST Event'), `Expected July 1 Early IST Event in ${JSON.stringify(titles)}`)
      assert.ok(!titles.includes('June 30 Late IST Event'), `Did not expect June 30 Late IST Event in ${JSON.stringify(titles)}`)
    } finally {
      await prisma.event.deleteMany({ where: { institutionId: instId } })
      await prisma.academicYear.deleteMany({ where: { institutionId: instId } })
      await prisma.department.deleteMany({ where: { institutionId: instId } })
      await prisma.user.deleteMany({ where: { institutionId: instId } })
      await prisma.role.deleteMany({ where: { institutionId: instId } })
      try {
        await prisma.institution.deleteMany({ where: { id: instId } })
      } catch {
        // attainly_runtime has least-privilege DELETE denial on Institution
      }
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('G05 & G06: controlled-demo blocks background inspection export and import rollback mutations server-side', async () => {
    const prevEnv = process.env.ATTAINLY_ENV
    const prevBg = process.env.ATTAINLY_ALLOW_BG_INSPECTION_EXPORT
    const prevRb = process.env.ATTAINLY_ALLOW_CONTROLLED_ROLLBACK
    try {
      process.env.ATTAINLY_ENV = 'production'
      delete process.env.ATTAINLY_ALLOW_BG_INSPECTION_EXPORT
      delete process.env.ATTAINLY_ALLOW_CONTROLLED_ROLLBACK

      const principal = {
        userId: 'u1',
        institutionId: 'inst1',
        email: 'a@b.c',
        firstName: 'A',
        lastName: 'B',
        roleKey: 'INSTITUTION_ADMIN' as const,
        roleId: 'r1',
        permissions: ['report:view', 'import:execute'] as const,
        departmentId: null,
        sessionVersion: 1,
      }
      await assert.rejects(
        () => enqueueInspectionExportJob(principal as never, 'col1'),
        /Background inspection export is disabled/i,
      )
      const jobRes = await processExportJob({ institutionId: 'inst1', id: 'job1' })
      assert.equal(jobRes.status, 'FAILED')
      await assert.rejects(
        () => executeConflictAwareRollback({ principal: principal as never, jobId: 'imp1' }),
        /Import rollback mutations are disabled/i,
      )
    } finally {
      if (prevEnv === undefined) delete process.env.ATTAINLY_ENV
      else process.env.ATTAINLY_ENV = prevEnv
      if (prevBg === undefined) delete process.env.ATTAINLY_ALLOW_BG_INSPECTION_EXPORT
      else process.env.ATTAINLY_ALLOW_BG_INSPECTION_EXPORT = prevBg
      if (prevRb === undefined) delete process.env.ATTAINLY_ALLOW_CONTROLLED_ROLLBACK
      else process.env.ATTAINLY_ALLOW_CONTROLLED_ROLLBACK = prevRb
    }
  })

  it('G02-atomic: rejects mismatched Supabase project/system_identifier, concurrent advisory lock, and injected mid-tx failures with zero partial rows', async (t) => {
    const adminUrl = process.env.ATTAINLY_PG17_ADMIN_URL ?? PG17_URL
    if (!adminUrl) return t.skip('ATTAINLY_PG17_TEST_URL not set')

    // 1. Mismatched Supabase project reference & missing approved system_identifier
    const saved = {
      live: process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED,
      demo: process.env.ATTAINLY_ALLOW_DEMO_SEED,
      direct: process.env.DIRECT_URL,
      host: process.env.ATTAINLY_CONFIRM_DB_HOST,
      db: process.env.ATTAINLY_CONFIRM_DB_NAME,
      ref: process.env.ATTAINLY_CONFIRM_SUPABASE_PROJECT_REF,
      sid: process.env.ATTAINLY_APPROVED_DB_SYSTEM_IDENTIFIER,
    }
    try {
      process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED = 'true'
      process.env.ATTAINLY_ALLOW_DEMO_SEED = 'true'
      process.env.DIRECT_URL = 'postgresql://postgres:secret@db.actualprojref.supabase.co:5432/postgres'
      process.env.ATTAINLY_CONFIRM_DB_HOST = 'db.actualprojref.supabase.co'
      process.env.ATTAINLY_CONFIRM_DB_NAME = 'postgres'
      process.env.ATTAINLY_CONFIRM_SUPABASE_PROJECT_REF = 'wrongprojref'
      process.env.ATTAINLY_APPROVED_DB_SYSTEM_IDENTIFIER = '1234567890'
      assert.throws(
        () => resolveSeedOrCleanupTarget(['--target-live', `--confirm-institution=${DEFAULT_DEMO_SEED_CONFIG.institution.slug}`], 'seed'),
        /project reference mismatch/i,
      )
      process.env.ATTAINLY_CONFIRM_SUPABASE_PROJECT_REF = 'actualprojref'
      delete process.env.ATTAINLY_APPROVED_DB_SYSTEM_IDENTIFIER
      assert.throws(
        () => resolveSeedOrCleanupTarget(['--target-live', `--confirm-institution=${DEFAULT_DEMO_SEED_CONFIG.institution.slug}`], 'seed'),
        /ATTAINLY_APPROVED_DB_SYSTEM_IDENTIFIER is required/i,
      )
    } finally {
      for (const [k, envKey] of [
        ['live', 'ATTAINLY_ALLOW_LIVE_DEMO_SEED'],
        ['demo', 'ATTAINLY_ALLOW_DEMO_SEED'],
        ['direct', 'DIRECT_URL'],
        ['host', 'ATTAINLY_CONFIRM_DB_HOST'],
        ['db', 'ATTAINLY_CONFIRM_DB_NAME'],
        ['ref', 'ATTAINLY_CONFIRM_SUPABASE_PROJECT_REF'],
        ['sid', 'ATTAINLY_APPROVED_DB_SYSTEM_IDENTIFIER'],
      ] as const) {
        if (saved[k] === undefined) delete process.env[envKey]
        else process.env[envKey] = saved[k]
      }
    }

    // 2. Concurrent advisory lock + injected failure stages leave zero partial records
    const pool = new Pool({ connectionString: adminUrl })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    const ts = Date.now()
    const instId = `inst_g02_atomic_${ts}`
    const slug = `g02-atomic-${ts}`
    const testConfig = {
      ...DEFAULT_DEMO_SEED_CONFIG,
      institution: {
        ...DEFAULT_DEMO_SEED_CONFIG.institution,
        id: instId,
        slug,
        emailDomain: `g02atomic-${ts}.attainly.demo`,
      },
      allowlistedEmails: [],
    }
    const manifestPath = path.join(os.tmpdir(), `g02-atomic-${Date.now()}.json`)
    const prevCreds: Record<string, string | undefined> = {}
    const prevDemo = process.env.ATTAINLY_ALLOW_DEMO_SEED
    const prevLive = process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED

    try {
      process.env.ATTAINLY_ALLOW_DEMO_SEED = 'true'
      process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED = 'true'
      DEFAULT_DEMO_SEED_CONFIG.allowlistedEmails.forEach((email, idx) => {
        const envKey = DEMO_CREDENTIAL_ENV_KEYS[email]
        if (envKey) {
          prevCreds[envKey] = process.env[envKey]
          process.env[envKey] = `AtomicSeed_${idx}_2026_Secure!`
        }
      })

      // Verify verifyConnectedMaintenanceTarget rejects mismatched approvedSystemIdentifier
      const sysRows = await prisma.$queryRawUnsafe<Array<{ sid: string }>>(`SELECT system_identifier::text AS sid FROM pg_control_system()`)
      const actualSid = sysRows[0]?.sid ?? ''
      await assert.rejects(
        () =>
          verifyConnectedMaintenanceTarget(prisma, {
            connectionString: adminUrl,
            host: '127.0.0.1',
            port: '55435',
            database: new URL(adminUrl).pathname.replace(/^\/+/, ''),
            projectRef: 'local',
            approvedSystemIdentifier: `${actualSid}_mismatch`,
            targetFingerprint: 'fp',
            isLive: true,
            dryRun: false,
          }),
        /Target mismatch/i,
      )

      // Hold transaction advisory lock on a second connection -> concurrent live seed must fail immediately
      const lockClient = await pool.connect()
      try {
        await lockClient.query('BEGIN')
        await lockClient.query(`SELECT pg_advisory_xact_lock(hashtext('dypsem_demo_seed_' || $1))`, [instId])
        await assert.rejects(
          () => generateDypsemDemoDataset(prisma, testConfig, { manifestPath }),
          /Concurrent live seed detected/i,
        )
        await lockClient.query('ROLLBACK')
      } finally {
        lockClient.release()
      }

      // Inject failures at multiple insertion stages inside tx -> rollback leaves 0 partial rows & no manifest
      for (const stage of ['after_institution', 'after_departments', 'after_users', 'before_commit'] as const) {
        await assert.rejects(
          () => generateDypsemDemoDataset(prisma, testConfig, { manifestPath, injectFailureStage: stage }),
          new RegExp(`Injected seed failure at stage: ${stage}`, 'i'),
        )
        assert.equal(await prisma.institution.count({ where: { id: instId } }), 0, `Stage ${stage} left partial Institution`)
        assert.equal(await prisma.department.count({ where: { institutionId: instId } }), 0, `Stage ${stage} left partial Department`)
        assert.equal(await prisma.user.count({ where: { institutionId: instId } }), 0, `Stage ${stage} left partial User`)
        assert.equal(fs.existsSync(manifestPath), false, `Stage ${stage} wrote manifest despite rollback`)
      }
    } finally {
      if (fs.existsSync(manifestPath)) fs.unlinkSync(manifestPath)
      for (const [k, v] of Object.entries(prevCreds)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
      if (prevDemo === undefined) delete process.env.ATTAINLY_ALLOW_DEMO_SEED
      else process.env.ATTAINLY_ALLOW_DEMO_SEED = prevDemo
      if (prevLive === undefined) delete process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED
      else process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED = prevLive
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('G03-runtime-matrix: attainly_runtime is denied Role/Permission writes, _prisma_migrations, audit/history mutations, and Institution INSERT/DELETE', async (t) => {
    if (!PG17_URL) return t.skip('ATTAINLY_PG17_TEST_URL not set')
    const pool = new Pool({ connectionString: PG17_URL })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    try {
      const roleRows = await prisma.$queryRawUnsafe<Array<{ cu: string }>>(`SELECT current_user AS cu`)
      if (roleRows[0]?.cu !== 'attainly_runtime') {
        return t.skip(`Connected as ${roleRows[0]?.cu}, not attainly_runtime`)
      }
      // Denied migration access
      await assert.rejects(() => prisma.$queryRawUnsafe(`SELECT count(*) FROM "_prisma_migrations"`), /permission denied/i)
      // Denied Role/Permission/RolePermission modifications
      await assert.rejects(() => prisma.$executeRawUnsafe(`INSERT INTO "Role" (id, institution_id, key, name) VALUES ('r_deny', 'inst_alpha', 'STUDENT', 'Hack')`), /permission denied/i)
      await assert.rejects(() => prisma.$executeRawUnsafe(`UPDATE "Permission" SET description = 'hacked' WHERE institution_id = 'inst_alpha'`), /permission denied/i)
      await assert.rejects(() => prisma.$executeRawUnsafe(`DELETE FROM "RolePermission" WHERE institution_id = 'inst_alpha'`), /permission denied/i)
      // Denied audit/history mutations
      await assert.rejects(() => prisma.$executeRawUnsafe(`UPDATE "VerificationAuditLog" SET action = 'HACKED' WHERE id = 'nonexistent'`), /permission denied/i)
      await assert.rejects(() => prisma.$executeRawUnsafe(`DELETE FROM "StudentLifecycleEvent" WHERE id = 'nonexistent'`), /permission denied/i)
      await assert.rejects(() => prisma.$executeRawUnsafe(`UPDATE "FacultyLifecycleEvent" SET notes = 'x' WHERE id = 'nonexistent'`), /permission denied/i)
      // Denied unauthorized Institution INSERT / DELETE
      await assert.rejects(() => prisma.$executeRawUnsafe(`INSERT INTO "Institution" (id, name, slug, "updatedAt") VALUES ('inst_deny', 'Deny', 'deny', NOW())`), /permission denied/i)
      await assert.rejects(() => prisma.$executeRawUnsafe(`DELETE FROM "Institution" WHERE id = 'inst_alpha'`), /permission denied/i)
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('Onboarding & Auth PG17: safe DTOs without passwordHash, transactional student/faculty creation, CSV activation creds, reset restrictions & bcrypt 72-byte limit', async (t) => {
    const adminUrl = process.env.ATTAINLY_PG17_ADMIN_URL ?? PG17_URL
    if (!adminUrl) return t.skip('ATTAINLY_PG17_TEST_URL not set')
    const pool = new Pool({ connectionString: adminUrl })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    const { prisma: appPrisma } = await import('../lib/server/db')
    const { hash } = await import('bcryptjs')
    const ts = Date.now()
    const instA = `inst_onb_a_${ts}`
    const instB = `inst_onb_b_${ts}`

    try {
      await prisma.institution.create({ data: { id: instA, name: 'Onboarding A', slug: `onb-a-${ts}` } })
      await prisma.institution.create({ data: { id: instB, name: 'Onboarding B', slug: `onb-b-${ts}` } })
      const roleAdminA = await prisma.role.create({ data: { institutionId: instA, key: 'INSTITUTION_ADMIN', name: 'Admin' } })
      const roleCoordA = await prisma.role.create({ data: { institutionId: instA, key: 'DEPARTMENT_COORDINATOR', name: 'Coordinator' } })
      await prisma.role.create({ data: { institutionId: instA, key: 'STUDENT', name: 'Student' } })
      await prisma.role.create({ data: { institutionId: instA, key: 'FACULTY', name: 'Faculty' } })
      await prisma.department.create({ data: { institutionId: instA, code: 'CSE', name: 'Computer Science' } })
      const adminUser = await prisma.user.create({
        data: { institutionId: instA, roleId: roleAdminA.id, email: `admin.${ts}@onb.test`, firstName: 'Onb', lastName: 'Admin' },
      })

      const adminPrincipal = {
        userId: adminUser.id,
        institutionId: instA,
        roleId: roleAdminA.id,
        roleKey: 'INSTITUTION_ADMIN',
        permissions: ['user:manage', 'user:import', 'institution:manage', 'record:verify'],
      }
      const coordPrincipal = {
        userId: `coord_${ts}`,
        institutionId: instA,
        roleId: roleCoordA.id,
        roleKey: 'DEPARTMENT_COORDINATOR',
        permissions: ['department:manage', 'record:verify'],
      }

      const repo = new PrismaInstitutionUserRepository()
      // 1. Unauthorized role creation / reset blocked for coordinator without user:manage
      await assert.rejects(
        () =>
          createInstitutionUser({
            principal: coordPrincipal as never,
            repository: repo,
            data: { email: `unauth.${ts}@onb.test`, firstName: 'Un', lastName: 'Auth', roleKey: 'INSTITUTION_ADMIN' },
          }),
        /Missing required permission/i,
      )

      // 2. Admin-created student & faculty -> transactional profile creation + safe DTO (no passwordHash)
      const stuCreated = await createInstitutionUser({
        principal: adminPrincipal as never,
        repository: repo,
        data: { email: `stu.${ts}@onb.test`, firstName: 'Stu', lastName: 'One', roleKey: 'STUDENT' },
      })
      const facCreated = await createInstitutionUser({
        principal: adminPrincipal as never,
        repository: repo,
        data: { email: `fac.${ts}@onb.test`, firstName: 'Fac', lastName: 'One', roleKey: 'FACULTY' },
      })
      assert.ok(!('passwordHash' in (stuCreated.user as Record<string, unknown>)), 'createUser must not expose passwordHash')
      assert.ok(stuCreated.user.student, 'StudentProfile must be created transactionally')
      assert.ok(facCreated.user.faculty, 'FacultyProfile must be created transactionally')
      assert.equal(stuCreated.temporaryPassword.length, 14)

      const listed = await listInstitutionUsers({ principal: adminPrincipal as never, repository: repo })
      for (const u of listed) {
        assert.ok(!('passwordHash' in (u as Record<string, unknown>)), 'listUsers must never serialize passwordHash')
      }

      // 3. First-login temp credential authentication, portal routing & password change
      const auth = new PrismaCredentialAuthenticator()
      const stuAuth = await auth.authenticate(stuCreated.user.email, stuCreated.temporaryPassword)
      assert.equal(stuAuth?.mustChangePassword, true)
      assert.ok(
        resolvePostLoginDestination({
          roleKey: stuAuth!.roleKey,
          mustChangePassword: stuAuth!.mustChangePassword,
          origin: 'http://localhost:3000',
        }).endsWith('/change-password'),
      )
      assert.throws(
        () =>
          resolveActivePrincipalFromRecord({
            id: stuCreated.user.id,
            institutionId: instA,
            roleId: stuCreated.user.roleId,
            isActive: true,
            mustChangePassword: true,
            role: { key: 'STUDENT', rolePermissions: [] },
          }),
        /password/i,
      )

      // Simulate completed password change -> old temp password fails, new password succeeds -> /student & /faculty
      const newPwd = 'NewStrongPass!2026'
      await appPrisma.user.update({
        where: { institutionId_id: { institutionId: instA, id: stuCreated.user.id } },
        data: { passwordHash: await hash(newPwd, 12), mustChangePassword: false },
      })
      assert.equal(await auth.authenticate(stuCreated.user.email, stuCreated.temporaryPassword), null)
      const newLogin = await auth.authenticate(stuCreated.user.email, newPwd)
      assert.equal(newLogin?.mustChangePassword, false)
      assert.ok(
        resolvePostLoginDestination({
          roleKey: newLogin!.roleKey,
          mustChangePassword: false,
          origin: 'http://localhost:3000',
        }).endsWith('/student'),
      )
      assert.ok(
        resolvePostLoginDestination({
          roleKey: 'FACULTY',
          mustChangePassword: false,
          origin: 'http://localhost:3000',
        }).endsWith('/faculty'),
      )

      // 4. Bcrypt > 72-byte password rejected cleanly
      const over72 = `${newPwd}${'A'.repeat(70)}`
      assert.equal(await auth.authenticate(stuCreated.user.email, over72), null)

      // 5. Cross-institution reset blocked, self-reset blocked, and controlled-demo prod reset blocked
      await assert.rejects(
        () =>
          resetInstitutionUserPassword({
            principal: { ...adminPrincipal, institutionId: instB } as never,
            repository: repo,
            userId: stuCreated.user.id,
          }),
        /User not found/i,
      )
      await assert.rejects(
        () =>
          resetInstitutionUserPassword({
            principal: adminPrincipal as never,
            repository: repo,
            userId: adminUser.id,
          }),
        /password change flow/i,
      )
      const prevEnv = process.env.ATTAINLY_ENV
      process.env.ATTAINLY_ENV = 'production'
      try {
        await assert.rejects(
          () =>
            resetInstitutionUserPassword({
              principal: adminPrincipal as never,
              repository: repo,
              userId: stuCreated.user.id,
            }),
          /disabled in controlled live demo/i,
        )
      } finally {
        if (prevEnv === undefined) delete process.env.ATTAINLY_ENV
        else process.env.ATTAINLY_ENV = prevEnv
      }

      // 6. STUDENT_IDENTITY CSV import returns usable temporary activation credential
      const csv = [
        'enrollment_number,first_name,last_name,email,department_code,admission_year,current_semester,academic_status',
        `ONB${ts},Imp,Student,imp.stu.${ts}@onb.test,CSE,2025,2,ACTIVE`,
      ].join('\n')
      const staged = await stageImportJob({
        principal: adminPrincipal as never,
        importType: 'STUDENT_IDENTITY',
        conflictMode: 'CREATE_ONLY',
        fileName: 'onb-students.csv',
        fileBuffer: Buffer.from(csv, 'utf8'),
      })
      const confirmed = await confirmImportJob({
        principal: adminPrincipal as never,
        jobId: staged.jobId,
        runInBackground: false,
      })
      const creds = (confirmed as { generatedCredentials?: Array<{ email: string; temporaryPassword: string }> }).generatedCredentials ?? []
      assert.equal(creds.length, 1)
      const impAuth = await auth.authenticate(`imp.stu.${ts}@onb.test`, creds[0].temporaryPassword)
      assert.equal(impAuth?.mustChangePassword, true)

      // 7. Identity, duplicate prevention & lifecycle preservation on PG17
      // 7a. Same email allowed in different institutions; rejected case-insensitively within same institution
      const sameEmail = `dup.${ts}@onb.test`
      await createInstitutionUser({
        principal: adminPrincipal as never,
        repository: repo,
        data: { email: `  ${sameEmail.toUpperCase()}  `, firstName: 'Dup', lastName: 'A', roleKey: 'STUDENT' },
      })
      await assert.rejects(
        () =>
          createInstitutionUser({
            principal: adminPrincipal as never,
            repository: repo,
            data: { email: sameEmail, firstName: 'Dup', lastName: 'A2', roleKey: 'STUDENT' },
          }),
        /already exists/i,
      )
      await prisma.role.create({ data: { institutionId: instB, key: 'STUDENT', name: 'Student' } })
      await createInstitutionUser({
        principal: { ...adminPrincipal, institutionId: instB } as never,
        repository: repo,
        data: { email: sameEmail, firstName: 'Dup', lastName: 'B', roleKey: 'STUDENT' },
      })
      // Cross-institution shared email without institutionSlug fails closed rather than leaking cross-tenant accounts
      assert.equal(await auth.authenticate(sameEmail, 'anything'), null)

      // 7b. Within-file duplicate email in STUDENT_IDENTITY CSV flagged during stageImportJob
      const dupCsv = [
        'enrollment_number,first_name,last_name,email,department_code,admission_year,current_semester,academic_status',
        `E1_${ts},A,One,shared.${ts}@onb.test,CSE,2025,2,ACTIVE`,
        `E2_${ts},B,Two,SHARED.${ts}@onb.test,CSE,2025,2,ACTIVE`,
      ].join('\n')
      const dupStaged = await stageImportJob({
        principal: adminPrincipal as never,
        importType: 'STUDENT_IDENTITY',
        conflictMode: 'CREATE_ONLY',
        fileName: 'dup-email.csv',
        fileBuffer: Buffer.from(dupCsv, 'utf8'),
      })
      assert.equal(dupStaged.invalidRows, 1)
      assert.match(dupStaged.previewRows[1]?.errorMessage ?? '', /Duplicate email within file/i)

      // 7c. Account deactivation & reactivation preserves StudentProfile identity and academic records
      const ach = await prisma.achievement.create({
        data: {
          institutionId: instA,
          studentProfileId: stuCreated.user.student!.id,
          title: 'Preserved Hackathon Win',
          category: 'TECHNICAL',
          status: 'WINNER',
        },
      })
      await appPrisma.user.update({
        where: { institutionId_id: { institutionId: instA, id: stuCreated.user.id } },
        data: { isActive: false },
      })
      assert.equal(await auth.authenticate(stuCreated.user.email, newPwd), null)
      await appPrisma.user.update({
        where: { institutionId_id: { institutionId: instA, id: stuCreated.user.id } },
        data: { isActive: true },
      })
      const reactivated = await auth.authenticate(stuCreated.user.email, newPwd)
      assert.equal(reactivated?.userId, stuCreated.user.id)
      const preservedAch = await appPrisma.achievement.findUnique({
        where: { institutionId_id: { institutionId: instA, id: ach.id } },
      })
      assert.ok(preservedAch, 'Deactivation/reactivation must preserve academic history')

      // 8. Subject code & department/course code duplicate prevention across faculty & admin
      const facPrincipal = {
        userId: facCreated.user.id,
        institutionId: instA,
        roleId: facCreated.user.roleId,
        roleKey: 'FACULTY',
        permissions: ['faculty_teaching:edit_own', 'faculty_profile:edit_own'],
      }
      const tl1 = await addOwnTeachingLoad(facPrincipal as never, {
        academicYear: '2025-26',
        semester: 5,
        subjectName: 'Algorithms',
        subjectCode: '  cs301  ',
        hoursPerWeek: 4,
      })
      assert.equal(tl1.subjectCode, 'CS301')
      // Duplicate subjectCode with different case/whitespace in same AY+semester rejected
      await assert.rejects(
        () =>
          addOwnTeachingLoad(facPrincipal as never, {
            academicYear: '2025-26',
            semester: 5,
            subjectName: 'Design & Analysis of Algorithms',
            subjectCode: 'cs301',
            hoursPerWeek: 4,
          }),
        /subject code "CS301" already exists/i,
      )
      // Same subjectCode allowed in a different semester
      const tlSem6 = await addOwnTeachingLoad(facPrincipal as never, {
        academicYear: '2025-26',
        semester: 6,
        subjectName: 'Algorithms Lab',
        subjectCode: 'CS301',
        hoursPerWeek: 2,
      })
      assert.equal(tlSem6.subjectCode, 'CS301')
      // Updating tlSem6 into semester 5 with CS301 must be rejected
      await assert.rejects(
        () =>
          updateOwnTeachingLoad(facPrincipal as never, tlSem6.id, {
            academicYear: '2025-26',
            semester: 5,
            subjectName: 'Algorithms Lab',
            subjectCode: 'CS301',
            hoursPerWeek: 2,
          }),
        /subject code "CS301" already exists/i,
      )

      // TEACHING_WORKLOAD CSV rejects duplicate subjectCode within file
      await prisma.facultyProfile.update({
        where: { institutionId_userId: { institutionId: instA, userId: facCreated.user.id } },
        data: { employeeId: `FAC${ts}` },
      })
      const tlCsv = [
        'employee_id,academic_year,semester,subject_name,subject_code,hours_per_week',
        `FAC${ts},2025-26,3,Data Structures,cs201,4`,
        `FAC${ts},2025-26,3,DS Lab,  CS201 ,2`,
      ].join('\n')
      const tlStaged = await stageImportJob({
        principal: adminPrincipal as never,
        importType: 'TEACHING_WORKLOAD',
        conflictMode: 'CREATE_ONLY',
        fileName: 'dup-subject.csv',
        fileBuffer: Buffer.from(tlCsv, 'utf8'),
      })
      assert.equal(tlStaged.invalidRows, 1)
      assert.match(tlStaged.previewRows[1]?.errorMessage ?? '', /Duplicate subject code within file/i)

      // Admin department & course codes reject case/whitespace duplicates
      const deptRepo = new PrismaDepartmentRepository()
      const deptAdminPrincipal = {
        ...adminPrincipal,
        permissions: [...adminPrincipal.permissions, 'department:manage', 'course:manage'],
      }
      await assert.rejects(
        () =>
          createInstitutionDepartment({
            principal: deptAdminPrincipal as never,
            repository: deptRepo,
            data: { name: 'Dup CSE', code: '  cse  ' },
          }),
        /already exists/i,
      )
      const cseDept = await prisma.department.findFirstOrThrow({ where: { institutionId: instA, code: 'CSE' } })
      await createInstitutionCourse({
        principal: deptAdminPrincipal as never,
        repository: deptRepo,
        data: { departmentId: cseDept.id, name: 'B.Tech CSE', code: '  btech-cs  ' },
      })
      await assert.rejects(
        () =>
          createInstitutionCourse({
            principal: deptAdminPrincipal as never,
            repository: deptRepo,
            data: { departmentId: cseDept.id, name: 'B.Tech CSE 2', code: 'BTECH-CS' },
          }),
        /already exists/i,
      )

      // 8b. AcademicYear '2025-2026' normalizes to '2025-26' and rejects duplicate CS301
      await assert.rejects(
        () =>
          addOwnTeachingLoad(facPrincipal as never, {
            academicYear: '2025-2026',
            semester: 5,
            subjectName: 'Algorithms Equivalent AY',
            subjectCode: 'CS301',
            hoursPerWeek: 4,
          }),
        /subject code "CS301" already exists/i,
      )

      // 8c. DOI URL prefix & case normalization links to single CanonicalPublication
      const pubPrincipal = {
        ...facPrincipal,
        permissions: ['faculty_research:edit_own', 'faculty_profile:edit_own'],
      }
      const pub1 = await addOwnCanonicalPublication(pubPrincipal as never, {
        title: 'Normalized DOI Study',
        doi: 'HTTPS://DOI.ORG/10.1000/XYZ.2026',
      })
      assert.equal(pub1.doi, '10.1000/xyz.2026')
    } finally {
      try {
        await prisma.institution.deleteMany({ where: { id: { in: [instA, instB] } } })
      } catch {
        // ignore if non-admin
      }
      await prisma.$disconnect()
      await pool.end()
    }
  })
})
