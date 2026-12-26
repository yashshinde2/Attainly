import { describe, it, afterEach, before } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Client } from 'pg'
import { prisma } from '../lib/server/db'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'
import {
  isGitHubContributionsEnabled,
  isGitHubEnabled,
  sanitizeGitHubReturnPath,
} from '../lib/server/github/config'
import {
  filterProjectsForResume,
  getOrRefreshContributionCalendar,
  updateGitHubContributionPreferences,
} from '../lib/server/github/service'

const savedEnv = {
  enabled: process.env.ATTAINLY_GITHUB_ENABLED,
  contrib: process.env.ATTAINLY_GITHUB_CONTRIBUTIONS_ENABLED,
  mode: process.env.ATTAINLY_GITHUB_ROLLOUT_MODE,
  allowlist: process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS,
}

afterEach(() => {
  if (savedEnv.enabled === undefined) delete process.env.ATTAINLY_GITHUB_ENABLED
  else process.env.ATTAINLY_GITHUB_ENABLED = savedEnv.enabled
  if (savedEnv.contrib === undefined) delete process.env.ATTAINLY_GITHUB_CONTRIBUTIONS_ENABLED
  else process.env.ATTAINLY_GITHUB_CONTRIBUTIONS_ENABLED = savedEnv.contrib
  if (savedEnv.mode === undefined) delete process.env.ATTAINLY_GITHUB_ROLLOUT_MODE
  else process.env.ATTAINLY_GITHUB_ROLLOUT_MODE = savedEnv.mode
  if (savedEnv.allowlist === undefined) delete process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS
  else process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS = savedEnv.allowlist
})

describe('Sprint 7.0.3 — Contribution Flag, Resume Privacy & Faculty Projects', () => {
  let principal: AuthenticatedPrincipal
  let studentProfileId: string

  before(async () => {
    await assertSafeDisposablePgTargets(
      process.env.DATABASE_URL ?? 'postgresql://attainly_runtime:attainly_runtime_pw@127.0.0.1:55435/attainly_13d',
      process.env.DIRECT_URL ?? 'postgresql://postgres:postgres@127.0.0.1:55435/attainly_13d',
    )
    const profile = await prisma.studentProfile.findFirst({
      select: { id: true, institutionId: true, userId: true },
    })
    assert.ok(profile, 'Need at least one student profile in isolated PG17 fixture')
    studentProfileId = profile.id
    principal = {
      userId: profile.userId,
      institutionId: profile.institutionId,
      roleId: 'role_student',
      permissions: ['student_profile:edit_own'],
    }
  })

  it('A: evaluates ATTAINLY_GITHUB_CONTRIBUTIONS_ENABLED independently of global flag', () => {
    process.env.ATTAINLY_GITHUB_ENABLED = 'false'
    process.env.ATTAINLY_GITHUB_CONTRIBUTIONS_ENABLED = 'true'
    assert.equal(isGitHubEnabled(), false)
    assert.equal(isGitHubContributionsEnabled(), false)

    process.env.ATTAINLY_GITHUB_ENABLED = 'true'
    process.env.ATTAINLY_GITHUB_CONTRIBUTIONS_ENABLED = 'false'
    assert.equal(isGitHubEnabled(), true)
    assert.equal(isGitHubContributionsEnabled(), false)

    delete process.env.ATTAINLY_GITHUB_CONTRIBUTIONS_ENABLED
    assert.equal(isGitHubContributionsEnabled(), true)
  })

  it('A: suppresses contribution retrieval and rejects enabling when contributions flag is false', async () => {
    process.env.ATTAINLY_GITHUB_ENABLED = 'true'
    process.env.ATTAINLY_GITHUB_CONTRIBUTIONS_ENABLED = 'false'
    process.env.ATTAINLY_GITHUB_ROLLOUT_MODE = 'allowlist'
    process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS = `${principal.institutionId}:${principal.userId}`

    const cal = await getOrRefreshContributionCalendar(principal, true)
    assert.deepEqual(cal, {
      enabled: false,
      calendar: null,
      fetchedAt: null,
      stale: false,
      refreshed: false,
    })

    await assert.rejects(
      () => updateGitHubContributionPreferences(principal, { showContributionGraph: true }),
      /contribution display is currently disabled/i,
    )
    await assert.rejects(
      () => updateGitHubContributionPreferences(principal, { showContributionTotal: true }),
      /contribution display is currently disabled/i,
    )
    await assert.rejects(
      () => updateGitHubContributionPreferences(principal, { showActiveDays: true }),
      /contribution display is currently disabled/i,
    )
  })

  it('B: excludes PRIVATE_REVIEW imported projects from resume even after global GitHub shutdown', async () => {
    const manual = await prisma.studentProject.create({
      data: {
        institutionId: principal.institutionId,
        studentProfileId,
        title: 'Sprint 7.0.3 Manual Project',
      },
      select: { id: true },
    })
    const imported = await prisma.studentProject.create({
      data: {
        institutionId: principal.institutionId,
        studentProfileId,
        title: 'Sprint 7.0.3 Private Imported Project',
      },
      select: { id: true },
    })
    const source = await prisma.gitHubProjectSource.create({
      data: {
        institutionId: principal.institutionId,
        ownerUserId: principal.userId,
        githubOwnerId: BigInt(999703001),
        githubRepoId: BigInt(Date.now()),
        repoName: 'private-review-repo',
        canonicalUrl: 'https://github.com/example/private-review-repo',
        studentProjectId: imported.id,
        visibilityState: 'PRIVATE_REVIEW',
        includeInResume: false,
        ownershipVerifiedAt: new Date(),
      },
      select: { id: true },
    })

    try {
      // Simulate FULL production shutdown & removal from allowlist
      process.env.ATTAINLY_GITHUB_ENABLED = 'false'
      process.env.ATTAINLY_GITHUB_ROLLOUT_MODE = 'disabled'
      delete process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS

      const visible = await filterProjectsForResume(principal, 'STUDENT', [manual, imported])
      assert.deepEqual(
        visible.map((p) => p.id),
        [manual.id],
      )
    } finally {
      await prisma.studentProject.deleteMany({
        where: { institutionId: principal.institutionId, id: { in: [manual.id, imported.id] } },
      })
      const admin = new Client({
        connectionString:
          process.env.DIRECT_URL ?? 'postgresql://postgres:postgres@127.0.0.1:55435/attainly_13d',
      })
      await admin.connect()
      try {
        await admin.query('DELETE FROM "GitHubProjectSource" WHERE "id" = $1', [source.id])
      } finally {
        await admin.end()
      }
    }
  })

  it('B: uses explicit to_regclass schema check without broad catch-all', () => {
    const svcSrc = readFileSync(resolve('lib/server/github/service.ts'), 'utf8')
    assert.match(svcSrc, /to_regclass\('public\."GitHubProjectSource"'\)/)
  })

  it('C: allows /faculty/projects return path and includes faculty project management actions', () => {
    assert.equal(sanitizeGitHubReturnPath('/faculty/projects'), '/faculty/projects')
    const actionsSrc = readFileSync(resolve('app/actions/faculty-projects.ts'), 'utf8')
    assert.match(actionsSrc, /export async function addFacultyProject/)
    assert.match(actionsSrc, /export async function updateFacultyProject/)
    assert.match(actionsSrc, /export async function deleteFacultyProject/)
    assert.match(actionsSrc, /export async function updateGitHubProjectVisibility/)
    assert.match(actionsSrc, /MAX_FEATURED_PROJECTS/)
    const visSrc = readFileSync(resolve('lib/github-visibility.ts'), 'utf8')
    assert.match(visSrc, /MAX_FEATURED_PROJECTS = 6/)
  })
})
