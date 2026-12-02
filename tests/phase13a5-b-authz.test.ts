import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { apiErrorResponse } from '../lib/server/api-error'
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

  const r400 = apiErrorResponse(new Error('Bad payload'), 'fallback')
  assert.equal(r400.status, 400)
  assert.deepEqual(await r400.json(), { error: 'Bad payload' })
})

test('Phase 13A.5-B: all 33 API route handlers using getCurrentPrincipal map 401/403', () => {
  const routes = walkRoutes(join(REPO_ROOT, 'app', 'api'))
  assert.equal(routes.length, 33)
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
