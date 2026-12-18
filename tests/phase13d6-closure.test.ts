import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import { prisma } from '../lib/server/db'
import { setVerificationStatus } from '../lib/server/services/verification'
import { addOwnAchievement } from '../lib/server/services/student-achievements'
import { PrismaStudentAchievementRepository } from '../lib/server/repositories/student-achievement-repository'
import { buildReportPackageXlsxBuffer, buildReportPackagePdfBuffer } from '../lib/server/services/report-package-renderers'
import type { GeneratedReportPackage } from '../lib/server/services/report-packages'

describe('Phase 13D.6 — Events Relational >200, Concurrency, and Export Content Verification', () => {
  it('13D.6A.2: Relational eventEntries filter returns participants beyond 200 (250 participants)', async () => {
    const inst = await prisma.institution.findFirst({ where: { slug: { contains: 'dypsem' } } })
    assert.ok(inst)
    const dept = await prisma.department.findFirst({ where: { institutionId: inst.id } })
    assert.ok(dept)
    const students = await prisma.user.findMany({
      where: { institutionId: inst.id, isActive: false, role: { key: 'STUDENT' } },
      select: { id: true },
      take: 250,
    })
    assert.ok(
      students.length >= 246,
      `Fixture prerequisite failed: expected >= 246 inactive DYPSEM students, found ${students.length}`,
    )

    const adminUrl = process.env.ATTAINLY_PG17_ADMIN_URL || process.env.DIRECT_URL || process.env.DATABASE_URL!
    const adminPool = new Pool({ connectionString: adminUrl, max: 1 })
    const adminPrisma = new PrismaClient({ adapter: new PrismaPg(adminPool) })

    // Create disposable event with 250 participants using admin fixture connection
    const evt = await adminPrisma.event.create({
      data: {
        institutionId: inst.id,
        departmentId: dept.id,
        title: `13D6 Scale Event ${Date.now()}`,
        type: 'TECHNICAL',
        status: 'PUBLISHED',
        startsAt: new Date('2026-11-01T10:00:00Z'),
        endsAt: new Date('2026-11-01T16:00:00Z'),
      },
    })
    try {
      await adminPrisma.eventParticipation.createMany({
        data: students.map((s) => ({
          institutionId: inst.id,
          eventId: evt.id,
          userId: s.id,
          role: 'PARTICIPANT',
          registrationStatus: 'REGISTERED',
        })),
      })

      const targetUserId = students[245].id
      const found = await prisma.user.findMany({
        where: {
          institutionId: inst.id,
          eventEntries: { some: { institutionId: inst.id, eventId: evt.id } },
          id: targetUserId,
        },
        select: { id: true },
      })
      assert.equal(found.length, 1, 'Participant #246 must be found via relational eventEntries filter')
    } finally {
      await adminPrisma.eventParticipation.deleteMany({ where: { institutionId: inst.id, eventId: evt.id } })
      await adminPrisma.event.delete({ where: { institutionId_id: { institutionId: inst.id, id: evt.id } } })
      await adminPrisma.$disconnect()
      await adminPool.end()
    }
  })

  it('13D.6C: Concurrent verification decisions allow only one winner and reject stale version', async () => {
    const inst = await prisma.institution.findFirst({ where: { slug: { contains: 'dypsem' } } })
    assert.ok(inst)
    const student = await prisma.user.findUnique({
      where: { institutionId_email: { institutionId: inst.id, email: 'student.cse.rich@dypsem.attainly.demo' } },
      include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
    })
    const admin = await prisma.user.findUnique({
      where: { institutionId_email: { institutionId: inst.id, email: 'admin@dypsem.attainly.demo' } },
      include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
    })
    const coord = await prisma.user.findUnique({
      where: { institutionId_email: { institutionId: inst.id, email: 'coordinator.cse@dypsem.attainly.demo' } },
      include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
    })
    assert.ok(student && admin && coord)

    const stuPrincipal = {
      userId: student.id,
      institutionId: inst.id,
      roleId: student.roleId,
      permissions: student.role.rolePermissions.map((rp) => rp.permission.key),
    }
    const adminPrincipal = {
      userId: admin.id,
      institutionId: inst.id,
      roleId: admin.roleId,
      permissions: admin.role.rolePermissions.map((rp) => rp.permission.key),
    }
    const coordPrincipal = {
      userId: coord.id,
      institutionId: inst.id,
      roleId: coord.roleId,
      permissions: coord.role.rolePermissions.map((rp) => rp.permission.key),
    }

    const repo = new PrismaStudentAchievementRepository()
    const created = await addOwnAchievement({
      principal: stuPrincipal,
      repository: repo,
      data: {
        title: `13D6 Concurrent Review ${Date.now()}`,
        category: 'TECHNICAL',
        categoryCode: 'HACKATHON',
        status: 'WINNER',
        level: 'NATIONAL',
        awardedAt: '2026-10-12',
        organizer: 'DYPSEM',
      },
    })

    const settled = await Promise.allSettled([
      setVerificationStatus({
        principal: adminPrincipal,
        data: { itemType: 'ACHIEVEMENT', itemId: created.id, status: 'VERIFIED', expectedVersion: created.version },
      }),
      setVerificationStatus({
        principal: coordPrincipal,
        data: { itemType: 'ACHIEVEMENT', itemId: created.id, status: 'VERIFIED', expectedVersion: created.version },
      }),
    ])
    const fulfilled = settled.filter((r) => r.status === 'fulfilled')
    const rejected = settled.filter((r) => r.status === 'rejected')
    assert.equal(fulfilled.length, 1, 'Exactly one concurrent reviewer must succeed')
    assert.equal(rejected.length, 1, 'Second concurrent reviewer must fail on stale version')
  })

  it('13D.6B: Rendered PDF and XLSX report packages contain valid binary headers and expected rows', async () => {
    const sampleData: GeneratedReportPackage = {
      snapshotId: 'snap-13d6-001',
      packageKey: 'DEPARTMENT_ANNUAL_REPORT',
      title: '13D6 Verification Package',
      institutionName: 'D. Y. Patil School of Engineering and Management',
      reportHeaderTitle: 'Academic Affairs',
      reportHeaderSubtitle: 'Institutional Dossier',
      targetLabel: 'Computer Science & Engineering',
      metadata: {
        reportingPeriod: '2025-26',
        appliedFilters: { includeUnverified: 'false' },
        countingUnits: ['Verified records'],
        verificationScope: 'VERIFIED',
        exactnessNote: 'Exact counts.',
        excludedMissingDateCount: 0,
        truncationWarnings: [],
        generatedAt: '2026-12-18T10:00:00.000Z',
        snapshotId: 'snap-13d6-001',
        disclaimer: 'Synthetic test package.',
      },
      sections: [
        {
          id: 'achievements',
          title: 'Student Achievements',
          countingUnit: 'Verified records',
          verificationScope: 'VERIFIED',
          excludedMissingDateCount: 0,
          summaryMetrics: [{ label: 'Total', value: 1 }],
          totalRows: 1,
          columns: [
            { key: 'title', label: 'Title' },
            { key: 'category', label: 'Category' },
          ],
          rows: [{ title: 'Smart India Hackathon', category: 'HACKATHON' }],
        },
      ],
      evidenceVersions: [],
      evidencePaths: [],
    }

    const pdfBuf = await buildReportPackagePdfBuffer(sampleData)
    assert.ok(pdfBuf.subarray(0, 5).toString('utf8') === '%PDF-', 'PDF must start with %PDF-')
    assert.ok(pdfBuf.length > 500)

    const xlsxBuf = await buildReportPackageXlsxBuffer(sampleData)
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(xlsxBuf as never)
    const sheetNames = wb.worksheets.map((ws) => ws.name)
    assert.ok(sheetNames.length >= 2, 'XLSX workbook must contain Cover + Section sheets')
    const jsonText = wb.worksheets.map((ws) => ws.getSheetValues()).flat(2).join(' ')
    assert.ok(jsonText.includes('Smart India Hackathon'), 'XLSX must contain actual row data')
  })
})
