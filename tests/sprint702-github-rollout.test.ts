import { describe, it, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'
import {
  canUserDisconnectGitHub,
  getGitHubAllowedPrincipalKeys,
  getGitHubRolloutMode,
  isGitHubEnabled,
  isUserEligibleForGitHubRollout,
} from '../lib/server/github/config'
import { resolveActivePrincipalFromRecord } from '../lib/server/current-principal'
import {
  disconnectGitHubAccount,
  getOrRefreshContributionCalendar,
  importSelectedGitHubRepositories,
  listEligibleGitHubRepositories,
  updateGitHubContributionPreferences,
} from '../lib/server/github/service'

const INST_A = 'inst_alpha_001'
const INST_B = 'inst_beta_002'

const studentA: AuthenticatedPrincipal = {
  userId: 'user_student_a1',
  institutionId: INST_A,
  roleId: 'role_student',
  permissions: ['student_profile:edit_own'],
}

const studentA2: AuthenticatedPrincipal = {
  userId: 'user_student_a2',
  institutionId: INST_A,
  roleId: 'role_student',
  permissions: ['student_profile:edit_own'],
}

const facultyA: AuthenticatedPrincipal = {
  userId: 'user_faculty_a1',
  institutionId: INST_A,
  roleId: 'role_faculty',
  permissions: ['faculty_profile:edit_own'],
}

const facultyA2: AuthenticatedPrincipal = {
  userId: 'user_faculty_a2',
  institutionId: INST_A,
  roleId: 'role_faculty',
  permissions: ['faculty_profile:edit_own'],
}

const studentCrossInst: AuthenticatedPrincipal = {
  userId: 'user_student_a1', // same userId, DIFFERENT institution!
  institutionId: INST_B,
  roleId: 'role_student',
  permissions: ['student_profile:edit_own'],
}

const adminA: AuthenticatedPrincipal = {
  userId: 'user_admin_a1',
  institutionId: INST_A,
  roleId: 'role_admin',
  permissions: ['institution:manage'],
}

const savedEnv = {
  enabled: process.env.ATTAINLY_GITHUB_ENABLED,
  mode: process.env.ATTAINLY_GITHUB_ROLLOUT_MODE,
  allowlist: process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS,
}

afterEach(() => {
  if (savedEnv.enabled === undefined) delete process.env.ATTAINLY_GITHUB_ENABLED
  else process.env.ATTAINLY_GITHUB_ENABLED = savedEnv.enabled
  if (savedEnv.mode === undefined) delete process.env.ATTAINLY_GITHUB_ROLLOUT_MODE
  else process.env.ATTAINLY_GITHUB_ROLLOUT_MODE = savedEnv.mode
  if (savedEnv.allowlist === undefined) delete process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS
  else process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS = savedEnv.allowlist
})

describe('Sprint 7.0.2: Controlled GitHub Production Rollout Eligibility', () => {
  it('1. fails closed when global flag is false or missing, regardless of rollout mode', () => {
    delete process.env.ATTAINLY_GITHUB_ENABLED
    process.env.ATTAINLY_GITHUB_ROLLOUT_MODE = 'all'
    assert.equal(isGitHubEnabled(), false)
    assert.equal(isUserEligibleForGitHubRollout(studentA), false)
    assert.equal(canUserDisconnectGitHub(studentA), false)

    process.env.ATTAINLY_GITHUB_ENABLED = 'false'
    process.env.ATTAINLY_GITHUB_ROLLOUT_MODE = 'allowlist'
    process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS = `${INST_A}:${studentA.userId}`
    assert.equal(isUserEligibleForGitHubRollout(studentA), false)
    assert.equal(canUserDisconnectGitHub(studentA), false)
  })

  it('2. fails closed on disabled, missing, and invalid rollout mode values', () => {
    process.env.ATTAINLY_GITHUB_ENABLED = 'true'
    process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS = `${INST_A}:${studentA.userId}`

    delete process.env.ATTAINLY_GITHUB_ROLLOUT_MODE
    assert.equal(getGitHubRolloutMode(), 'disabled')
    assert.equal(isUserEligibleForGitHubRollout(studentA), false)

    process.env.ATTAINLY_GITHUB_ROLLOUT_MODE = 'disabled'
    assert.equal(getGitHubRolloutMode(), 'disabled')
    assert.equal(isUserEligibleForGitHubRollout(studentA), false)

    process.env.ATTAINLY_GITHUB_ROLLOUT_MODE = 'beta_invalid'
    assert.equal(getGitHubRolloutMode(), 'disabled')
    assert.equal(isUserEligibleForGitHubRollout(studentA), false)
  })

  it('3. fails closed on empty allowlist and rejects emails, wildcards, and bare user IDs', () => {
    process.env.ATTAINLY_GITHUB_ENABLED = 'true'
    process.env.ATTAINLY_GITHUB_ROLLOUT_MODE = 'allowlist'

    delete process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS
    assert.equal(getGitHubAllowedPrincipalKeys().size, 0)
    assert.equal(isUserEligibleForGitHubRollout(studentA), false)

    process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS =
      ' , student@example.com , * , user_student_a1 , bad:entry:extra '
    assert.equal(getGitHubAllowedPrincipalKeys().size, 0)
    assert.equal(isUserEligibleForGitHubRollout(studentA), false)
  })

  it('4. allowlist mode permits only exact composite institution:userId active student/faculty accounts', () => {
    process.env.ATTAINLY_GITHUB_ENABLED = 'true'
    process.env.ATTAINLY_GITHUB_ROLLOUT_MODE = 'allowlist'
    process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS = [
      `${INST_A}:${studentA.userId}`,
      `${INST_A}:${facultyA.userId}`,
      `${INST_A}:${adminA.userId}`, // role check must still deny admin
    ].join(',')

    assert.equal(isUserEligibleForGitHubRollout(studentA), true)
    assert.equal(isUserEligibleForGitHubRollout(facultyA), true)
    assert.equal(isUserEligibleForGitHubRollout(studentA2), false)
    assert.equal(isUserEligibleForGitHubRollout(facultyA2), false)
    assert.equal(isUserEligibleForGitHubRollout(studentCrossInst), false)
    assert.equal(isUserEligibleForGitHubRollout(adminA), false)
  })

  it('5. global rollout mode (all) permits active student and faculty roles only', () => {
    process.env.ATTAINLY_GITHUB_ENABLED = 'true'
    process.env.ATTAINLY_GITHUB_ROLLOUT_MODE = 'all'
    delete process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS

    assert.equal(isUserEligibleForGitHubRollout(studentA), true)
    assert.equal(isUserEligibleForGitHubRollout(studentA2), true)
    assert.equal(isUserEligibleForGitHubRollout(facultyA), true)
    assert.equal(isUserEligibleForGitHubRollout(adminA), false)
  })

  it('6. disabled account cannot resolve an active principal even if allowlisted', () => {
    assert.throws(
      () =>
        resolveActivePrincipalFromRecord({
          id: studentA.userId,
          institutionId: INST_A,
          roleId: 'role_student',
          isActive: false,
          mustChangePassword: false,
          role: {
            key: 'STUDENT',
            rolePermissions: [{ permission: { key: 'student_profile:edit_own' } }],
          },
        }),
      /disabled/i,
    )
  })

  it('7. preserves disconnect capability during restricted rollout when global flag is enabled', () => {
    process.env.ATTAINLY_GITHUB_ENABLED = 'true'
    process.env.ATTAINLY_GITHUB_ROLLOUT_MODE = 'disabled'
    delete process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS

    assert.equal(isUserEligibleForGitHubRollout(studentA), false)
    assert.equal(canUserDisconnectGitHub(studentA), true)

    process.env.ATTAINLY_GITHUB_ROLLOUT_MODE = 'allowlist'
    process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS = `${INST_A}:${facultyA.userId}`
    assert.equal(isUserEligibleForGitHubRollout(studentA), false)
    assert.equal(canUserDisconnectGitHub(studentA), true)
  })

  it('8. service endpoints deny non-allowlisted users directly with 403 and suppress contributions', async () => {
    process.env.ATTAINLY_GITHUB_ENABLED = 'true'
    process.env.ATTAINLY_GITHUB_ROLLOUT_MODE = 'allowlist'
    process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS = `${INST_A}:${facultyA.userId}`

    await assert.rejects(() => listEligibleGitHubRepositories(studentA), /not available/i)
    await assert.rejects(
      () => importSelectedGitHubRepositories(studentA, { target: 'STUDENT', repos: [{ repoId: '123' }] }),
      /not available/i,
    )
    await assert.rejects(
      () => updateGitHubContributionPreferences(studentA, { showContributionGraph: true }),
      /not available/i,
    )
    const cal = await getOrRefreshContributionCalendar(studentA)
    assert.deepEqual(cal, {
      enabled: false,
      calendar: null,
      fetchedAt: null,
      stale: false,
      refreshed: false,
    })

    // Disconnect fails closed only when global flag is FALSE
    process.env.ATTAINLY_GITHUB_ENABLED = 'false'
    await assert.rejects(() => disconnectGitHubAccount(studentA), /disabled/i)
  })

  it('9. all API routes enforce rollout eligibility and callback re-checks eligibility after state consumption', () => {
    const connectSrc = readFileSync(resolve('app/api/github/connect/route.ts'), 'utf8')
    const callbackSrc = readFileSync(resolve('app/api/github/callback/route.ts'), 'utf8')
    const reposSrc = readFileSync(resolve('app/api/github/repositories/route.ts'), 'utf8')
    const prefsSrc = readFileSync(resolve('app/api/github/preferences/route.ts'), 'utf8')
    const disconnectSrc = readFileSync(resolve('app/api/github/disconnect/route.ts'), 'utf8')

    assert.match(connectSrc, /isUserEligibleForGitHubRollout\(principal\)/)
    assert.match(callbackSrc, /isUserEligibleForGitHubRollout\(principal\)/)
    assert.match(callbackSrc, /not_eligible/)
    // Ensure eligibility check happens AFTER state consumption and BEFORE token exchange
    const consumeIdx = callbackSrc.indexOf('consumedAt: null')
    const eligIdx = callbackSrc.indexOf('isUserEligibleForGitHubRollout(principal)')
    const exchangeIdx = callbackSrc.indexOf('exchangeGitHubAuthorizationCode({')
    assert.ok(consumeIdx > 0 && eligIdx > consumeIdx && exchangeIdx > eligIdx)

    assert.equal((reposSrc.match(/isUserEligibleForGitHubRollout\(principal\)/g) ?? []).length, 2)
    assert.equal((prefsSrc.match(/isUserEligibleForGitHubRollout\(principal\)/g) ?? []).length, 2)
    assert.match(disconnectSrc, /canUserDisconnectGitHub\(principal\)/)
  })

  it('10. client components never reference rollout env vars or allowlist secrets', () => {
    const panelSrc = readFileSync(resolve('components/github/connection-panel.tsx'), 'utf8')
    const widgetSrc = readFileSync(resolve('components/github/contribution-widget.tsx'), 'utf8')
    for (const src of [panelSrc, widgetSrc]) {
      assert.doesNotMatch(src, /ATTAINLY_GITHUB_ALLOWED_USER_IDS/)
      assert.doesNotMatch(src, /ATTAINLY_GITHUB_ROLLOUT_MODE/)
      assert.doesNotMatch(src, /ATTAINLY_GITHUB_CLIENT_SECRET/)
      assert.doesNotMatch(src, /ATTAINLY_GITHUB_TOKEN_ENCRYPTION_KEY/)
    }
    assert.match(panelSrc, /disconnectOnly/)
  })
})
