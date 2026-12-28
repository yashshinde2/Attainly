import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { apiErrorResponse, ClientError } from '../lib/server/api-error'
import { AuthenticationRequiredError } from '../lib/server/action-guard'
import { AuthorizationError, requireInstitutionScope, requirePermission } from '../lib/server/authorization'
import { resolveActivePrincipalFromRecord } from '../lib/server/current-principal'
import { canAccessDocument } from '../lib/server/repositories/document-repository'
import { assertDepartmentAccess } from '../lib/server/services/admin-command'
import { validateVerificationTransition } from '../lib/server/services/verification'
import { checkRateLimit, resetRateLimit } from '../lib/server/rate-limit'

const REPO_ROOT = process.cwd()

function walkRoutes(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name)
    if (entry.isDirectory()) walkRoutes(p, acc)
    else if (entry.name === 'route.ts') acc.push(p)
  }
  return acc
}

test('Phase 13A.5-B FND-001: apiErrorResponse maps 401, 403, and 400 consistently', async () => {
  const r401 = apiErrorResponse(new AuthenticationRequiredError('Authentication is required.'), 'fallback')
  assert.equal(r401.status, 401)
  assert.deepEqual(await r401.json(), { error: 'Authentication is required.' })

  const r403 = apiErrorResponse(new AuthorizationError('Forbidden.'), 'fallback')
  assert.equal(r403.status, 403)
  assert.deepEqual(await r403.json(), { error: 'Forbidden.' })

  const r400 = apiErrorResponse(new ClientError('Bad payload'), 'fallback')
  assert.equal(r400.status, 400)
  assert.deepEqual(await r400.json(), { error: 'Bad payload' })

  const rUnknown = apiErrorResponse(new Error('Internal detail should not leak'), 'fallback')
  assert.equal(rUnknown.status, 500)
  assert.deepEqual(await rUnknown.json(), { error: 'fallback' })
})

test('Phase 13A.5-B: all API route handlers using getCurrentPrincipal map 401/403', () => {
  const routes = walkRoutes(join(REPO_ROOT, 'app', 'api'))
  assert.ok(routes.length >= 65, `Expected at least 65 API route files, found ${routes.length}`)
  for (const r of routes) {
    const src = readFileSync(r, 'utf8')
    if (/getCurrentPrincipal/.test(src) && /catch\s*\(/.test(src)) {
      assert.ok(
        /AuthenticationRequiredError|apiErrorResponse|status:\s*401/.test(src),
        `Route ${r} uses getCurrentPrincipal without mapping 401`,
      )
    }
  }
})

test('Phase 13A.5-B: import worker scopes queued job claim by institutionId for non-cron callers', () => {
  const workerRoute = readFileSync(join(REPO_ROOT, 'app', 'api', 'imports', 'worker', 'route.ts'), 'utf8')
  assert.match(workerRoute, /scopedInstitutionId\s*=\s*principal\.institutionId/)
  assert.match(workerRoute, /claimNextQueuedImportJob\(targetJobId,\s*undefined,\s*scopedInstitutionId\)/)
})

test('Phase 13A.5-B FND-008: rate limiter enforces exact threshold, blocks excess, and resets cleanly', () => {
  const key = `phase13a5-b-rl-${Date.now()}`
  resetRateLimit(key)
  for (let i = 1; i <= 5; i++) {
    const res = checkRateLimit(key, 5, 60_000)
    assert.equal(res.allowed, true)
    assert.equal(res.remaining, 5 - i)
  }
  const blocked = checkRateLimit(key, 5, 60_000)
  assert.equal(blocked.allowed, false)
  assert.equal(blocked.remaining, 0)
  assert.ok(blocked.retryAfterSeconds >= 1)

  resetRateLimit(key)
  const afterReset = checkRateLimit(key, 5, 60_000)
  assert.equal(afterReset.allowed, true)
})

test('Phase 13A.5-B: parameterized multi-institution, multi-department, ownership, and self-approval isolation', () => {
  const instA = 'inst_a'
  const instB = 'inst_b'
  const adminA = { institutionId: instA, userId: 'u_admin_a', roleId: 'role_admin', roleKey: 'INSTITUTION_ADMIN', permissions: ['record:verify', 'report:view', 'document:read_all'] }
  const coordACse = { institutionId: instA, userId: 'u_coord_a', roleId: 'role_coord', roleKey: 'DEPARTMENT_COORDINATOR', permissions: ['record:verify', 'report:view', 'document:read_all'] }
  const stuA = { institutionId: instA, userId: 'u_stu_a', roleId: 'role_stu', roleKey: 'STUDENT', permissions: ['document:read_own'] }
  const stuB = { institutionId: instB, userId: 'u_stu_b', roleId: 'role_stu', roleKey: 'STUDENT', permissions: ['document:read_own'] }

  // Cross-institution scope rejected
  assert.throws(() => requireInstitutionScope(adminA, instB), AuthorizationError)
  assert.doesNotThrow(() => requireInstitutionScope(adminA, instA))

  // Missing permission rejected
  assert.throws(() => requirePermission(stuA, 'report:view'), AuthorizationError)

  // Coordinator department isolation
  assert.doesNotThrow(() => assertDepartmentAccess(['dept_cse'], 'dept_cse'))
  assert.throws(() => assertDepartmentAccess(['dept_cse'], 'dept_etc'), AuthorizationError)

  // Document BOLA / cross-tenant / cross-user isolation
  assert.equal(canAccessDocument({ principal: stuA, docInstitutionId: instA, docOwnerUserId: 'u_stu_a' }), true)
  assert.equal(canAccessDocument({ principal: stuA, docInstitutionId: instA, docOwnerUserId: 'u_other_a' }), false)
  assert.equal(canAccessDocument({ principal: stuB, docInstitutionId: instA, docOwnerUserId: 'u_stu_a' }), false)
  assert.equal(canAccessDocument({ principal: adminA, docInstitutionId: instB, docOwnerUserId: 'u_stu_b' }), false)

  // Self-approval & missing rejection reason blocked
  assert.throws(() => validateVerificationTransition({ principalUserId: 'u_stu_a', ownerUserId: 'u_stu_a', status: 'VERIFIED' }), AuthorizationError)
  assert.throws(() => validateVerificationTransition({ principalUserId: 'u_coord_a', ownerUserId: 'u_stu_a', status: 'REJECTED', rejectionReason: '' }))

  // Disabled & forced-password-change accounts blocked with AuthenticationRequiredError
  assert.throws(
    () => resolveActivePrincipalFromRecord({ id: 'u1', institutionId: instA, roleId: 'role_stu', isActive: false, mustChangePassword: false, role: { key: 'STUDENT', rolePermissions: [] } }),
    AuthenticationRequiredError,
  )
  assert.throws(
    () => resolveActivePrincipalFromRecord({ id: 'u2', institutionId: instA, roleId: 'role_stu', isActive: true, mustChangePassword: true, role: { key: 'STUDENT', rolePermissions: [] } }),
    AuthenticationRequiredError,
  )
})

test('Phase 13A.5-B: apiErrorResponse sanitizes internal SQL, path, stack, and secret errors while preserving validation contracts', async () => {
  const prismaErr = Object.assign(new Error('Invalid `prisma.user.findUnique()` invocation: SELECT * FROM "User" WHERE id = 1'), {
    name: 'PrismaClientKnownRequestError',
    code: 'P2002',
  })
  const rPrisma = apiErrorResponse(prismaErr, 'Safe fallback.')
  assert.equal(rPrisma.status, 500)
  assert.deepEqual(await rPrisma.json(), { error: 'Safe fallback.' })

  const fsErr = Object.assign(new Error('ENOENT: no such file, open C:\\Attainly\\secrets\\key.pem'), { code: 'ENOENT' })
  const rFs = apiErrorResponse(fsErr, 'Safe fallback.')
  assert.equal(rFs.status, 500)
  assert.deepEqual(await rFs.json(), { error: 'Safe fallback.' })

  const secretErr = new Error('Connection failed: postgresql://user:password=supersecret@db.internal:5432/app\n    at connect (d:\\Attainly\\lib\\db.ts:12:5)')
  const rSecret = apiErrorResponse(secretErr, 'Safe fallback.')
  assert.equal(rSecret.status, 500)
  assert.deepEqual(await rSecret.json(), { error: 'Safe fallback.' })

  const typeErr = new TypeError("Cannot read properties of undefined (reading 'institutionId')")
  const rType = apiErrorResponse(typeErr, 'Safe fallback.')
  assert.equal(rType.status, 500)
  assert.deepEqual(await rType.json(), { error: 'Safe fallback.' })

  const syntaxErr = new SyntaxError('Unexpected token } in JSON at position 12')
  const rSyntax = apiErrorResponse(syntaxErr, 'Safe fallback.')
  assert.equal(rSyntax.status, 400)
  assert.deepEqual(await rSyntax.json(), { error: 'Invalid JSON request body.' })

  const zodErr = Object.assign(new Error('Validation failed'), {
    name: 'ZodError',
    issues: [{ message: 'Academic year must be YYYY-YY.' }],
  })
  const rZod = apiErrorResponse(zodErr, 'Safe fallback.')
  assert.equal(rZod.status, 400)
  assert.deepEqual(await rZod.json(), { error: 'Academic year must be YYYY-YY.' })
})

test('Phase 13A.5-B FND-011: claimNextQueuedImportJob enforces tenant isolation, cron wildcard, and atomic claim', async () => {
  const prevDbUrl = process.env.DATABASE_URL
  if (!prevDbUrl) process.env.DATABASE_URL = 'postgresql://stub:stub@127.0.0.1:5432/stub'
  const { prisma } = await import('../lib/server/db')
  const { claimNextQueuedImportJob } = await import('../lib/server/services/import-center')

  const jobs = [
    { id: 'job_b', institutionId: 'inst_b', status: 'QUEUED', attemptCount: 0, maxAttempts: 3, createdAt: new Date('2026-01-01T00:00:00Z'), startedAt: null },
    { id: 'job_a1', institutionId: 'inst_a', status: 'QUEUED', attemptCount: 0, maxAttempts: 3, createdAt: new Date('2026-01-01T00:01:00Z'), startedAt: null },
    { id: 'job_a2', institutionId: 'inst_a', status: 'QUEUED', attemptCount: 0, maxAttempts: 3, createdAt: new Date('2026-01-01T00:02:00Z'), startedAt: null },
  ]
  const origFindMany = prisma.importJob.findMany
  const origUpdateMany = prisma.importJob.updateMany
  let raceFirstCandidate = false

  try {
    ;(prisma.importJob as unknown as Record<string, unknown>).findMany = async (args: { where?: { institutionId?: string; id?: string } }) => {
      return jobs.filter((j) => {
        if (args.where?.institutionId && j.institutionId !== args.where.institutionId) return false
        if (args.where?.id && j.id !== args.where.id) return false
        return j.status === 'QUEUED'
      })
    }
    ;(prisma.importJob as unknown as Record<string, unknown>).updateMany = async (args: { where?: { institutionId?: string; id?: string } }) => {
      if (raceFirstCandidate && args.where?.id === 'job_a1') {
        return { count: 0 }
      }
      const match = jobs.find((j) => j.id === args.where?.id && j.institutionId === args.where?.institutionId && j.status === 'QUEUED')
      if (!match) return { count: 0 }
      match.status = 'PROCESSING'
      return { count: 1 }
    }

    // 1. Institution A cannot claim B's targeted job
    const crossTargeted = await claimNextQueuedImportJob('job_b', 'w1', 'inst_a')
    assert.equal(crossTargeted, null)

    // 2. Institution A untargeted claim skips B's earlier job and claims A's job; atomic race falls through to job_a2
    raceFirstCandidate = true
    const claimedA = await claimNextQueuedImportJob(undefined, 'w1', 'inst_a')
    assert.equal(claimedA?.id, 'job_a2')
    assert.equal(claimedA?.institutionId, 'inst_a')

    // 3. System cron worker (institutionId = undefined) can claim B's queued job
    raceFirstCandidate = false
    const claimedCron = await claimNextQueuedImportJob(undefined, 'cron-w', undefined)
    assert.equal(claimedCron?.id, 'job_b')
  } finally {
    ;(prisma.importJob as unknown as Record<string, unknown>).findMany = origFindMany
    ;(prisma.importJob as unknown as Record<string, unknown>).updateMany = origUpdateMany
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL
    else process.env.DATABASE_URL = prevDbUrl
  }
})

test('Phase 13A.5-B: shared rate limiter handles concurrent burst, blocking, and reset recovery', async () => {
  const { checkSharedRateLimit, resetSharedRateLimit } = await import('../lib/server/rate-limit')
  const key = `phase13a5-b-burst:${Date.now()}`
  await resetSharedRateLimit(key)

  const results = await Promise.all(Array.from({ length: 65 }, () => checkSharedRateLimit(key, 60, 60_000)))
  const allowedCount = results.filter((r) => r.allowed).length
  const blockedCount = results.filter((r) => !r.allowed).length
  assert.equal(allowedCount, 60)
  assert.equal(blockedCount, 5)

  await resetSharedRateLimit(key)
  const recovered = await checkSharedRateLimit(key, 60, 60_000)
  assert.equal(recovered.allowed, true)
  assert.equal(recovered.remaining, 59)
})
