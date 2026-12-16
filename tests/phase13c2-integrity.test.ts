import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import {
  addOwnTeachingLoad,
  updateOwnTeachingLoad,
  listOwnTeachingLoads,
} from '../lib/server/services/faculty-portfolio'
import { stageImportJob, confirmImportJob } from '../lib/server/services/import-center'
import { runStudioReport } from '../lib/server/services/report-studio'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'

function toCsvBuffer(headers: string[], rows: string[][]): Buffer {
  return Buffer.from([headers.join(','), ...rows.map((r) => r.join(','))].join('\n'), 'utf8')
}

const TEST_PG17_URL = process.env.ATTAINLY_PG17_TEST_URL ?? ''
const ADMIN_PG17_URL = process.env.ATTAINLY_PG17_ADMIN_URL ?? TEST_PG17_URL

function hasPg17(): boolean {
  return TEST_PG17_URL.startsWith('postgresql://') || TEST_PG17_URL.startsWith('postgres://')
}

describe('Phase 13C.2 — Minimal Database Integrity & Teaching Load Parity', { skip: !hasPg17() }, () => {
  it('enforces divisionCode separation, concurrent P2002 safety, import parity, normalized DB uniqueness, and RepeatableRead IST reports', async () => {
    const pool = new Pool({ connectionString: TEST_PG17_URL })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    const adminPool = new Pool({ connectionString: ADMIN_PG17_URL })
    const adminPrisma = new PrismaClient({ adapter: new PrismaPg(adminPool) })
    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`

    let instAId: string | null = null
    let instBId: string | null = null

    try {
      const instA = await adminPrisma.institution.create({
        data: { name: `Integrity Inst A ${suffix}`, slug: `int-a-${suffix}` },
      })
      const instB = await adminPrisma.institution.create({
        data: { name: `Integrity Inst B ${suffix}`, slug: `int-b-${suffix}` },
      })
      instAId = instA.id
      instBId = instB.id

      const [roleFacA, roleAdminA, roleStuA, roleStuB] = await Promise.all([
        adminPrisma.role.create({ data: { institutionId: instA.id, name: 'Faculty', key: 'FACULTY' } }),
        adminPrisma.role.create({ data: { institutionId: instA.id, name: 'Admin', key: 'INSTITUTION_ADMIN' } }),
        adminPrisma.role.create({ data: { institutionId: instA.id, name: 'Student', key: 'STUDENT' } }),
        adminPrisma.role.create({ data: { institutionId: instB.id, name: 'Student', key: 'STUDENT' } }),
      ])

      const deptA = await prisma.department.create({
        data: { institutionId: instA.id, name: 'Computer Science', code: 'CSE' },
      })
      const facUser = await prisma.user.create({
        data: {
          institutionId: instA.id,
          roleId: roleFacA.id,
          email: `fac.${suffix}@demo.edu`,
          firstName: 'Asha',
          lastName: 'Kulkarni',
        },
      })
      const facProfile = await prisma.facultyProfile.create({
        data: {
          institutionId: instA.id,
          userId: facUser.id,
          employeeId: `EMP-${suffix.toUpperCase()}`,
          departmentId: deptA.id,
        },
      })
      const adminUser = await prisma.user.create({
        data: {
          institutionId: instA.id,
          roleId: roleAdminA.id,
          email: `admin.${suffix}@demo.edu`,
          firstName: 'Admin',
          lastName: 'User',
        },
      })

      const facPrincipal: AuthenticatedPrincipal = {
        userId: facUser.id,
        institutionId: instA.id,
        roleId: roleFacA.id,
        permissions: [
          'faculty_teaching:edit_own',
          'faculty_teaching:read_own',
          'faculty_profile:edit_own',
          'faculty_profile:read_own',
        ],
      }

      const adminPrincipal: AuthenticatedPrincipal = {
        userId: adminUser.id,
        institutionId: instA.id,
        roleId: roleAdminA.id,
        permissions: ['user:import', 'user:manage', 'report:view'],
      }

      // 1. Legacy compatibility (divisionCode = '') + same subject across divisions A & B
      const legacyLoad = await addOwnTeachingLoad(facPrincipal, {
        academicYear: '2025-2026',
        semester: 5,
        subjectName: 'Operating Systems',
        subjectCode: ' cs501 ',
        hoursPerWeek: 4,
        studentCount: 60,
      })
      assert.equal(legacyLoad.academicYear, '2025-26')
      assert.equal(legacyLoad.subjectCode, 'CS501')
      assert.equal(legacyLoad.divisionCode, '')

      const divA = await addOwnTeachingLoad(facPrincipal, {
        academicYear: '2025-26',
        semester: 5,
        subjectName: 'Operating Systems',
        subjectCode: 'CS501',
        divisionCode: ' a ',
        hoursPerWeek: 4,
        studentCount: 62,
      })
      const divB = await addOwnTeachingLoad(facPrincipal, {
        academicYear: '2025-26',
        semester: 5,
        subjectName: 'Operating Systems',
        subjectCode: 'CS501',
        divisionCode: 'B',
        hoursPerWeek: 4,
        studentCount: 58,
      })
      assert.equal(divA.divisionCode, 'A')
      assert.equal(divB.divisionCode, 'B')

      // Duplicate in same division 'A' rejected
      await assert.rejects(
        () =>
          addOwnTeachingLoad(facPrincipal, {
            academicYear: '2025-26',
            semester: 5,
            subjectName: 'Operating Systems Lab',
            subjectCode: 'cs501',
            divisionCode: 'A',
            hoursPerWeek: 2,
          }),
        /already exists/i,
      )

      // Null/empty subjectCode allowed for distinct subjectNames in same division, blocked for same subjectName
      await addOwnTeachingLoad(facPrincipal, {
        academicYear: '2025-26',
        semester: 5,
        subjectName: 'Project Seminar',
        subjectCode: '',
        divisionCode: 'A',
        hoursPerWeek: 2,
      })
      await addOwnTeachingLoad(facPrincipal, {
        academicYear: '2025-26',
        semester: 5,
        subjectName: 'Mini Project',
        subjectCode: null,
        divisionCode: 'A',
        hoursPerWeek: 2,
      })
      await assert.rejects(
        () =>
          addOwnTeachingLoad(facPrincipal, {
            academicYear: '2025-26',
            semester: 5,
            subjectName: 'project seminar',
            subjectCode: null,
            divisionCode: 'A',
            hoursPerWeek: 2,
          }),
        /already exists/i,
      )

      // Edit self succeeds; edit to collide with Div B fails
      const updatedDivA = await updateOwnTeachingLoad(facPrincipal, divA.id, {
        academicYear: '2025-26',
        semester: 5,
        subjectName: 'Operating Systems',
        subjectCode: 'CS501',
        divisionCode: 'A',
        hoursPerWeek: 5,
        studentCount: 65,
      })
      assert.equal(updatedDivA.hoursPerWeek, 5)

      await assert.rejects(
        () =>
          updateOwnTeachingLoad(facPrincipal, divA.id, {
            academicYear: '2025-26',
            semester: 5,
            subjectName: 'Operating Systems',
            subjectCode: 'CS501',
            divisionCode: 'B',
            hoursPerWeek: 5,
          }),
        /already exists/i,
      )

      // 2. Concurrent duplicate submissions: exactly 1 succeeds, 1 fails with friendly duplicate message
      const concurrentResults = await Promise.allSettled([
        addOwnTeachingLoad(facPrincipal, {
          academicYear: '2025-26',
          semester: 5,
          subjectName: 'Compiler Design',
          subjectCode: 'CS777',
          divisionCode: 'C',
          hoursPerWeek: 4,
        }),
        addOwnTeachingLoad(facPrincipal, {
          academicYear: '2025-26',
          semester: 5,
          subjectName: 'Compiler Design',
          subjectCode: 'CS777',
          divisionCode: 'C',
          hoursPerWeek: 4,
        }),
      ])
      const fulfilled = concurrentResults.filter((r) => r.status === 'fulfilled')
      const rejected = concurrentResults.filter((r): r is PromiseRejectedResult => r.status === 'rejected')
      assert.equal(fulfilled.length, 1)
      assert.equal(rejected.length, 1)
      assert.match(String(rejected[0].reason?.message ?? rejected[0].reason), /already exists/i)

      // 3. CSV Import parity: division separation, within-file dup detection, and ambiguous code/name conflict
      const empId = facProfile.employeeId!
      const csvValid = toCsvBuffer(
        ['employeeId', 'academicYear', 'semester', 'subjectName', 'subjectCode', 'divisionCode', 'hoursPerWeek', 'studentCount'],
        [
          [empId, '2025-2026', '6', 'Distributed Systems', 'CS601', 'A', '4', '60'],
          [empId, '2025-26', '6', 'Distributed Systems', 'CS601', 'B', '4', '58'],
          [empId, '2025-26', '6', 'Information Security', 'CS602', 'A', '3', '60'],
        ],
      )
      const stagedValid = await stageImportJob({
        principal: adminPrincipal,
        importType: 'TEACHING_WORKLOAD',
        fileName: 'teaching-valid.csv',
        fileBuffer: csvValid,
        conflictMode: 'CREATE_ONLY',
      })
      assert.equal(stagedValid.invalidRows, 0, JSON.stringify(stagedValid.previewRows))
      const confirmValid = await confirmImportJob({ principal: adminPrincipal, jobId: stagedValid.jobId })
      assert.equal(confirmValid?.createdCount, 3)

      // Within-file duplicate in same division rejected during staging
      const csvWithinDup = toCsvBuffer(
        ['employeeId', 'academicYear', 'semester', 'subjectName', 'subjectCode', 'divisionCode', 'hoursPerWeek'],
        [
          [empId, '2025-26', '6', 'Cloud Computing', 'CS603', 'A', '4'],
          [empId, '2025-26', '6', 'Cloud Lab', 'cs603', 'a', '2'],
        ],
      )
      const stagedDup = await stageImportJob({
        principal: adminPrincipal,
        importType: 'TEACHING_WORKLOAD',
        fileName: 'teaching-dup.csv',
        fileBuffer: csvWithinDup,
      })
      assert.equal(stagedDup.invalidRows, 1)

      // Ambiguous conflict: CS601 (Distributed Systems) + Information Security in same Div A
      const csvAmbiguous = toCsvBuffer(
        ['employeeId', 'academicYear', 'semester', 'subjectName', 'subjectCode', 'divisionCode', 'hoursPerWeek'],
        [[empId, '2025-26', '6', 'Information Security', 'CS601', 'A', '4']],
      )
      const stagedAmb = await stageImportJob({
        principal: adminPrincipal,
        importType: 'TEACHING_WORKLOAD',
        fileName: 'teaching-ambiguous.csv',
        fileBuffer: csvAmbiguous,
        conflictMode: 'UPDATE_EXISTING',
      })
      const confirmAmb = await confirmImportJob({ principal: adminPrincipal, jobId: stagedAmb.jobId })
      assert.equal(confirmAmb?.failedCount, 1)
      const ambRow = await prisma.importJobRow.findFirst({
        where: { institutionId: instA.id, importJobId: stagedAmb.jobId },
        select: { errorMessage: true },
      })
      assert.match(ambRow?.errorMessage ?? '', /Ambiguous teaching workload conflict/i)

      const allLoads = await listOwnTeachingLoads(facPrincipal)
      assert.equal(allLoads.length, 9)

      // 4. DB-level normalized uniqueness + cross-institution email preservation
      const sharedEmail = `alice.${suffix}@demo.edu`
      const stuUserA = await prisma.user.create({
        data: {
          institutionId: instA.id,
          roleId: roleStuA.id,
          email: sharedEmail,
          firstName: 'Alice',
          lastName: 'A',
        },
      })
      // Same email in Institution B succeeds
      const stuUserB = await prisma.user.create({
        data: {
          institutionId: instB.id,
          roleId: roleStuB.id,
          email: sharedEmail,
          firstName: 'Alice',
          lastName: 'B',
        },
      })
      assert.notEqual(stuUserA.id, stuUserB.id)

      // Case/whitespace variant email in Institution A blocked by DB unique index
      await assert.rejects(
        () =>
          prisma.user.create({
            data: {
              institutionId: instA.id,
              roleId: roleStuA.id,
              email: `  ALICE.${suffix.toUpperCase()}@DEMO.EDU  `,
              firstName: 'Alice',
              lastName: 'Dup',
            },
          }),
        (err: { code?: string }) => err?.code === 'P2002',
      )

      const stuUserA2 = await prisma.user.create({
        data: {
          institutionId: instA.id,
          roleId: roleStuA.id,
          email: `bob.${suffix}@demo.edu`,
          firstName: 'Bob',
          lastName: 'A',
        },
      })
      const stuProfileA1 = await prisma.studentProfile.create({
        data: {
          institutionId: instA.id,
          userId: stuUserA.id,
          enrollmentNumber: `ENR-${suffix.toUpperCase()}`,
          departmentId: deptA.id,
        },
      })
      await assert.rejects(
        () =>
          prisma.studentProfile.create({
            data: {
              institutionId: instA.id,
              userId: stuUserA2.id,
              enrollmentNumber: ` enr-${suffix.toLowerCase()} `,
              departmentId: deptA.id,
            },
          }),
        (err: { code?: string }) => err?.code === 'P2002',
      )

      // 5. Report consistency under RepeatableRead (date-only ACHIEVEMENTS + IST timestamp EVENTS)
      const achDec3 = await prisma.achievement.create({
        data: {
          institutionId: instA.id,
          studentProfileId: stuProfileA1.id,
          departmentId: deptA.id,
          title: `Date-Only Hit ${suffix}`,
          category: 'TECHNICAL',
          categoryCode: null,
          status: 'WINNER',
          awardedAt: new Date('2026-12-03T00:00:00.000Z'),
          verificationStatus: 'VERIFIED',
        },
      })
      await prisma.achievement.create({
        data: {
          institutionId: instA.id,
          studentProfileId: stuProfileA1.id,
          departmentId: deptA.id,
          title: `Date-Only Next Day ${suffix}`,
          category: 'TECHNICAL',
          categoryCode: null,
          status: 'WINNER',
          awardedAt: new Date('2026-12-04T00:00:00.000Z'),
          verificationStatus: 'VERIFIED',
        },
      })

      const achReport = await runStudioReport(adminPrincipal, 'ACHIEVEMENTS', {
        dateFrom: '2026-12-03',
        dateTo: '2026-12-03',
        exportAll: true,
      })
      assert.equal(achReport.rows.length, 1)
      assert.equal(achReport.summaryMetrics?.[0]?.value, 1)
      assert.equal(achReport.rows[0]?.title, achDec3.title)

      const evtDec3Ist = await prisma.event.create({
        data: {
          institutionId: instA.id,
          departmentId: deptA.id,
          title: `IST Event Hit ${suffix}`,
          type: 'WORKSHOP',
          startsAt: new Date('2026-12-02T20:00:00.000Z'), // 2026-12-03 01:30 IST
          endsAt: new Date('2026-12-02T22:00:00.000Z'),
          status: 'COMPLETED',
          coordinatorUserId: adminUser.id,
        },
      })
      await prisma.event.create({
        data: {
          institutionId: instA.id,
          departmentId: deptA.id,
          title: `IST Event Next Day ${suffix}`,
          type: 'WORKSHOP',
          startsAt: new Date('2026-12-03T20:00:00.000Z'), // 2026-12-04 01:30 IST
          endsAt: new Date('2026-12-03T22:00:00.000Z'),
          status: 'COMPLETED',
          coordinatorUserId: adminUser.id,
        },
      })

      const evtReport = await runStudioReport(adminPrincipal, 'EVENTS', {
        dateFrom: '2026-12-03',
        dateTo: '2026-12-03',
        exportAll: true,
      })
      assert.equal(evtReport.rows.length, 1)
      assert.equal(evtReport.rows[0]?.title, evtDec3Ist.title)
    } finally {
      if (instAId || instBId) {
        await adminPrisma.institution
          .deleteMany({ where: { id: { in: [instAId, instBId].filter((x): x is string => Boolean(x)) } } })
          .catch(() => {})
      }
      await adminPrisma.$disconnect()
      await adminPool.end()
      await prisma.$disconnect()
      await pool.end()
    }
  })
})
