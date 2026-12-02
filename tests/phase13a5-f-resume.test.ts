import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { buildCanonicalResumeData, sanitizeResumeUrl } from '../lib/resume-builder'

test('Phase 13A.5-F: sanitizeResumeUrl allows only http/https and blocks dangerous schemes', () => {
  assert.equal(sanitizeResumeUrl('https://github.com/student'), 'https://github.com/student')
  assert.equal(sanitizeResumeUrl('http://portfolio.example.com'), 'http://portfolio.example.com/')
  assert.equal(sanitizeResumeUrl('javascript:alert(1)'), null)
  assert.equal(sanitizeResumeUrl('data:text/html,<script>alert(1)</script>'), null)
  assert.equal(sanitizeResumeUrl('not-a-url'), null)
})

test('Phase 13A.5-F: empty profile omits empty sections and hides private identifiers by default', () => {
  const data = buildCanonicalResumeData({
    studentName: 'Empty Student',
    email: 'empty@test.local',
    profile: {
      id: 'sp1',
      institutionId: 'inst_1',
      userId: 'u1',
      dateOfBirth: null,
      phone: '+91-9999999999',
      alternateEmail: null,
      emergencyContactName: null,
      emergencyContactPhone: null,
      address: 'Pune',
      bio: null,
      enrollmentNumber: '2025SECRET001',
      departmentId: null,
      courseId: null,
      admissionYear: null,
      currentSemester: null,
      batchLabel: null,
      division: null,
      isLateralEntry: false,
      linkedinUrl: 'javascript:alert(1)',
      githubUrl: 'https://github.com/empty',
      portfolioUrl: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      department: null,
      course: null,
    } as never,
    education: [],
    achievements: [],
    certifications: [],
    researchPapers: [],
    patents: [],
    projects: [],
    internships: [],
    skills: [],
    semesters: [],
    participations: [],
  })

  assert.deepEqual(data.sectionOrder, [])
  assert.equal(data.header.enrollmentNumber, null)
  assert.equal(data.header.phone, null)
  assert.equal(data.header.email, 'empty@test.local')
  assert.deepEqual(data.header.links, [{ label: 'GitHub', url: 'https://github.com/empty' }])
})

test('Phase 13A.5-F: verified-only default, legacy categoryCode=NULL, deduplication, ordering, and PDF rendering (ATS Classic & Modern)', async () => {
  const now = new Date('2026-01-15T00:00:00Z')
  const extensiveAchievements = Array.from({ length: 14 }, (_, idx) => ({
    id: `ach_${idx}`,
    institutionId: 'inst_1',
    studentProfileId: 'sp1',
    departmentId: 'dept_1',
    courseId: null,
    title: idx === 0 ? 'Legacy Verified Tech Award' : `Verified Technical Milestone ${idx} — Distributed Systems & Cloud Architecture`,
    category: 'TECHNICAL' as const,
    categoryCode: idx === 0 ? null : 'TECHNICAL',
    subcategory: null,
    status: 'WINNER' as const,
    participationLevel: 'National',
    teamType: 'INDIVIDUAL',
    teamName: null,
    result: '1st Place',
    organizer: 'IEEE',
    role: 'Lead',
    documentUrls: [],
    description: 'Designed and benchmarked fault-tolerant microservices across multi-region nodes.',
    awardedAt: now,
    criterionCode: null,
    sourceEventId: null,
    verificationStatus: idx === 13 ? ('PENDING' as const) : ('VERIFIED' as const),
    verifiedByUserId: null,
    verifiedAt: now,
    rejectionReason: null,
    assignedToUserId: null,
    version: 1,
    createdAt: now,
    updatedAt: now,
  }))

  const baseInput = {
    studentName: 'Aarav Kulkarni',
    email: 'aarav@test.local',
    profile: null,
    education: [
      {
        id: 'edu_1',
        institutionId: 'inst_1',
        studentProfileId: 'sp1',
        level: 'DEGREE' as const,
        institutionName: 'Alpha Institute of Technology',
        boardOrUniversity: 'SPPU',
        courseOrStream: 'Computer Science',
        startYear: 2022,
        endYear: 2026,
        score: '9.1 CGPA',
        createdAt: now,
      },
    ],
    achievements: extensiveAchievements,
    certifications: [
      {
        id: 'cert_1',
        institutionId: 'inst_1',
        studentProfileId: 'sp1',
        departmentId: null,
        courseId: null,
        name: 'AWS Certified Solutions Architect',
        issuer: 'Amazon Web Services',
        credentialId: 'AWS-123',
        credentialUrl: 'https://aws.amazon.com/verify/123',
        duration: null,
        fileUrl: null,
        issuedAt: now,
        expiresAt: null,
        skillsEarned: [],
        verificationStatus: 'VERIFIED' as const,
        verifiedByUserId: null,
        verifiedAt: now,
        rejectionReason: null,
        assignedToUserId: null,
        version: 1,
        createdAt: now,
      },
    ],
    researchPapers: [],
    patents: [],
    projects: [
      {
        id: 'proj_1',
        institutionId: 'inst_1',
        studentProfileId: 'sp1',
        title: 'Zero-Trust Audit Engine',
        description: 'Automated RBAC and RLS verification pipeline.',
        teamMembers: null,
        facultyGuide: null,
        techStack: ['TypeScript', 'PostgreSQL', 'Next.js'],
        outcomes: null,
        evidenceUrl: null,
        repositoryUrl: 'https://github.com/aarav/audit-engine',
        startDate: now,
        endDate: null,
        createdAt: now,
      },
    ],
    internships: [],
    skills: [
      { id: 'sk_1', institutionId: 'inst_1', studentProfileId: 'sp1', skillName: 'TypeScript', proficiency: 'ADVANCED' as const, createdAt: now },
      { id: 'sk_2', institutionId: 'inst_1', studentProfileId: 'sp1', skillName: 'typescript', proficiency: 'ADVANCED' as const, createdAt: now },
      { id: 'sk_3', institutionId: 'inst_1', studentProfileId: 'sp1', skillName: 'PostgreSQL', proficiency: 'ADVANCED' as const, createdAt: now },
    ],
    semesters: [],
    participations: [],
  }

  const atsData = buildCanonicalResumeData({
    ...baseInput,
    options: {
      template: 'ats-classic',
      customSummary: 'Systems engineer focused on secure web architectures.',
      sectionOrder: ['summary', 'skills', 'education', 'projects', 'achievements', 'certifications', 'internships', 'research', 'patents'],
      excludedIds: { achievements: ['ach_12'] },
    },
  })

  // Verified-only excludes ach_13 (PENDING), excludedIds excludes ach_12 -> 12 achievements remain
  assert.equal(atsData.achievements.length, 12)
  assert.equal(atsData.achievements[0]?.categoryCode, 'TECHNICAL')
  assert.deepEqual(atsData.skills, ['TypeScript', 'PostgreSQL'])
  assert.equal(atsData.sectionOrder[0], 'summary')
  assert.equal(atsData.sectionOrder[1], 'skills')
  assert.ok(!atsData.sectionOrder.includes('internships'))

  const { renderToBuffer } = await import('@react-pdf/renderer')
  const { ResumePdfDocument } = await import('../components/resume-pdf-document')

  const atsPdf = await renderToBuffer(React.createElement(ResumePdfDocument, { data: atsData }) as never)
  assert.equal(atsPdf.subarray(0, 5).toString('utf8'), '%PDF-')
  assert.ok(atsPdf.byteLength > 2000)

  const modernData = buildCanonicalResumeData({ ...baseInput, options: { template: 'modern-professional' } })
  const modernPdf = await renderToBuffer(React.createElement(ResumePdfDocument, { data: modernData }) as never)
  assert.equal(modernPdf.subarray(0, 5).toString('utf8'), '%PDF-')
  assert.ok(modernPdf.byteLength > 2000)
})
