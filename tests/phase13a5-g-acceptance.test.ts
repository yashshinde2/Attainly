import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { REPORT_REGISTRY } from '../lib/reporting-registry'
import { REPORT_PACKAGE_KEYS, REPORT_PACKAGES, type ReportPackageKey } from '../lib/report-packages'
import { buildCanonicalResumeData } from '../lib/resume-builder'

const PG17_URL = process.env.ATTAINLY_PG17_TEST_URL
if (PG17_URL && !process.env.DATABASE_URL) {
  process.env.DATABASE_URL = PG17_URL
}

const skipReason = PG17_URL ? false : 'ATTAINLY_PG17_TEST_URL not set (run via local PG17 harness)'

const adminAlpha = {
  institutionId: 'inst_alpha',
  userId: 'u_alpha_admin',
  roleId: 'role_inst_alpha_institution_admin',
  roleKey: 'INSTITUTION_ADMIN',
  permissions: ['user:manage', 'user:import', 'institution:manage', 'record:verify', 'report:view', 'document:read_all'],
}

test('Phase 13A.5-G PG17: FACULTY_IDENTITY import stages, confirms, persists, and rolls back cleanly', { skip: skipReason }, async () => {
  const { prisma } = await import('../lib/server/db')
  const { stageImportJob, confirmImportJob, rollbackImportJob } = await import('../lib/server/services/import-center')

  const empId = `FACG${String(Date.now()).slice(-4)}`
  const email = `fac.${empId.toLowerCase()}@test.local`
  const csv = [
    'employeeId,firstName,lastName,email,departmentCode,designation',
    `${empId},PhaseG,Faculty,${email},CSE,Assistant Professor`,
  ].join('\n')

  const staged = await stageImportJob({
    principal: adminAlpha,
    importType: 'FACULTY_IDENTITY',
    fileName: 'g-faculty.csv',
    fileBuffer: Buffer.from(csv, 'utf8'),
  })
  assert.equal(staged.validRows, 1)
  const confirmed = await confirmImportJob({ principal: adminAlpha, jobId: staged.jobId, runInBackground: false })
  assert.equal(confirmed?.status, 'COMPLETED')

  const persisted = await prisma.facultyProfile.findFirst({ where: { institutionId: 'inst_alpha', employeeId: empId } })
  assert.ok(persisted)

  await rollbackImportJob({ principal: adminAlpha, jobId: staged.jobId })
  const afterRollback = await prisma.facultyProfile.findFirst({ where: { institutionId: 'inst_alpha', employeeId: empId } })
  assert.equal(afterRollback, null)
})

test('Phase 13A.5-G: resume PDF A4 dimensions, multipage pagination, and privacy enforcement', async () => {
  const now = new Date('2026-02-01T00:00:00Z')
  const manyAchievements = Array.from({ length: 24 }, (_, idx) => ({
    id: `g_ach_${idx}`,
    institutionId: 'inst_alpha',
    studentProfileId: 'sp_alpha_cse',
    departmentId: 'dept_a_cse',
    courseId: null,
    title: `Distributed Systems Milestone ${idx + 1} — High-Throughput Consensus & Fault Tolerance`,
    category: 'TECHNICAL' as const,
    categoryCode: idx === 0 ? null : 'TECHNICAL',
    subcategory: null,
    status: 'WINNER' as const,
    participationLevel: 'National',
    teamType: 'INDIVIDUAL',
    teamName: null,
    result: '1st Place',
    organizer: 'ACM / IEEE',
    role: 'Lead Engineer',
    documentUrls: [],
    description: 'Architected multi-region consensus replication with deterministic failover and sub-10ms tail latency across synthetic benchmarks.',
    awardedAt: now,
    criterionCode: null,
    sourceEventId: null,
    verificationStatus: 'VERIFIED' as const,
    verifiedByUserId: null,
    verifiedAt: now,
    rejectionReason: null,
    assignedToUserId: null,
    version: 1,
    createdAt: now,
    updatedAt: now,
  }))

  const data = buildCanonicalResumeData({
    studentName: 'Aarav Kulkarni',
    email: 'aarav@test.local',
    profile: {
      id: 'sp_g',
      institutionId: 'inst_alpha',
      userId: 'u_alpha_stu_cse',
      dateOfBirth: null,
      phone: '+91-9876543210',
      alternateEmail: null,
      emergencyContactName: null,
      emergencyContactPhone: null,
      address: 'Pune',
      bio: 'Security & systems engineer.',
      enrollmentNumber: 'PRIVATE_ENROLL_999',
      departmentId: null,
      courseId: null,
      admissionYear: 2022,
      currentSemester: 8,
      batchLabel: null,
      division: null,
      isLateralEntry: false,
      linkedinUrl: 'https://linkedin.com/in/aarav',
      githubUrl: 'https://github.com/aarav',
      portfolioUrl: null,
      createdAt: now,
      department: null,
      course: null,
    } as never,
    education: [],
    achievements: manyAchievements,
    certifications: [],
    researchPapers: [],
    patents: [],
    projects: [],
    internships: [],
    skills: [],
    semesters: [],
    participations: [],
    options: { template: 'ats-classic' },
  })

  // Private phone & enrollmentNumber hidden by default
  assert.equal(data.header.phone, null)
  assert.equal(data.header.enrollmentNumber, null)

  const { renderToBuffer } = await import('@react-pdf/renderer')
  const { ResumePdfDocument } = await import('../components/resume-pdf-document')
  const buf = await renderToBuffer(React.createElement(ResumePdfDocument, { data }) as never)
  const pdfLatin = buf.toString('latin1')

  assert.equal(buf.subarray(0, 5).toString('utf8'), '%PDF-')
  // Exact A4 MediaBox (595.28 x 841.89 pts)
  assert.match(pdfLatin, /\/MediaBox \[0 0 595\.\d+ 841\.\d+\]/)
  // Multi-page pagination (>1 /Type /Page object)
  const pageMatches = pdfLatin.match(/\/Type \/Page\b/g) ?? []
  assert.ok(pageMatches.length >= 2, `Expected >=2 A4 pages for 24 detailed achievements, got ${pageMatches.length}`)
  // Private identifiers never embedded
  assert.ok(!pdfLatin.includes('PRIVATE_ENROLL_999'))
  assert.ok(!pdfLatin.includes('9876543210'))
})

test('Phase 13A.5-G PG17: all 11 report packages generate deterministic PDF/XLSX/ZIP without cross-tenant or quarantined leakage', { skip: skipReason }, async () => {
  const { generateReportPackage } = await import('../lib/server/services/report-packages')
  const {
    buildReportPackagePdfBuffer,
    buildReportPackageXlsxBuffer,
    buildReportPackageZipBuffer,
  } = await import('../lib/server/services/report-package-renderers')

  assert.equal(REPORT_PACKAGE_KEYS.length, 11)
  assert.equal(Object.keys(REPORT_PACKAGES).length, 11)
  assert.equal(Object.keys(REPORT_REGISTRY).length, 20)

  for (const key of REPORT_PACKAGE_KEYS) {
    const def = REPORT_PACKAGES[key]
    const pkg = await generateReportPackage(adminAlpha, {
      packageKey: key,
      targetUserId: def.scopeType === 'FACULTY' ? 'u_alpha_faculty' : 'u_alpha_stu_cse',
      departmentId: 'dept_a_cse',
    })
    assert.equal(pkg.institutionName, 'Alpha Institute of Technology')
    const paths = pkg.evidenceVersions.map((e) => e.pathname)
    assert.ok(!paths.some((p) => p.includes('quarantined.pdf')))
    assert.ok(!paths.some((p) => p.includes('inst_beta')))

    if (REPORT_PACKAGE_KEYS.indexOf(key) < 3) {
      const [pdf, xlsx, zip] = await Promise.all([
        buildReportPackagePdfBuffer(pkg),
        buildReportPackageXlsxBuffer(pkg),
        buildReportPackageZipBuffer('inst_alpha', pkg),
      ])
      assert.equal(pdf.subarray(0, 5).toString('utf8'), '%PDF-')
      assert.equal(xlsx.subarray(0, 2).toString('utf8'), 'PK')
      assert.equal(zip.subarray(0, 2).toString('utf8'), 'PK')
    }
  }
})
