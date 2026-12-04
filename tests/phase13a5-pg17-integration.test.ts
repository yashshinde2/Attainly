import test from 'node:test'
import assert from 'node:assert/strict'

const PG17_URL = process.env.ATTAINLY_PG17_TEST_URL
if (PG17_URL && !process.env.DATABASE_URL) {
  process.env.DATABASE_URL = PG17_URL
}

const skipReason = PG17_URL ? false : 'ATTAINLY_PG17_TEST_URL not set (run via local PG17 harness)'

test('Phase 13A.5 PG17: runtime role identity and _prisma_migrations denial', { skip: skipReason }, async () => {
  const { prisma } = await import('../lib/server/db')
  const rows = await prisma.$queryRaw<Array<{ cu: string; su: string }>>`SELECT current_user AS cu, session_user AS su`
  assert.equal(rows[0]?.cu, 'attainly_runtime')
  assert.equal(rows[0]?.su, 'attainly_runtime')

  await assert.rejects(() => prisma.$queryRaw`SELECT count(*)::int AS c FROM "_prisma_migrations"`)
  await assert.rejects(() => prisma.$executeRaw`DELETE FROM "VerificationAuditLog" WHERE id = 'nonexistent'`)
})

test('Phase 13A.5 PG17 FND-011: real DB cross-tenant ImportJob claim isolation, atomicity, and cron wildcard', { skip: skipReason }, async () => {
  const { prisma } = await import('../lib/server/db')
  const { claimNextQueuedImportJob } = await import('../lib/server/services/import-center')

  // Clear any leftover synthetic QUEUED/PROCESSING test jobs from prior interrupted runs
  await prisma.importJob.updateMany({
    where: { id: { startsWith: 'job_' }, status: { in: ['QUEUED', 'PROCESSING'] } },
    data: { status: 'CANCELLED' },
  })

  const jobBetaId = `job_beta_pg17_${Date.now()}`
  const jobAlpha1Id = `job_alpha1_pg17_${Date.now()}`
  const jobAlpha2Id = `job_alpha2_pg17_${Date.now()}`

  await prisma.importJob.create({
    data: {
      id: jobBetaId, institutionId: 'inst_beta', requestedByUserId: 'u_beta_admin',
      importType: 'STUDENT_IDENTITY', fileName: 'beta.csv', fileFormat: 'CSV', status: 'QUEUED',
      createdAt: new Date('2026-01-01T00:00:00Z'),
    },
  })
  await prisma.importJob.create({
    data: {
      id: jobAlpha1Id, institutionId: 'inst_alpha', requestedByUserId: 'u_alpha_admin',
      importType: 'STUDENT_IDENTITY', fileName: 'a1.csv', fileFormat: 'CSV', status: 'QUEUED',
      createdAt: new Date('2026-01-01T00:01:00Z'),
    },
  })
  await prisma.importJob.create({
    data: {
      id: jobAlpha2Id, institutionId: 'inst_alpha', requestedByUserId: 'u_alpha_admin',
      importType: 'STUDENT_IDENTITY', fileName: 'a2.csv', fileFormat: 'CSV', status: 'QUEUED',
      createdAt: new Date('2026-01-01T00:02:00Z'),
    },
  })

  try {
    // 1. Institution A cannot claim B's targeted job
    const crossTargeted = await claimNextQueuedImportJob(jobBetaId, 'w-alpha', 'inst_alpha')
    assert.equal(crossTargeted, null)
    const betaStillQueued = await prisma.importJob.findUnique({ where: { institutionId_id: { institutionId: 'inst_beta', id: jobBetaId } } })
    assert.equal(betaStillQueued?.status, 'QUEUED')

    // 2. Institution A untargeted claim skips earlier Beta job and claims Alpha1
    const claimedA1 = await claimNextQueuedImportJob(undefined, 'w-alpha', 'inst_alpha')
    assert.equal(claimedA1?.id, jobAlpha1Id)

    // 3. Concurrent race on remaining Alpha2 job: exactly 1 succeeds
    const [r1, r2] = await Promise.all([
      claimNextQueuedImportJob(undefined, 'w-race-1', 'inst_alpha'),
      claimNextQueuedImportJob(undefined, 'w-race-2', 'inst_alpha'),
    ])
    const winners = [r1, r2].filter(Boolean)
    assert.equal(winners.length, 1)
    assert.equal(winners[0]?.id, jobAlpha2Id)

    // 4. Cron system worker (institutionId=undefined) can claim Beta job
    const claimedCron = await claimNextQueuedImportJob(jobBetaId, 'w-cron', undefined)
    assert.equal(claimedCron?.id, jobBetaId)
  } finally {
    await prisma.importJob.updateMany({
      where: { id: { in: [jobBetaId, jobAlpha1Id, jobAlpha2Id] } },
      data: { status: 'CANCELLED' },
    })
  }
})

test('Phase 13A.5 PG17 FND-008: real DB RateLimitBucket burst, 429 lockout, reset, and credential lifecycle', { skip: skipReason }, async () => {
  const { checkSharedRateLimit, resetSharedRateLimit } = await import('../lib/server/rate-limit')
  const { PrismaCredentialAuthenticator } = await import('../lib/server/repositories/credential-authenticator')

  const key = `pg17-rl-${Date.now()}`
  await resetSharedRateLimit(key)
  const burst = await Promise.all(Array.from({ length: 12 }, () => checkSharedRateLimit(key, 8, 60_000)))
  assert.equal(burst.filter((r) => r.allowed).length, 8)
  assert.equal(burst.filter((r) => !r.allowed).length, 4)
  await resetSharedRateLimit(key)
  const afterReset = await checkSharedRateLimit(key, 8, 60_000)
  assert.equal(afterReset.allowed, true)
  assert.equal(afterReset.remaining, 7)
  await resetSharedRateLimit(key)

  const auth = new PrismaCredentialAuthenticator()
  const ok = await auth.authenticate('student.alpha@test.local', 'TestPassword!2026')
  assert.equal(ok?.institutionId, 'inst_alpha')
  assert.equal(ok?.roleKey, 'STUDENT')

  const disabled = await auth.authenticate('disabled.alpha@test.local', 'TestPassword!2026')
  assert.equal(disabled, null)

  const forced = await auth.authenticate('forcedpw.alpha@test.local', 'TestPassword!2026')
  assert.equal(forced?.mustChangePassword, true)
})

test('Phase 13A.5 PG17 FND-002: real DB multi-institution, multi-department, document, search, and verification isolation', { skip: skipReason }, async () => {
  const { prisma } = await import('../lib/server/db')
  const { resolveDepartmentScope } = await import('../lib/server/services/admin-command')
  const { canAccessDocument, PrismaDocumentRepository } = await import('../lib/server/repositories/document-repository')
  const { isDocumentDownloadAllowed } = await import('../lib/server/services/malware-scanner')
  const { runGlobalSearch } = await import('../lib/server/services/global-search')
  const { validateVerificationTransition } = await import('../lib/server/services/verification')
  const { AuthorizationError } = await import('../lib/server/authorization')

  const coordPrincipal = {
    institutionId: 'inst_alpha', userId: 'u_alpha_coord', roleId: 'role_inst_alpha_department_coordinator',
    roleKey: 'DEPARTMENT_COORDINATOR', permissions: ['record:verify', 'report:view', 'document:read_own'],
  }
  const adminAlpha = {
    institutionId: 'inst_alpha', userId: 'u_alpha_admin', roleId: 'role_inst_alpha_institution_admin',
    roleKey: 'INSTITUTION_ADMIN', permissions: ['user:manage', 'institution:manage', 'record:verify', 'report:view', 'document:read_all'],
  }
  const stuAlpha = {
    institutionId: 'inst_alpha', userId: 'u_alpha_stu_cse', roleId: 'role_inst_alpha_student',
    roleKey: 'STUDENT', permissions: ['document:read_own'],
  }

  // Coordinator department scope from DB
  const coordDepts = await resolveDepartmentScope(coordPrincipal)
  assert.deepEqual(coordDepts, ['dept_a_cse'])

  // Document isolation + quarantine check from DB
  const docRepo = new PrismaDocumentRepository()
  const docClean = await docRepo.findByPathname({ institutionId: 'inst_alpha', pathname: 'institutions/inst_alpha/users/u_alpha_stu_cse/clean.pdf' })
  const docQuarantined = await docRepo.findByPathname({ institutionId: 'inst_alpha', pathname: 'institutions/inst_alpha/users/u_alpha_stu_cse/quarantined.pdf' })
  const docBeta = await prisma.document.findUnique({ where: { institutionId_id: { institutionId: 'inst_beta', id: 'doc_beta_1' } } })
  assert.ok(docClean && docQuarantined && docBeta)

  assert.equal(canAccessDocument({ principal: stuAlpha, docInstitutionId: docClean.institutionId, docOwnerUserId: docClean.ownerUserId }), true)
  assert.equal(canAccessDocument({ principal: stuAlpha, docInstitutionId: docBeta.institutionId, docOwnerUserId: docBeta.ownerUserId }), false)
  assert.equal(canAccessDocument({ principal: coordPrincipal, docInstitutionId: docClean.institutionId, docOwnerUserId: docClean.ownerUserId, allowedDepartmentIds: coordDepts, docDepartmentId: 'dept_a_cse' }), true)
  assert.equal(canAccessDocument({ principal: coordPrincipal, docInstitutionId: docClean.institutionId, docOwnerUserId: 'u_alpha_stu_ece', allowedDepartmentIds: coordDepts, docDepartmentId: 'dept_a_ece' }), false)
  assert.equal(isDocumentDownloadAllowed(docQuarantined.scanStatus), false)
  assert.equal(isDocumentDownloadAllowed(docClean.scanStatus), true)

  // Global search cross-tenant isolation
  const searchCross = await runGlobalSearch(adminAlpha, 'Beta')
  assert.equal(searchCross.length, 0)

  // Self-approval blocked
  assert.throws(
    () => validateVerificationTransition({ principalUserId: 'u_alpha_stu_cse', ownerUserId: 'u_alpha_stu_cse', status: 'VERIFIED' }),
    AuthorizationError,
  )
})
