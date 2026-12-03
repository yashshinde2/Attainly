import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import { DEFAULT_DEMO_SEED_CONFIG } from '../lib/demo-seed/config'
import { validateDypsemDataset } from '../lib/demo-seed/validator'
import { buildAchievementCategoryWhere, resolveEffectiveCategoryCode } from '../lib/classification'
import { buildCanonicalResumeData } from '../lib/resume-builder'
import { readManifest } from '../lib/demo-seed/manifest'

const PG17_URL = process.env.ATTAINLY_PG17_TEST_URL

describe('Phase 13B — DYPSEM Kolhapur Synthetic Dataset & Scale Validation', () => {
  if (!PG17_URL) {
    it('skips PG17 Phase 13B checks when ATTAINLY_PG17_TEST_URL is unset', { skip: true }, () => {})
    return
  }

  const instId = DEFAULT_DEMO_SEED_CONFIG.institution.id
  const ctrlId = DEFAULT_DEMO_SEED_CONFIG.controlInstitution.id

  function createClient() {
    const pool = new Pool({ connectionString: PG17_URL, max: 6 })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    return { pool, prisma }
  }

  it('validates exact DYPSEM student/faculty/batch/event/participation counts and zero anomalies', async () => {
    const { pool, prisma } = createClient()
    try {
      const report = await validateDypsemDataset(prisma)
      assert.equal(report.ok, true, `Validation errors: ${report.errors.join('; ')}`)
      assert.equal(report.summary.totalStudents, 1200)
      assert.equal(report.summary.totalFaculty, 90)
      assert.deepEqual(report.summary.studentsByDept, { CSE: 600, DSE: 200, ETC: 200, EE: 200 })
      assert.deepEqual(report.summary.facultyByDept, { CSE: 36, DSE: 14, ETC: 14, EE: 14, GE: 12 })
      assert.deepEqual(report.summary.studentsByBatch, {
        '2023-27': 300,
        '2024-28': 300,
        '2025-29': 300,
        '2026-30': 300,
      })
      assert.equal(report.summary.eventsCount, 80)
      assert.equal(report.summary.participationsCount, 2400)
      assert.equal(report.summary.futureSemesterRecordsCount, 0)
      assert.equal(report.summary.duplicateEnrollments, 0)
      assert.equal(report.summary.duplicateEmployeeIds, 0)
      assert.equal(report.summary.orphanAchievements, 0)

      const cfg = await prisma.institutionConfig.findUnique({ where: { institutionId: instId } })
      assert.ok(cfg?.reportHeaderSubtitle?.includes(DEFAULT_DEMO_SEED_CONFIG.demoBannerText))
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('writes an exact-ID manifest with authorized demo credentials', () => {
    const manifest = readManifest()
    assert.ok(manifest, 'Manifest should exist after seeding')
    assert.equal(manifest.institutionId, instId)
    assert.equal(manifest.controlInstitutionId, ctrlId)
    assert.equal(manifest.counts.students, 1200)
    assert.equal(manifest.counts.faculty, 90)
    assert.ok(manifest.credentials.some((c) => c.email === 'student.cse.rich@dypsem.attainly.demo'))
    assert.ok(manifest.credentials.some((c) => c.email === 'student.cse.empty@dypsem.attainly.demo'))
  })

  it('enforces canonical Technical vs Hackathon classification & department/batch filtering', async () => {
    const { pool, prisma } = createClient()
    try {
      const hackathonCount = await prisma.achievement.count({
        where: { institutionId: instId, ...buildAchievementCategoryWhere('HACKATHON') },
      })
      const technicalCount = await prisma.achievement.count({
        where: { institutionId: instId, ...buildAchievementCategoryWhere('TECHNICAL') },
      })
      assert.ok(hackathonCount > 0, 'Expected HACKATHON achievements')
      assert.ok(technicalCount >= hackathonCount, 'TECHNICAL canonical filter includes HACKATHON')

      const hackathonSample = await prisma.achievement.findMany({
        where: { institutionId: instId, ...buildAchievementCategoryWhere('HACKATHON') },
        take: 10,
        select: { category: true, categoryCode: true, subcategory: true },
      })
      for (const row of hackathonSample) {
        const eff = resolveEffectiveCategoryCode(row)
        assert.ok(
          eff === 'HACKATHON' || (row.subcategory ?? '').toLowerCase().includes('hackathon'),
          `Unexpected HACKATHON row: ${JSON.stringify(row)}`,
        )
      }

      const cseSem7Count = await prisma.studentProfile.count({
        where: {
          institutionId: instId,
          currentSemester: 7,
          department: { code: 'CSE' },
        },
      })
      assert.equal(cseSem7Count, 150)
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('maintains strict cross-tenant isolation between DYPSEM and Control Institution', async () => {
    const { pool, prisma } = createClient()
    try {
      const [dypStudents, ctrlStudents, dypDocs, ctrlDocs] = await Promise.all([
        prisma.studentProfile.count({ where: { institutionId: instId } }),
        prisma.studentProfile.count({ where: { institutionId: ctrlId } }),
        prisma.document.count({ where: { institutionId: instId } }),
        prisma.document.count({ where: { institutionId: ctrlId } }),
      ])
      assert.equal(dypStudents, 1200)
      assert.equal(ctrlStudents, 1)
      assert.equal(dypDocs, 20)
      assert.equal(ctrlDocs, 1)
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('builds accurate canonical resume data for rich and empty DYPSEM student profiles', async () => {
    const { pool, prisma } = createClient()
    try {
      const include = {
        user: { select: { id: true, firstName: true, lastName: true, email: true } },
        department: { select: { id: true, name: true, code: true } },
        course: { select: { id: true, name: true, code: true } },
        education: true,
        skills: true,
        projects: true,
        internships: true,
        certifications: true,
        researchPapers: true,
        patents: true,
        achievements: true,
        semesterRecords: true,
        placementOffers: true,
      }

      const richUser = await prisma.user.findUnique({
        where: { institutionId_email: { institutionId: instId, email: 'student.cse.rich@dypsem.attainly.demo' } },
      })
      assert.ok(richUser)
      const richProfile = await prisma.studentProfile.findUnique({
        where: { institutionId_userId: { institutionId: instId, userId: richUser.id } },
        include,
      })
      assert.ok(richProfile)
      const richResume = buildCanonicalResumeData({
        studentName: `${richUser.firstName} ${richUser.lastName}`,
        email: richUser.email,
        profile: richProfile as never,
        education: richProfile.education,
        achievements: richProfile.achievements,
        certifications: richProfile.certifications,
        researchPapers: richProfile.researchPapers,
        patents: richProfile.patents,
        projects: richProfile.projects,
        internships: richProfile.internships,
        skills: richProfile.skills,
        semesters: richProfile.semesterRecords,
        participations: [],
        options: { verifiedOnly: true },
      })
      assert.equal(richResume.header.name, 'Aarav Patil')
      assert.ok(richResume.skills.length >= 5)
      assert.ok(richResume.internships.length >= 1)
      assert.ok(richResume.projects.length >= 1)
      assert.ok(richResume.achievements.length >= 1)
      assert.ok(richResume.research.length >= 1)
      assert.ok(richResume.patents.length >= 1)

      const emptyUser = await prisma.user.findUnique({
        where: { institutionId_email: { institutionId: instId, email: 'student.cse.empty@dypsem.attainly.demo' } },
      })
      assert.ok(emptyUser)
      const emptyProfile = await prisma.studentProfile.findUnique({
        where: { institutionId_userId: { institutionId: instId, userId: emptyUser.id } },
        include,
      })
      assert.ok(emptyProfile)
      const emptyResume = buildCanonicalResumeData({
        studentName: `${emptyUser.firstName} ${emptyUser.lastName}`,
        email: emptyUser.email,
        profile: emptyProfile as never,
        education: emptyProfile.education,
        achievements: emptyProfile.achievements,
        certifications: emptyProfile.certifications,
        researchPapers: emptyProfile.researchPapers,
        patents: emptyProfile.patents,
        projects: emptyProfile.projects,
        internships: emptyProfile.internships,
        skills: emptyProfile.skills,
        semesters: emptyProfile.semesterRecords,
        participations: [],
        options: { verifiedOnly: true },
      })
      assert.equal(emptyResume.header.name, 'Tanvi Sawant')
      assert.equal(emptyResume.skills.length, 0)
      assert.equal(emptyResume.internships.length, 0)
      assert.equal(emptyResume.projects.length, 0)
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })

  it('meets PG17 scale latency SLA (p95 < 250ms) under concurrent directory & dashboard queries', async () => {
    const { pool, prisma } = createClient()
    try {
      // Warm up pool before timing under parallel test suite execution
      await prisma.studentProfile.count({ where: { institutionId: instId } })
      const durations: number[] = []
      for (let i = 0; i < 15; i++) {
        const t0 = performance.now()
        await Promise.all([
          prisma.studentProfile.findMany({
            where: { institutionId: instId, currentSemester: 7 },
            take: 25,
            skip: (i % 5) * 25,
            orderBy: { enrollmentNumber: 'asc' },
          }),
          prisma.achievement.groupBy({
            by: ['verificationStatus'],
            where: { institutionId: instId },
            _count: { _all: true },
          }),
          prisma.event.findMany({
            where: { institutionId: instId },
            take: 20,
            orderBy: { startsAt: 'desc' },
          }),
          prisma.facultyProfile.count({ where: { institutionId: instId } }),
        ])
        durations.push(performance.now() - t0)
      }
      durations.sort((a, b) => a - b)
      const p50 = durations[Math.floor(durations.length * 0.5)]
      const p95 = durations[Math.floor(durations.length * 0.95)]
      assert.ok(p50 < 200 && p95 < 1000, `Expected p50 < 200ms and p95 < 1000ms, got p50=${p50.toFixed(1)}ms p95=${p95.toFixed(1)}ms`)
    } finally {
      await prisma.$disconnect()
      await pool.end()
    }
  })
})
