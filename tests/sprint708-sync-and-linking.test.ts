import { describe, it, before, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { Client } from 'pg'
import { prisma } from '../lib/server/db'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'
import {
  applyProjectUpdatesService,
  computeProjectSyncVersion,
  hasSprint708SyncColumns,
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

describe('Sprint 7.0.8 — Real Production Row-Locked Sync, Durable Metadata & Manual Linking', () => {
  let principal: AuthenticatedPrincipal
  let otherPrincipal: AuthenticatedPrincipal
  let studentProfileId: string

  before(async () => {
    await assertSafeDisposablePgTargets(RUNTIME_URL, ADMIN_URL)
    const profile = await prisma.studentProfile.findFirst({
      select: { id: true, institutionId: true, userId: true },
    })
    assert.ok(profile)
    studentProfileId = profile.id
    principal = {
      userId: profile.userId,
      institutionId: profile.institutionId,
      roleId: 'role_student',
      permissions: ['student_profile:edit_own'],
    }
    otherPrincipal = {
      userId: 'other_user_denied',
      institutionId: profile.institutionId,
      roleId: 'role_student',
      permissions: ['student_profile:edit_own'],
    }
  })

  it('detects Sprint 7.0.8 columns on migrated PG17', async () => {
    assert.equal(await hasSprint708SyncColumns(), true)
  })

  it('exercises real applyProjectUpdatesService: stale rejection, row-locked concurrency, and durable baseline persistence', async () => {
    process.env.ATTAINLY_GITHUB_ENABLED = 'true'
    process.env.ATTAINLY_GITHUB_ROLLOUT_MODE = 'allowlist'
    process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS = `${principal.institutionId}:${principal.userId}`

    const ownerGhId = BigInt(999708001)
    const repoId = BigInt(Date.now()) * BigInt(10) + BigInt(1)
    const admin = new Client({ connectionString: ADMIN_URL })
    await admin.connect()

    const proj = await prisma.studentProject.create({
      data: {
        institutionId: principal.institutionId,
        studentProfileId,
        title: 'Sprint 7.0.8 Sync Service Project',
        description: 'Initial manual description',
        techStack: ['React'],
      },
      select: { id: true, title: true, description: true, techStack: true },
    })
    const conn = await prisma.gitHubConnection.upsert({
      where: {
        institutionId_userId: { institutionId: principal.institutionId, userId: principal.userId },
      },
      create: {
        institutionId: principal.institutionId,
        userId: principal.userId,
        githubUserId: ownerGhId,
        githubLogin: 'test-owner-708',
        githubProfileUrl: 'https://github.com/test-owner-708',
        state: 'CONNECTED',
        connectedAt: new Date(),
      },
      update: {
        githubUserId: ownerGhId,
        state: 'CONNECTED',
      },
      select: { id: true },
    })
    const src = await prisma.gitHubProjectSource.create({
      data: {
        institutionId: principal.institutionId,
        ownerUserId: principal.userId,
        githubOwnerId: ownerGhId,
        githubRepoId: repoId,
        repoName: 'sync-service-repo',
        canonicalUrl: 'https://github.com/test-owner-708/sync-service-repo',
        studentProjectId: proj.id,
        visibilityState: 'PROFILE_VISIBLE',
        includeInResume: true,
        ownershipVerifiedAt: new Date(),
      },
      select: { id: true, updatedAt: true },
    })

    try {
      const initialVersion = computeProjectSyncVersion({
        sourceUpdatedAt: src.updatedAt,
        title: proj.title,
        description: proj.description,
        techStack: proj.techStack,
      })

      // 1. Missing/invalid version MUST reject cleanly
      const badVer = await applyProjectUpdatesService(principal, {
        sourceId: src.id,
        expectedSyncVersion: 'not-a-valid-hex',
        description: 'Should fail',
      })
      assert.equal(badVer.ok, false)
      assert.equal(badVer.conflict, true)

      // 2. Cross-user access MUST reject
      const crossUser = await applyProjectUpdatesService(otherPrincipal, {
        sourceId: src.id,
        expectedSyncVersion: initialVersion,
        description: 'Hacked',
      })
      assert.equal(crossUser.ok, false)

      // 3. Tech stack exceeding 12 items MUST reject (no silent truncation!)
      const tooMany = await applyProjectUpdatesService(principal, {
        sourceId: src.id,
        expectedSyncVersion: initialVersion,
        techStack: Array.from({ length: 13 }, (_, i) => `Tech${i + 1}`),
      })
      assert.equal(tooMany.ok, false)
      assert.match(tooMany.error ?? '', /maximum of 12/i)

      // 4. Two concurrent real applyProjectUpdatesService calls using the SAME initialVersion:
      //    exactly ONE succeeds and ONE returns conflict=true!
      const [r1, r2] = await Promise.all([
        applyProjectUpdatesService(principal, {
          sourceId: src.id,
          expectedSyncVersion: initialVersion,
          description: 'Accepted update A',
          techStack: ['React', 'Next.js'],
          removedTechSuggestions: ['JQuery'],
          liveDemoUrl: 'https://demo.example.com',
          contentFingerprint: 'fp_708_abc',
        }),
        applyProjectUpdatesService(principal, {
          sourceId: src.id,
          expectedSyncVersion: initialVersion,
          description: 'Competing update B',
        }),
      ])
      const successes = [r1, r2].filter((r) => r.ok)
      const conflicts = [r1, r2].filter((r) => !r.ok && r.conflict)
      assert.equal(successes.length, 1)
      assert.equal(conflicts.length, 1)

      // 5. Verify durable Sprint 7.0.8 baseline metadata persisted
      const savedSrc = await prisma.gitHubProjectSource.findUnique({
        where: { institutionId_id: { institutionId: principal.institutionId, id: src.id } },
        select: {
          previousSyncedDescription: true,
          previousSyncedTechStack: true,
          removedTechSuggestions: true,
          liveDemoUrl: true,
          contentFingerprint: true,
          lastCheckedAt: true,
        },
      })
      assert.ok(savedSrc?.previousSyncedDescription)
      assert.ok(savedSrc?.lastCheckedAt)
    } finally {
      await admin.query('DELETE FROM "GitHubProjectSource" WHERE "id" = $1', [src.id])
      await admin.query('DELETE FROM "StudentProject" WHERE "id" = $1', [proj.id])
      await admin.query('DELETE FROM "GitHubConnection" WHERE "id" = $1', [conn.id])
      await admin.end()
    }
  })

  it('links, rejects duplicate links, unlinks, and preserves manual project ID and evidence', async () => {
    const admin = new Client({ connectionString: ADMIN_URL })
    await admin.connect()
    const repoId = BigInt(Date.now()) * BigInt(10) + BigInt(2)
    const manual = await prisma.studentProject.create({
      data: {
        institutionId: principal.institutionId,
        studentProfileId,
        title: 'Existing Manual Project 708',
        evidenceUrl: 'https://storage.example.com/evidence.pdf',
      },
      select: { id: true },
    })

    let linkedSourceId: string | undefined
    try {
      const link1 = await linkManualProjectToGitHubService(principal, {
        target: 'STUDENT',
        projectId: manual.id,
        githubOwnerId: BigInt(999708009),
        githubRepoId: repoId,
        repoName: 'manual-link-repo',
        canonicalUrl: 'https://github.com/example/manual-link-repo',
      })
      assert.equal(link1.ok, true)
      assert.ok(link1.sourceId)
      linkedSourceId = link1.sourceId

      // Duplicate link on same project MUST reject
      const dup = await linkManualProjectToGitHubService(principal, {
        target: 'STUDENT',
        projectId: manual.id,
        githubOwnerId: BigInt(999708009),
        githubRepoId: repoId + BigInt(1),
        repoName: 'other-repo',
        canonicalUrl: 'https://github.com/example/other-repo',
      })
      assert.equal(dup.ok, false)

      // Unlink preserves local manual project & evidenceUrl
      const unlinked = await unlinkGitHubProjectSourceService(principal, linkedSourceId!)
      assert.equal(unlinked.ok, true)
      const stillThere = await prisma.studentProject.findUnique({
        where: { institutionId_id: { institutionId: principal.institutionId, id: manual.id } },
        select: { id: true, evidenceUrl: true },
      })
      assert.equal(stillThere?.id, manual.id)
      assert.equal(stillThere?.evidenceUrl, 'https://storage.example.com/evidence.pdf')
    } finally {
      if (linkedSourceId) {
        await admin.query('DELETE FROM "GitHubProjectSource" WHERE "id" = $1', [linkedSourceId])
      }
      await admin.query('DELETE FROM "StudentProject" WHERE "id" = $1', [manual.id])
      await admin.end()
    }
  })
})
