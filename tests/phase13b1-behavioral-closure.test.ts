import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import * as zlib from 'node:zlib'
import { compare } from 'bcryptjs'
import ExcelJS from 'exceljs'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import { DEFAULT_DEMO_SEED_CONFIG } from '../lib/demo-seed/config'
import { IMPORT_CATALOG, IMPORT_TYPE_KEYS, type ImportTypeKey } from '../lib/import-types'
import { REPORT_PACKAGE_KEYS, REPORT_PACKAGES } from '../lib/report-packages'
import { REPORT_REGISTRY, type ReportEntityType } from '../lib/reporting-registry'
import { buildCsvContent } from '../lib/report-types'
import { buildNativeXlsxBuffer } from '../lib/server/xlsx-export'
import { runStudioReport } from '../lib/server/services/report-studio'
import { generateReportPackage } from '../lib/server/services/report-packages'
import {
  buildReportPackagePdfBuffer,
  buildReportPackageXlsxBuffer,
  buildReportPackageZipBuffer,
} from '../lib/server/services/report-package-renderers'
import { listAdminFacultyDirectory, listAdminStudentsDirectory } from '../lib/server/services/admin-command'
import {
  cancelEventRegistration,
  confirmAndSyncEventParticipations,
  registerForEventWithEligibility,
} from '../lib/server/services/event'
import { preflightInspectionExport } from '../lib/server/services/export-jobs'
import { isDocumentDownloadAllowed } from '../lib/server/services/malware-scanner'
import { confirmImportJob, rollbackImportJob, stageImportJob } from '../lib/server/services/import-center'

const PG17_URL = process.env.ATTAINLY_PG17_TEST_URL

function listZipEntryNames(zipBuf: Buffer): string[] {
  const names: string[] = []
  let offset = 0
  while (offset + 30 <= zipBuf.length) {
    if (zipBuf.readUInt32LE(offset) !== 0x04034b50) break
    const compression = zipBuf.readUInt16LE(offset + 8)
    const compSize = zipBuf.readUInt32LE(offset + 18)
    const nameLen = zipBuf.readUInt16LE(offset + 26)
    const extraLen = zipBuf.readUInt16LE(offset + 28)
    const name = zipBuf.subarray(offset + 30, offset + 30 + nameLen).toString('utf8')
    names.push(name)
    const dataStart = offset + 30 + nameLen + extraLen
    // Handle data descriptor (bit 3) or stored compressed size
    if (compSize > 0) {
      offset = dataStart + compSize
    } else {
      // Find next local header or central directory
      const nextLocal = zipBuf.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), dataStart)
      const nextCd = zipBuf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), dataStart)
      const next = nextLocal !== -1 ? nextLocal : nextCd
      if (next === -1) break
      offset = next
    }
    if (compression === 8 && offset < zipBuf.length && zipBuf.readUInt32LE(offset) === 0x08074b50) {
      offset += 16
    }
  }
  return names
}

function escapeCsvField(val: string): string {
  if (/[",\n\r]/.test(val)) return `"${val.replace(/"/g, '""')}"`
  return val
}

describe('Phase 13B.1 — Business Logic & Data Integrity Behavioral Closure', () => {
  it('prevents silent export truncation > 10,000 rows and marks truncated metadata if hard cap hit', async () => {
    const rows10500 = Array.from({ length: 10500 }, (_, i) => ({
      studentName: `Student ${i + 1}`,
      enrollmentNumber: `DEMO-${i + 1}`,
    }))
    const fullResult = {
      entityType: 'STUDENT_ACADEMICS' as const,
      title: 'Large Export',
      subtitle: 'Test',
      columns: [
        { key: 'studentName', label: 'Student Name' },
        { key: 'enrollmentNumber', label: 'Enrollment' },
      ],
      rows: rows10500,
      totalRows: 10500,
      page: 1,
      pageSize: 10500,
      generatedAt: '2026-12-03T00:00:00.000Z',
    }
    const csv = buildCsvContent(fullResult)
    assert.equal(csv.split('\r\n').filter((l) => l && !l.startsWith('#')).length, 10501)
    assert.equal(csv.includes('TRUNCATED'), false)

    const truncResult = { ...fullResult, rows: rows10500.slice(0, 100), truncated: true }
    const truncCsv = buildCsvContent(truncResult)
    assert.ok(truncCsv.includes('# Warning,'), 'Truncated CSV must include explicit warning line')
    const truncXlsx = await buildNativeXlsxBuffer(truncResult)
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(truncXlsx as never)
    const metaSheet = wb.getWorksheet('Metadata & Audit')!
    const metaText = metaSheet.getSheetValues().flat().join(' ')
    assert.ok(metaText.includes('Truncation Warning'), 'Truncated XLSX must include explicit warning row')
  })

  if (!PG17_URL) {
    it('skips PG17 Phase 13B.1 behavioral tests when ATTAINLY_PG17_TEST_URL is unset', { skip: true }, () => {})
    return
  }

  const instId = DEFAULT_DEMO_SEED_CONFIG.institution.id

  function createClient() {
    const pool = new Pool({ connectionString: PG17_URL, max: 20 })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    return { pool, prisma }
  }

  async function buildPrincipal(prisma: PrismaClient, email: string) {
    const user = await prisma.user.findUnique({
      where: { institutionId_email: { institutionId: instId, email } },
      include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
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

  it('enforces atomic event capacity under 5 concurrent registrations, cancellation, attendance, and idempotent sync', async () => {
    const { pool, prisma } = createClient()
    const admin = await buildPrincipal(prisma, 'admin@dypsem.attainly.demo')
    const cseDept = await prisma.department.findUnique({
      where: { institutionId_code: { institutionId: instId, code: 'CSE' } },
    })
    assert.ok(cseDept)

    const sampleStudents = await prisma.studentProfile.findMany({
      where: { institutionId: instId, departmentId: cseDept.id },
      take: 5,
      include: { user: { include: { role: { include: { rolePermissions: { include: { permission: true } } } } } } },
    })
    assert.equal(sampleStudents.length, 5)
    const principals = sampleStudents.map((s) => ({
      userId: s.user.id,
      institutionId: instId,
      roleId: s.user.roleId,
      roleKey: s.user.role.key,
      email: s.user.email,
      name: `${s.user.firstName} ${s.user.lastName}`,
      permissions: s.user.role.rolePermissions.map((rp) => rp.permission.key),
    }))

    const ev = await prisma.event.create({
      data: {
        institutionId: instId,
        departmentId: cseDept.id,
        title: `Phase 13B.1 Atomic Capacity Test ${Date.now()}`,
        type: 'TECHNICAL',
        categoryCode: 'TECHNICAL',
        status: 'PUBLISHED',
        startsAt: new Date('2026-11-20T09:00:00Z'),
        endsAt: new Date('2026-11-20T17:00:00Z'),
        capacity: 2,
        eligibilityRoles: ['STUDENT'],
      },
    })

    try {
      // 1. Fire 5 concurrent registrations for capacity=2 -> strictly 2 succeed, 3 fail
      const attempts = await Promise.allSettled(
        principals.map((p) => registerForEventWithEligibility(p, { eventId: ev.id })),
      )
      const fulfilled = attempts.filter((a) => a.status === 'fulfilled')
      const rejected = attempts.filter((a) => a.status === 'rejected')
      assert.equal(fulfilled.length, 2, `Expected strictly 2 registrations, got ${fulfilled.length}`)
      assert.equal(rejected.length, 3)

      // 2. Cancel 1 -> frees capacity -> 1 new student can register
      const firstWinnerPrincipal = principals[attempts.findIndex((a) => a.status === 'fulfilled')]
      const remainingPrincipal = principals[attempts.findIndex((a) => a.status === 'rejected')]
      await cancelEventRegistration(firstWinnerPrincipal, ev.id)
      const rejoined = await registerForEventWithEligibility(remainingPrincipal, { eventId: ev.id })
      assert.equal(rejoined.registrationStatus, 'REGISTERED')

      // 3. Mark active 2 participants: 1 CONFIRMED+PRESENT+WINNER, 1 CONFIRMED+ABSENT; complete event & sync twice
      const activeParts = await prisma.eventParticipation.findMany({
        where: { institutionId: instId, eventId: ev.id, registrationStatus: { not: 'CANCELLED' } },
      })
      assert.equal(activeParts.length, 2)
      await prisma.eventParticipation.update({
        where: { institutionId_id: { institutionId: instId, id: activeParts[0].id } },
        data: { registrationStatus: 'CONFIRMED', attendanceStatus: 'PRESENT', role: 'WINNER', position: '1st Place' },
      })
      await prisma.eventParticipation.update({
        where: { institutionId_id: { institutionId: instId, id: activeParts[1].id } },
        data: { registrationStatus: 'CONFIRMED', attendanceStatus: 'ABSENT', role: 'PARTICIPANT' },
      })
      await prisma.event.update({
        where: { institutionId_id: { institutionId: instId, id: ev.id } },
        data: { status: 'COMPLETED', completedAt: new Date() },
      })

      const sync1 = await confirmAndSyncEventParticipations(admin, ev.id)
      assert.equal(sync1.syncedStudents, 1, 'Only PRESENT confirmed participant should sync')
      const sync2 = await confirmAndSyncEventParticipations(admin, ev.id)
      assert.equal(sync2.syncedStudents, 1)

      const syncedAchs = await prisma.achievement.findMany({
        where: { institutionId: instId, sourceEventId: ev.id },
      })
      assert.equal(syncedAchs.length, 1, 'Idempotent sync must produce exactly 1 achievement')
      assert.equal(syncedAchs[0].status, 'WINNER')
    } finally {
      await prisma.achievement.deleteMany({ where: { institutionId: instId, sourceEventId: ev.id } })
      await prisma.event.delete({ where: { institutionId_id: { institutionId: instId, id: ev.id } } })
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('completes all 15 import lifecycles (validation fail, stage, confirm, persist, duplicate SKIP, rollback) on PG17', async () => {
    const { pool, prisma } = createClient()
    const admin = await buildPrincipal(prisma, 'admin@dypsem.attainly.demo')
    const ts = Date.now()

    try {
      for (let i = 0; i < IMPORT_TYPE_KEYS.length; i++) {
        const importType: ImportTypeKey = IMPORT_TYPE_KEYS[i]
        // Run identity-creating imports on inst_alpha so DYPSEM's active-user count stays invariant during parallel tests
        const targetPrincipal =
          importType === 'STUDENT_IDENTITY' || importType === 'FACULTY_IDENTITY'
            ? {
                institutionId: 'inst_alpha',
                userId: 'u_alpha_admin',
                roleId: 'role_inst_alpha_institution_admin',
                roleKey: 'INSTITUTION_ADMIN',
                email: 'admin@alpha.test',
                name: 'Alpha Admin',
                permissions: admin.permissions,
              }
            : admin
        const def = IMPORT_CATALOG[importType]
        const headers = def.columns.map((c) => c.key)
        const baseSample = { ...def.sampleRows[0] }

        // Bind to existing seeded DYPSEM student/faculty or unique temp identities so FK & uniqueness stay clean
        if ('enrollmentNumber' in baseSample) {
          if (importType === 'STUDENT_IDENTITY') {
            baseSample.enrollmentNumber = `IMP13B_${ts}_${i}`
          } else if (importType === 'SEMESTER_RECORD') {
            // Ensure completed semester 6 is updated/skipped without violating currentSemester=7
            baseSample.enrollmentNumber = 'DEMO-2023-CSE-001'
          } else {
            baseSample.enrollmentNumber = 'DEMO-2023-CSE-001'
          }
        }
        if ('email' in baseSample) {
          baseSample.email =
            importType === 'STUDENT_IDENTITY'
              ? `imp.stu.${ts}.${i}@alpha.test`
              : importType === 'FACULTY_IDENTITY'
                ? `imp.fac.${ts}.${i}@alpha.test`
                : importType.startsWith('FACULTY') || importType === 'TEACHING_WORKLOAD' || importType === 'CONSULTANCY_CONTRIBUTION'
                  ? 'faculty.cse.rich@dypsem.attainly.demo'
                  : 'student.cse.rich@dypsem.attainly.demo'
        }
        if ('employeeId' in baseSample) baseSample.employeeId = importType === 'FACULTY_IDENTITY' ? `IMPFAC_${ts}_${i}` : 'DEMO-FAC-CSE-001'
        if ('ownerIdentifier' in baseSample) {
          baseSample.ownerIdentifier = baseSample.ownerType === 'FACULTY' ? 'DEMO-FAC-CSE-001' : 'DEMO-2023-CSE-001'
        }
        if ('departmentCode' in baseSample) baseSample.departmentCode = 'CSE'
        if ('courseCode' in baseSample) baseSample.courseCode = importType === 'STUDENT_IDENTITY' ? '' : 'BTECH-CSE'
        if ('semesterNumber' in baseSample) baseSample.semesterNumber = importType === 'SEMESTER_RECORD' ? '6' : '8'
        if ('title' in baseSample) baseSample.title = `Phase13B1 Import ${importType} ${ts}`
        if ('name' in baseSample) baseSample.name = `Phase13B1 Cert ${ts}`
        if ('doi' in baseSample) baseSample.doi = `DEMO-DOI-IMP-${ts}-${i}`
        if ('patentNumber' in baseSample) baseSample.patentNumber = `DEMO-PAT-IMP-${ts}-${i}`
        if ('academicYear' in baseSample) baseSample.academicYear = '2026-27'

        // 1. Invalid row validation check (blank out first required column)
        const reqCol = def.columns.find((c) => c.required)?.key ?? headers[0]
        const badRow = { ...baseSample, [reqCol]: '' }
        const badCsv = [headers.join(','), headers.map((h) => escapeCsvField(badRow[h] ?? '')).join(',')].join('\n')
        const badStaged = await stageImportJob({
          principal: targetPrincipal,
          importType,
          fileName: `${importType.toLowerCase()}-bad.csv`,
          fileBuffer: Buffer.from(badCsv, 'utf8'),
        })
        assert.ok(badStaged.invalidRows >= 1, `${importType} should reject blank required column ${reqCol}`)

        // 2. Valid stage + confirm + persist
        const goodCsv = [headers.join(','), headers.map((h) => escapeCsvField(baseSample[h] ?? '')).join(',')].join('\n')
        const staged = await stageImportJob({
          principal: targetPrincipal,
          importType,
          fileName: `${importType.toLowerCase()}-good.csv`,
          fileBuffer: Buffer.from(goodCsv, 'utf8'),
          conflictMode: importType === 'SEMESTER_RECORD' ? 'UPDATE_EXISTING' : 'SKIP_EXISTING',
        })
        assert.equal(staged.validRows, 1, `${importType} validRows should be 1 (error: ${staged.previewRows?.[0]?.errorMessage})`)
        const confirmed = await confirmImportJob({ principal: targetPrincipal, jobId: staged.jobId, runInBackground: false })
        assert.equal(confirmed?.status, 'COMPLETED', `${importType} confirm status`)
        assert.ok((confirmed?.createdCount ?? 0) + (confirmed?.updatedCount ?? 0) >= 1, `${importType} must persist >= 1 row`)

        // 3. Duplicate SKIP handling
        const dupStaged = await stageImportJob({
          principal: targetPrincipal,
          importType,
          fileName: `${importType.toLowerCase()}-dup.csv`,
          fileBuffer: Buffer.from(goodCsv, 'utf8'),
          conflictMode: 'SKIP_EXISTING',
        })
        const dupConfirmed = await confirmImportJob({ principal: targetPrincipal, jobId: dupStaged.jobId, runInBackground: false })
        assert.equal(dupConfirmed?.status, 'COMPLETED')
        assert.equal(dupConfirmed?.createdCount, 0, `${importType} duplicate SKIP_EXISTING must create 0 new rows`)

        // 4. Rollback
        const rb = await rollbackImportJob({ principal: targetPrincipal, jobId: staged.jobId })
        assert.equal(rb.job.status, 'ROLLED_BACK', `${importType} rollback`)
      }
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('validates all 20 report presets & 11 report packages against independent DB counts and parsed XLSX/ZIP/PDF outputs', async () => {
    const { pool, prisma } = createClient()
    const admin = await buildPrincipal(prisma, 'admin@dypsem.attainly.demo')
    try {
      // Independent DB counts
      const [dbSemCount, dbVerifiedAch, dbAllAch, dbFacEduCount] = await Promise.all([
        prisma.studentSemesterRecord.count({ where: { institutionId: instId } }),
        prisma.achievement.count({ where: { institutionId: instId, verificationStatus: 'VERIFIED', awardedAt: { not: null } } }),
        prisma.achievement.count({ where: { institutionId: instId, awardedAt: { not: null } } }),
        prisma.facultyEducation.count({ where: { institutionId: instId } }),
      ])

      const acad = await runStudioReport(admin, 'STUDENT_ACADEMICS', { exportAll: true })
      assert.equal(acad.totalRows, dbSemCount)
      const achVer = await runStudioReport(admin, 'ACHIEVEMENTS', { exportAll: true })
      assert.equal(achVer.totalRows, dbVerifiedAch)
      const achAll = await runStudioReport(admin, 'ACHIEVEMENTS', { verificationStatus: 'ALL', exportAll: true })
      assert.equal(achAll.totalRows, dbAllAch)
      const facRep = await runStudioReport(admin, 'FACULTY_QUALIFICATIONS', { exportAll: true })
      assert.equal(facRep.totalRows, dbFacEduCount)

      // Parse actual XLSX output for STUDENT_ACADEMICS (3,600 rows)
      const xlsxBuf = await buildNativeXlsxBuffer(acad)
      const wb = new ExcelJS.Workbook()
      await wb.xlsx.load(xlsxBuf as never)
      const dataWs = wb.getWorksheet('Report Data')!
      assert.equal(dataWs.rowCount, dbSemCount + 1)

      // All 20 presets execute cleanly
      for (const preset of Object.keys(REPORT_REGISTRY) as ReportEntityType[]) {
        const res = await runStudioReport(admin, preset, { page: 1, pageSize: 25 })
        assert.equal(res.entityType, preset)
        assert.ok(res.columns.length > 0)
      }

      // All 11 report packages produce real parseable PDF/XLSX/ZIP contents
      const richStu = await prisma.user.findUnique({
        where: { institutionId_email: { institutionId: instId, email: 'student.cse.rich@dypsem.attainly.demo' } },
      })
      const richFac = await prisma.user.findUnique({
        where: { institutionId_email: { institutionId: instId, email: 'faculty.cse.rich@dypsem.attainly.demo' } },
      })
      for (const pkgKey of REPORT_PACKAGE_KEYS) {
        const pkg = REPORT_PACKAGES[pkgKey]
        assert.ok(pkg)
        const pkgData = await generateReportPackage(admin, {
          packageKey: pkgKey,
          ...(pkg.scopeType === 'STUDENT' ? { targetUserId: richStu?.id } : {}),
          ...(pkg.scopeType === 'FACULTY' ? { targetUserId: richFac?.id } : {}),
        })
        const pdf = await buildReportPackagePdfBuffer(pkgData)
        assert.equal(pdf.subarray(0, 5).toString('utf8'), '%PDF-')
        const xlsx = await buildReportPackageXlsxBuffer(pkgData)
        const pwb = new ExcelJS.Workbook()
        await pwb.xlsx.load(xlsx as never)
        assert.ok(pwb.worksheets.length >= 2, `${pkgKey} XLSX should have Cover + data sheets`)
        const zip = await buildReportPackageZipBuffer(instId, pkgData)
        const entries = listZipEntryNames(zip)
        assert.ok(entries.some((e) => e.endsWith('.pdf')) && entries.some((e) => e.endsWith('.xlsx')), `${pkgKey} ZIP entries: ${entries.join(',')}`)
      }
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('includes disabled demo login accounts in institutional directories/reports & verifies independent strong credentials', async () => {
    const { pool, prisma } = createClient()
    const admin = await buildPrincipal(prisma, 'admin@dypsem.attainly.demo')
    try {
      const [stuDir, facDir] = await Promise.all([
        listAdminStudentsDirectory({ principal: admin, page: 1, pageSize: 15 }),
        listAdminFacultyDirectory({ principal: admin, page: 1, pageSize: 15 }),
      ])
      assert.equal(stuDir.total, 1200, 'Disabled demo student logins must remain in institutional student directory')
      assert.equal(facDir.total, 90, 'Disabled demo faculty logins must remain in institutional faculty directory')

      const creds = DEFAULT_DEMO_SEED_CONFIG.allowlistedCredentials ?? {}
      const adminUser = await prisma.user.findUnique({
        where: { institutionId_email: { institutionId: instId, email: 'admin@dypsem.attainly.demo' } },
      })
      const stuUser = await prisma.user.findUnique({
        where: { institutionId_email: { institutionId: instId, email: 'student.cse.rich@dypsem.attainly.demo' } },
      })
      assert.ok(adminUser?.passwordHash && stuUser?.passwordHash)
      assert.equal(await compare(creds['admin@dypsem.attainly.demo'], adminUser.passwordHash), true)
      assert.equal(await compare(creds['student.cse.rich@dypsem.attainly.demo'], stuUser.passwordHash), true)
      assert.equal(await compare(creds['student.cse.rich@dypsem.attainly.demo'], adminUser.passwordHash), false, 'Accounts must NOT share passwords')
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('blocks NOT_SCANNED and QUARANTINED documents from direct download and inspection evidence ZIP preflight', async () => {
    const { pool, prisma } = createClient()
    const admin = await buildPrincipal(prisma, 'admin@dypsem.attainly.demo')
    try {
      assert.equal(isDocumentDownloadAllowed('CLEAN'), true)
      assert.equal(isDocumentDownloadAllowed('NOT_SCANNED', true), false)
      assert.equal(isDocumentDownloadAllowed('SCAN_FAILED'), false)
      assert.equal(isDocumentDownloadAllowed('QUARANTINED'), false)

      const insp = await prisma.inspectionCollection.findFirst({ where: { institutionId: instId } })
      assert.ok(insp)
      const preflight = await preflightInspectionExport(admin, insp.id)
      // All 20 seeded docs are NOT_SCANNED (ClamAV absent), so preflight must include 0 unscanned documents!
      assert.equal(preflight.documentCount, 0, 'Unscanned documents must not be included in evidence ZIP preflight')
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })
})
