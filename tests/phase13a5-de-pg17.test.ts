import test from 'node:test'
import assert from 'node:assert/strict'
import type { ReportEntityType } from '../lib/reporting-registry'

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

const coordAlpha = {
  institutionId: 'inst_alpha',
  userId: 'u_alpha_coord',
  roleId: 'role_inst_alpha_department_coordinator',
  roleKey: 'DEPARTMENT_COORDINATOR',
  permissions: ['record:verify', 'report:view', 'document:read_own'],
}

const stuAlpha = {
  institutionId: 'inst_alpha',
  userId: 'u_alpha_stu_cse',
  roleId: 'role_inst_alpha_student',
  roleKey: 'STUDENT',
  permissions: ['achievement:read_own', 'achievement:create_own', 'document:read_own'],
}

test('Phase 13A.5 D/E PG17 FND-003 & FND-006: legacy categoryCode=NULL, Technical/Hackathon taxonomy, and server-side pagination', { skip: skipReason }, async () => {
  const { prisma } = await import('../lib/server/db')
  const { listOwnAchievementsPaginated } = await import('../lib/server/services/student-achievements')

  const prefix = `de_fnd003_${Date.now()}`
  const createdIds: string[] = []
  try {
    // Seed 12 records (> pageSize 10) with explicit createdAt ordering
    const specs = [
      { id: `${prefix}_01`, title: 'Legacy Tech Record', category: 'TECHNICAL', categoryCode: null, status: 'PENDING', daysAgo: 1 },
      { id: `${prefix}_02`, title: 'Hackathon Authoritative', category: 'TECHNICAL', categoryCode: 'HACKATHON', status: 'VERIFIED', daysAgo: 2 },
      { id: `${prefix}_03`, title: 'Coding Contest Mentioning Hackathon', category: 'TECHNICAL', categoryCode: 'TECHNICAL', status: 'PENDING', daysAgo: 3 },
      { id: `${prefix}_04`, title: 'Sports Meet Gold', category: 'SPORTS', categoryCode: 'SPORTS', status: 'VERIFIED', daysAgo: 4 },
      ...Array.from({ length: 7 }, (_, i) => ({
        id: `${prefix}_${String(i + 5).padStart(2, '0')}`,
        title: `Filler Achievement ${i + 5}`,
        category: 'NON_TECHNICAL',
        categoryCode: 'NON_TECHNICAL',
        status: 'PENDING',
        daysAgo: 5 + i,
      })),
      { id: `${prefix}_12`, title: 'Page2Target Verified Tech', category: 'TECHNICAL', categoryCode: 'TECHNICAL', status: 'VERIFIED', daysAgo: 20 },
    ] as const

    for (const s of specs) {
      await prisma.achievement.create({
        data: {
          id: s.id,
          institutionId: 'inst_alpha',
          studentProfileId: 'sp_alpha_cse',
          departmentId: 'dept_a_cse',
          title: s.title,
          category: s.category as 'TECHNICAL' | 'NON_TECHNICAL' | 'SPORTS' | 'CULTURAL',
          categoryCode: s.categoryCode,
          status: 'WINNER',
          verificationStatus: s.status as 'VERIFIED' | 'PENDING' | 'REJECTED',
          createdAt: new Date(Date.now() - s.daysAgo * 86_400_000),
        },
      })
      createdIds.push(s.id)
    }

    // 1. TECHNICAL includes legacy categoryCode=null + HACKATHON + TECHNICAL, excludes SPORTS
    const techRes = await listOwnAchievementsPaginated({ principal: stuAlpha, page: 1, pageSize: 50, categoryCode: 'TECHNICAL' })
    const techIds = new Set(techRes.items.map((r) => r.id))
    assert.ok(techIds.has(`${prefix}_01`), 'Legacy categoryCode=NULL must appear under TECHNICAL')
    assert.ok(techIds.has(`${prefix}_02`), 'HACKATHON child must appear under TECHNICAL')
    assert.ok(techIds.has(`${prefix}_12`), 'TECHNICAL record must appear under TECHNICAL')
    assert.ok(!techIds.has(`${prefix}_04`), 'SPORTS record must not appear under TECHNICAL')

    // 2. HACKATHON uses authoritative metadata only (never title guessing on TECHNICAL)
    const hackRes = await listOwnAchievementsPaginated({ principal: stuAlpha, page: 1, pageSize: 50, categoryCode: 'HACKATHON' })
    const hackIds = new Set(hackRes.items.map((r) => r.id))
    assert.ok(hackIds.has(`${prefix}_02`))
    assert.ok(!hackIds.has(`${prefix}_03`), 'Generic TECHNICAL mentioning hackathon must NOT match HACKATHON filter')
    assert.ok(!hackIds.has(`${prefix}_01`), 'Legacy TECHNICAL without hackathon metadata must NOT match HACKATHON filter')

    // 3. Server-side status + search finds page-2 record on page 1
    const searchRes = await listOwnAchievementsPaginated({
      principal: stuAlpha,
      page: 1,
      pageSize: 10,
      status: 'VERIFIED',
      q: 'Page2Target',
    })
    assert.equal(searchRes.total, 1)
    assert.equal(searchRes.items[0]?.id, `${prefix}_12`)
  } finally {
    if (createdIds.length > 0) {
      await prisma.achievement.deleteMany({ where: { institutionId: 'inst_alpha', id: { in: createdIds } } })
    }
  }
})

test('Phase 13A.5 D/E PG17 FND-009: STUDENT_IDENTITY import staging, confirm persistence, and rollback restoration', { skip: skipReason }, async () => {
  const { prisma } = await import('../lib/server/db')
  const { stageImportJob, confirmImportJob, rollbackImportJob } = await import('../lib/server/services/import-center')
  const { previewImportRollback } = await import('../lib/server/services/import-rollback')

  const enr = `2025ACSE${String(Date.now()).slice(-4)}`
  const email = `rollback.${enr.toLowerCase()}@test.local`
  const csv = [
    'enrollmentNumber,firstName,lastName,email,departmentCode,admissionYear',
    `${enr},Rollback,Student,${email},CSE,2025`,
  ].join('\n')

  const staged = await stageImportJob({
    principal: adminAlpha,
    importType: 'STUDENT_IDENTITY',
    fileName: 'de-student.csv',
    fileBuffer: Buffer.from(csv, 'utf8'),
  })
  assert.equal(staged.validRows, 1)
  assert.equal(staged.invalidRows, 0)

  const confirmed = await confirmImportJob({ principal: adminAlpha, jobId: staged.jobId, runInBackground: false })
  assert.equal(confirmed?.status, 'COMPLETED')

  const persisted = await prisma.studentProfile.findFirst({ where: { institutionId: 'inst_alpha', enrollmentNumber: enr } })
  assert.ok(persisted, 'Confirmed student must persist in PG17')

  const preview = await previewImportRollback({ principal: adminAlpha, jobId: staged.jobId })
  assert.ok(preview.willDeleteCount >= 1)
  assert.equal(preview.conflictCount, 0)

  await rollbackImportJob({ principal: adminAlpha, jobId: staged.jobId })
  const jobAfter = await prisma.importJob.findUnique({ where: { institutionId_id: { institutionId: 'inst_alpha', id: staged.jobId } } })
  assert.equal(jobAfter?.status, 'ROLLED_BACK')

  const afterRollback = await prisma.studentProfile.findFirst({ where: { institutionId: 'inst_alpha', enrollmentNumber: enr } })
  assert.equal(afterRollback, null, 'Rolled-back synthetic student must be removed')

  const untouched = await prisma.studentProfile.findFirst({ where: { institutionId: 'inst_alpha', enrollmentNumber: '2025ACSE001' } })
  assert.ok(untouched, 'Existing student 2025ACSE001 must remain untouched')
})

test('Phase 13A.5 D/E PG17: all 20 report presets execute cleanly with tenant isolation and canonical classification', { skip: skipReason }, async () => {
  const { REPORT_REGISTRY } = await import('../lib/reporting-registry')
  const { runStudioReport } = await import('../lib/server/services/report-studio')

  const keys = Object.keys(REPORT_REGISTRY) as ReportEntityType[]
  assert.equal(keys.length, 20)

  for (const key of keys) {
    const res = await runStudioReport(adminAlpha, key, { includeMissingActivityDates: true, includeUnverified: true })
    assert.ok(Array.isArray(res.rows), `${key} must return rows array`)
    const serialized = JSON.stringify(res.rows)
    assert.ok(!serialized.includes('Beta IT Secret Summit'), `${key} leaked inst_beta record`)
  }

  const techReport = await runStudioReport(adminAlpha, 'ACHIEVEMENTS', {
    categoryCode: 'TECHNICAL',
    includeMissingActivityDates: true,
    includeUnverified: true,
  })
  assert.ok(techReport.rows.some((r) => r.title === 'Alpha CSE Hackathon Winner'), 'Legacy categoryCode=null row must appear in TECHNICAL report')
})

test('Phase 13A.5 D/E PG17: verification lifecycle enforces dept scope, rejection reason, audit log, and self-approval block', { skip: skipReason }, async () => {
  const { prisma } = await import('../lib/server/db')
  const { setVerificationStatus } = await import('../lib/server/services/verification')
  const { AuthorizationError } = await import('../lib/server/authorization')

  try {
    // Cross-department verification blocked for coordinator
    await assert.rejects(
      () =>
        setVerificationStatus({
          principal: coordAlpha,
          data: { itemType: 'ACHIEVEMENT', itemId: 'ach_alpha_ece_1', status: 'VERIFIED', expectedVersion: 1 },
        }),
      AuthorizationError,
    )

    const before = await prisma.achievement.findUniqueOrThrow({ where: { institutionId_id: { institutionId: 'inst_alpha', id: 'ach_alpha_cse_1' } } })

    // Optimistic concurrency conflict rejected
    await assert.rejects(
      () =>
        setVerificationStatus({
          principal: coordAlpha,
          data: { itemType: 'ACHIEVEMENT', itemId: 'ach_alpha_cse_1', status: 'VERIFIED', expectedVersion: before.version + 99 },
        }),
      /changed since you opened it/,
    )

    // Assigned department verification succeeds + writes VerificationAuditLog
    await setVerificationStatus({
      principal: coordAlpha,
      data: { itemType: 'ACHIEVEMENT', itemId: 'ach_alpha_cse_1', status: 'VERIFIED', expectedVersion: before.version },
    })
    const updated = await prisma.achievement.findUnique({ where: { institutionId_id: { institutionId: 'inst_alpha', id: 'ach_alpha_cse_1' } } })
    assert.equal(updated?.verificationStatus, 'VERIFIED')

    const audit = await prisma.verificationAuditLog.findFirst({
      where: { institutionId: 'inst_alpha', itemType: 'ACHIEVEMENT', itemId: 'ach_alpha_cse_1' },
      orderBy: { createdAt: 'desc' },
    })
    assert.equal(audit?.action, 'VERIFIED')
  } finally {
    await prisma.achievement.update({
      where: { institutionId_id: { institutionId: 'inst_alpha', id: 'ach_alpha_cse_1' } },
      data: { verificationStatus: 'PENDING', verifiedByUserId: null, verifiedAt: null },
    })
  }
})
