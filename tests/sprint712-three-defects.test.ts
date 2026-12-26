import { describe, it, before, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Client } from 'pg'
import { prisma } from '../lib/server/db'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'
import { compareProjectField } from '../lib/server/github/extractor'
import { filterProjectsForResume } from '../lib/server/github/service'
import {
  applyProjectUpdatesService,
  computeProjectSyncVersion,
  hasUnlinkedAtColumn,
  linkManualProjectToGitHubService,
  unlinkGitHubProjectSourceService,
} from '../lib/server/github/sync-service'

const RUNTIME_URL =
  process.env.DATABASE_URL ??
  'postgresql://attainly_runtime:attainly_runtime_pw@127.0.0.1:55435/attainly_13d'
const ADMIN_URL =
  process.env.DIRECT_URL ??
  process.env.ATTAINLY_PG17_ADMIN_URL ??
  'postgresql://postgres:postgres@127.0.0.1:55435/attainly_13d'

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

describe('Sprint 7.1.2 — Fix 1 (unlinkedAt lifecycle), Fix 2 (baseline), Fix 3 (relink privacy)', () => {
  let studentPrincipal: AuthenticatedPrincipal
  let studentProfileId: string

  before(async () => {
    await assertSafeDisposablePgTargets(RUNTIME_URL, ADMIN_URL)
    const profile = await prisma.studentProfile.findFirst({
      select: { id: true, institutionId: true, userId: true },
    })
    assert.ok(profile)
    studentProfileId = profile.id
    studentPrincipal = {
      userId: profile.userId,
      institutionId: profile.institutionId,
      roleId: 'role_student',
      permissions: ['student_profile:edit_own'],
    }
  })

  it('FIX 1: detects unlinkedAt column and distinguishes intentional unlink from temporary unavailability', async () => {
    assert.equal(await hasUnlinkedAtColumn(), true)
    process.env.ATTAINLY_GITHUB_ENABLED = 'true'
    process.env.ATTAINLY_GITHUB_ROLLOUT_MODE = 'allowlist'
    process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS = `${studentPrincipal.institutionId}:${studentPrincipal.userId}`

    const admin = new Client({ connectionString: ADMIN_URL })
    await admin.connect()
    const ghOwnerId = BigInt(999712001)
    const repoIdA = BigInt(Date.now()) * BigInt(10) + BigInt(1)
    const repoIdB = repoIdA + BigInt(1)

    const proj = await prisma.studentProject.create({
      data: {
        institutionId: studentPrincipal.institutionId,
        studentProfileId,
        title: 'Sprint 7.1.2 Unlink Lifecycle',
        description: 'Manual local description',
        evidenceUrl: 'https://storage.example.com/ev712.pdf',
      },
      select: { id: true, title: true, description: true, techStack: true },
    })
    const conn = await prisma.gitHubConnection.upsert({
      where: {
        institutionId_userId: {
          institutionId: studentPrincipal.institutionId,
          userId: studentPrincipal.userId,
        },
      },
      create: {
        institutionId: studentPrincipal.institutionId,
        userId: studentPrincipal.userId,
        githubUserId: ghOwnerId,
        githubLogin: 'owner-712',
        githubProfileUrl: 'https://github.com/owner-712',
        state: 'CONNECTED',
        connectedAt: new Date(),
      },
      update: { githubUserId: ghOwnerId, state: 'CONNECTED' },
      select: { id: true },
    })

    const srcIds: string[] = []
    try {
      // Link Repo A with PROFILE_VISIBLE
      const link1 = await linkManualProjectToGitHubService(studentPrincipal, {
        target: 'STUDENT',
        projectId: proj.id,
        githubOwnerId: ghOwnerId,
        githubRepoId: repoIdA,
        repoName: 'repo-712-a',
        canonicalUrl: 'https://github.com/owner-712/repo-712-a',
        visibilityState: 'PROFILE_VISIBLE',
        includeInResume: true,
      })
      assert.equal(link1.ok, true)
      srcIds.push(link1.sourceId!)

      // Unlink Repo A -> sets unlinkedAt, forces PRIVATE_REVIEW, preserves availabilityState='AVAILABLE'
      const unlinkRes = await unlinkGitHubProjectSourceService(studentPrincipal, link1.sourceId!)
      assert.equal(unlinkRes.ok, true)
      const afterUnlink = await prisma.gitHubProjectSource.findUnique({
        where: { institutionId_id: { institutionId: studentPrincipal.institutionId, id: link1.sourceId! } },
        select: {
          unlinkedAt: true,
          availabilityState: true,
          visibilityState: true,
          includeInResume: true,
          isFeatured: true,
          updatedAt: true,
        },
      })
      assert.ok(afterUnlink?.unlinkedAt !== null, 'unlinkedAt must be set')
      assert.equal(afterUnlink?.availabilityState, 'AVAILABLE', 'Must NOT clobber availabilityState')
      assert.equal(afterUnlink?.visibilityState, 'PRIVATE_REVIEW')
      assert.equal(afterUnlink?.includeInResume, false)

      // Applying updates to unlinked source MUST fail
      const ver = computeProjectSyncVersion({
        sourceUpdatedAt: afterUnlink!.updatedAt,
        title: proj.title,
        description: proj.description,
        techStack: proj.techStack,
      })
      const blockedApply = await applyProjectUpdatesService(studentPrincipal, {
        sourceId: link1.sourceId!,
        expectedSyncVersion: ver,
        description: 'Should be blocked',
      })
      assert.equal(blockedApply.ok, false)
      assert.match(blockedApply.error ?? '', /unlinked/i)

      // Resume filter MUST still exclude unlinked private project even with global flag disabled
      process.env.ATTAINLY_GITHUB_ENABLED = 'false'
      const filtered = await filterProjectsForResume(studentPrincipal, 'STUDENT', [proj])
      assert.equal(filtered.length, 0)

      // FIX 3: Relink SAME repo privately -> MUST apply PRIVATE_REVIEW & includeInResume=false & clear unlinkedAt!
      const relinkPrivate = await linkManualProjectToGitHubService(studentPrincipal, {
        target: 'STUDENT',
        projectId: proj.id,
        githubOwnerId: ghOwnerId,
        githubRepoId: repoIdA,
        repoName: 'repo-712-a',
        canonicalUrl: 'https://github.com/owner-712/repo-712-a',
        visibilityState: 'PRIVATE_REVIEW',
        includeInResume: true, // must be forced false because PRIVATE_REVIEW
      })
      assert.equal(relinkPrivate.ok, true)
      const afterRelink = await prisma.gitHubProjectSource.findUnique({
        where: { institutionId_id: { institutionId: studentPrincipal.institutionId, id: relinkPrivate.sourceId! } },
        select: { unlinkedAt: true, visibilityState: true, includeInResume: true },
      })
      assert.equal(afterRelink?.unlinkedAt, null)
      assert.equal(afterRelink?.visibilityState, 'PRIVATE_REVIEW')
      assert.equal(afterRelink?.includeInResume, false)

      // D02: Unlink again and verify linking a DIFFERENT repo (Repo B) is safely blocked
      // when the project retains a PRIVATE_REVIEW unlinked repository record (no silent privacy loss!).
      await unlinkGitHubProjectSourceService(studentPrincipal, relinkPrivate.sourceId!)
      const linkB = await linkManualProjectToGitHubService(studentPrincipal, {
        target: 'STUDENT',
        projectId: proj.id,
        githubOwnerId: ghOwnerId,
        githubRepoId: repoIdB,
        repoName: 'repo-712-b',
        canonicalUrl: 'https://github.com/owner-712/repo-712-b',
        visibilityState: 'PRIVATE_REVIEW',
        includeInResume: false,
      })
      assert.equal(linkB.ok, false)
      assert.match(linkB.error ?? '', /private unlinked repository/i)
      // Original project MUST remain excluded from resumes/CVs
      const stillPrivate = await filterProjectsForResume(studentPrincipal, 'STUDENT', [proj])
      assert.equal(stillPrivate.length, 0)
    } finally {
      if (srcIds.length > 0) {
        await admin.query('DELETE FROM "GitHubProjectSource" WHERE "id" = ANY($1::text[])', [srcIds])
      }
      await admin.query('DELETE FROM "StudentProject" WHERE "id" = $1', [proj.id])
      await admin.query('DELETE FROM "GitHubConnection" WHERE "id" = $1', [conn.id])
      await admin.end()
    }
  })

  it('FIX 2: preserves original import baseline (A vs B vs C) and sends baseline fields from connection-panel', () => {
    // User edited A -> B during import; remote still returns A -> NO false remote update!
    assert.equal(compareProjectField('B', 'A', 'A').decision, 'USER_MODIFIED_PRESERVE')
    // Remote later changes to C -> CONFLICT_REVIEW (user chooses B or C)!
    assert.equal(compareProjectField('B', 'A', 'C').decision, 'CONFLICT_REVIEW')

    const panelSrc = readFileSync(resolve('components/github/connection-panel.tsx'), 'utf8')
    assert.match(panelSrc, /baselineDescription: d\.baselineDescription/)
    assert.match(panelSrc, /baselineTechStack: d\.baselineTechStack/)
  })

  it('FIX 3: concurrent duplicate manual project links allow strictly one winner', async () => {
    const admin = new Client({ connectionString: ADMIN_URL })
    await admin.connect()
    const proj = await prisma.studentProject.create({
      data: {
        institutionId: studentPrincipal.institutionId,
        studentProfileId,
        title: 'Concurrent Link Test 712',
      },
      select: { id: true },
    })
    const baseRepo = BigInt(Date.now()) * BigInt(10) + BigInt(50)
    const createdSrcIds: string[] = []
    try {
      const [a, b] = await Promise.all([
        linkManualProjectToGitHubService(studentPrincipal, {
          target: 'STUDENT',
          projectId: proj.id,
          githubOwnerId: BigInt(999712009),
          githubRepoId: baseRepo,
          repoName: 'dup-a',
          canonicalUrl: 'https://github.com/owner/dup-a',
        }),
        linkManualProjectToGitHubService(studentPrincipal, {
          target: 'STUDENT',
          projectId: proj.id,
          githubOwnerId: BigInt(999712009),
          githubRepoId: baseRepo + BigInt(1),
          repoName: 'dup-b',
          canonicalUrl: 'https://github.com/owner/dup-b',
        }),
      ])
      if (a.sourceId) createdSrcIds.push(a.sourceId)
      if (b.sourceId) createdSrcIds.push(b.sourceId)
      assert.equal([a, b].filter((r) => r.ok).length, 1)
    } finally {
      if (createdSrcIds.length > 0) {
        await admin.query('DELETE FROM "GitHubProjectSource" WHERE "id" = ANY($1::text[])', [createdSrcIds])
      }
      await admin.query('DELETE FROM "StudentProject" WHERE "id" = $1', [proj.id])
      await admin.end()
    }
  })
})
