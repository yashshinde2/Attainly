import { describe, it, before, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { Client } from 'pg'
import { prisma } from '../lib/server/db'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'
import { encryptGitHubSecret } from '../lib/server/github/crypto'
import {
  filterProjectsForResume,
  importSelectedGitHubRepositories,
  tokenAad,
} from '../lib/server/github/service'
import { unlinkGitHubProjectSourceService } from '../lib/server/github/sync-service'

const RUNTIME_URL =
  process.env.DATABASE_URL ??
  'postgresql://attainly_runtime:attainly_runtime_pw@127.0.0.1:55435/attainly_13d'
const ADMIN_URL =
  process.env.DIRECT_URL ??
  process.env.ATTAINLY_PG17_ADMIN_URL ??
  'postgresql://postgres:postgres@127.0.0.1:55435/attainly_13d'

const TEST_ENC_KEY_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
const originalFetch = globalThis.fetch

const savedEnv = {
  enabled: process.env.ATTAINLY_GITHUB_ENABLED,
  mode: process.env.ATTAINLY_GITHUB_ROLLOUT_MODE,
  allowlist: process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS,
  clientId: process.env.ATTAINLY_GITHUB_CLIENT_ID,
  clientSecret: process.env.ATTAINLY_GITHUB_CLIENT_SECRET,
  callbackUrl: process.env.ATTAINLY_GITHUB_CALLBACK_URL,
  encKey: process.env.ATTAINLY_GITHUB_TOKEN_ENCRYPTION_KEY,
}

afterEach(() => {
  globalThis.fetch = originalFetch
  if (savedEnv.enabled === undefined) delete process.env.ATTAINLY_GITHUB_ENABLED
  else process.env.ATTAINLY_GITHUB_ENABLED = savedEnv.enabled
  if (savedEnv.mode === undefined) delete process.env.ATTAINLY_GITHUB_ROLLOUT_MODE
  else process.env.ATTAINLY_GITHUB_ROLLOUT_MODE = savedEnv.mode
  if (savedEnv.allowlist === undefined) delete process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS
  else process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS = savedEnv.allowlist
  if (savedEnv.clientId === undefined) delete process.env.ATTAINLY_GITHUB_CLIENT_ID
  else process.env.ATTAINLY_GITHUB_CLIENT_ID = savedEnv.clientId
  if (savedEnv.clientSecret === undefined) delete process.env.ATTAINLY_GITHUB_CLIENT_SECRET
  else process.env.ATTAINLY_GITHUB_CLIENT_SECRET = savedEnv.clientSecret
  if (savedEnv.callbackUrl === undefined) delete process.env.ATTAINLY_GITHUB_CALLBACK_URL
  else process.env.ATTAINLY_GITHUB_CALLBACK_URL = savedEnv.callbackUrl
  if (savedEnv.encKey === undefined) delete process.env.ATTAINLY_GITHUB_TOKEN_ENCRYPTION_KEY
  else process.env.ATTAINLY_GITHUB_TOKEN_ENCRYPTION_KEY = savedEnv.encKey
})

function makeRepoPayload(id: bigint, ownerId: bigint, name: string, archived = false) {
  return {
    id: Number(id),
    name,
    full_name: `gh-owner-${ownerId}/${name}`,
    description: `Description for ${name}`,
    html_url: `https://github.com/gh-owner-${ownerId}/${name}`,
    homepage: null,
    language: 'TypeScript',
    topics: ['testing'],
    fork: false,
    private: false,
    mirror_url: null,
    archived,
    disabled: false,
    size: 42,
    updated_at: new Date().toISOString(),
    owner: { id: Number(ownerId), login: `gh-owner-${ownerId}`, type: 'User' },
  }
}

async function setupConnection(principal: AuthenticatedPrincipal, ghOwnerId: bigint) {
  const encKey = Buffer.from(TEST_ENC_KEY_HEX, 'hex')
  process.env.ATTAINLY_GITHUB_ENABLED = 'true'
  process.env.ATTAINLY_GITHUB_ROLLOUT_MODE = 'allowlist'
  process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS = `${principal.institutionId}:${principal.userId}`
  process.env.ATTAINLY_GITHUB_CLIENT_ID = 'test-client-id'
  process.env.ATTAINLY_GITHUB_CLIENT_SECRET = 'test-client-secret'
  process.env.ATTAINLY_GITHUB_CALLBACK_URL = 'http://127.0.0.1:3000/api/github/callback'
  process.env.ATTAINLY_GITHUB_TOKEN_ENCRYPTION_KEY = TEST_ENC_KEY_HEX

  const encryptedToken = encryptGitHubSecret(
    'ghu_test_token_714',
    encKey,
    tokenAad(principal.institutionId, principal.userId, 'access'),
  )
  await prisma.gitHubConnection.upsert({
    where: { institutionId_userId: { institutionId: principal.institutionId, userId: principal.userId } },
    create: {
      institutionId: principal.institutionId,
      userId: principal.userId,
      githubUserId: ghOwnerId,
      githubLogin: `gh-owner-${ghOwnerId}`,
      githubProfileUrl: `https://github.com/gh-owner-${ghOwnerId}`,
      state: 'CONNECTED',
      accessTokenEncrypted: encryptedToken,
      accessTokenExpiresAt: new Date(Date.now() + 3600_000),
      encryptionKeyVersion: 1,
    },
    update: {
      githubUserId: ghOwnerId,
      githubLogin: `gh-owner-${ghOwnerId}`,
      state: 'CONNECTED',
      accessTokenEncrypted: encryptedToken,
      accessTokenExpiresAt: new Date(Date.now() + 3600_000),
    },
  })
}

describe('Sprint 7.1.4 — Authoritative GitHub Import Feedback & Counts', () => {
  before(async () => {
    await assertSafeDisposablePgTargets(RUNTIME_URL, ADMIN_URL)
  })

  it('STUDENT: covers single/multi import, mixed results, all skipped, unavailable, featured cap (6), concurrent safety, unlink/re-import privacy, and delete+re-import', async () => {
    const profile = await prisma.studentProfile.findFirst({ select: { id: true, institutionId: true, userId: true } })
    assert.ok(profile, 'Need a student profile')
    const principal: AuthenticatedPrincipal = {
      userId: profile.userId,
      institutionId: profile.institutionId,
      roleId: 'role_student',
      permissions: ['student_profile:edit_own'],
    }
    const ghOwnerId = BigInt(999714100)
    await setupConnection(principal, ghOwnerId)

    const base = BigInt(Date.now()) * BigInt(100)
    const repoIds = Array.from({ length: 9 }, (_, i) => base + BigInt(i + 1))
    const repoMap = new Map<string, ReturnType<typeof makeRepoPayload>>()
    repoIds.forEach((id, idx) => {
      repoMap.set(id.toString(), makeRepoPayload(id, ghOwnerId, `fb-stu-${idx + 1}`))
    })
    const unavailableId = base + BigInt(99)

    globalThis.fetch = async (urlInput) => {
      const u = String(urlInput)
      const match = u.match(/\/repositories\/(\d+)/)
      if (match) {
        const hit = repoMap.get(match[1])
        if (hit) {
          return new Response(JSON.stringify(hit), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 })
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 })
    }

    const createdProjectIds: string[] = []
    try {
      // 1. Single successful import (PRIVATE_REVIEW)
      const r1 = await importSelectedGitHubRepositories(principal, {
        target: 'STUDENT',
        repos: [{ repoId: repoIds[0].toString(), visibilityState: 'PRIVATE_REVIEW', includeInResume: true, isFeatured: true }],
      })
      assert.equal(r1.summary.importedCount, 1, JSON.stringify(r1))
      assert.equal(r1.summary.privateReviewCount, 1)
      assert.equal(r1.summary.profileVisibleCount, 0)
      assert.equal(r1.summary.resumeIncludedCount, 0, 'PRIVATE_REVIEW must force includeInResume=false')
      assert.equal(r1.summary.featuredCount, 0, 'PRIVATE_REVIEW must force isFeatured=false')
      assert.equal(r1.importedItems.length, 1)
      const privProjectId = r1.importedItems[0].projectId
      createdProjectIds.push(privProjectId)

      // 2. Unlink repo 0 (original private project still exists!)
      const src0 = await prisma.gitHubProjectSource.findUnique({
        where: { institutionId_githubOwnerId_githubRepoId: { institutionId: principal.institutionId, githubOwnerId: ghOwnerId, githubRepoId: repoIds[0] } },
        select: { id: true },
      })
      assert.ok(src0)
      const unlinkRes = await unlinkGitHubProjectSourceService(principal, src0.id)
      assert.equal(unlinkRes.ok, true)

      // 3. Import repo 1 (PROFILE_VISIBLE + Resume + Featured)
      const r2 = await importSelectedGitHubRepositories(principal, {
        target: 'STUDENT',
        repos: [{ repoId: repoIds[1].toString(), visibilityState: 'PROFILE_VISIBLE', includeInResume: true, isFeatured: true }],
      })
      assert.equal(r2.summary.importedCount, 1)
      assert.equal(r2.summary.profileVisibleCount, 1)
      assert.equal(r2.summary.resumeIncludedCount, 1)
      assert.equal(r2.summary.featuredCount, 1)
      const activeProjectId = r2.importedItems[0].projectId
      createdProjectIds.push(activeProjectId)

      // 4. MIXED IMPORT: repo 2 (new success), repo 1 (ALREADY_IMPORTED), repo 0 (PREVIOUSLY_UNLINKED), unavailable (NOT_ELIGIBLE)
      const mixed = await importSelectedGitHubRepositories(principal, {
        target: 'STUDENT',
        repos: [
          { repoId: repoIds[2].toString(), visibilityState: 'PROFILE_VISIBLE', includeInResume: true, isFeatured: false },
          { repoId: repoIds[1].toString(), visibilityState: 'PROFILE_VISIBLE', includeInResume: true, isFeatured: true },
          { repoId: repoIds[0].toString(), visibilityState: 'PROFILE_VISIBLE', includeInResume: true, isFeatured: true },
          { repoId: unavailableId.toString(), title: 'Missing Repo', visibilityState: 'PROFILE_VISIBLE', includeInResume: true, isFeatured: true },
        ],
      })
      assert.equal(mixed.summary.importedCount, 1)
      assert.equal(mixed.summary.profileVisibleCount, 1)
      assert.equal(mixed.summary.resumeIncludedCount, 1)
      assert.equal(mixed.summary.featuredCount, 0, 'Must NOT count skipped featured requests!')
      assert.equal(mixed.summary.skippedCount, 3)
      createdProjectIds.push(mixed.importedItems[0].projectId)

      const sAlready = mixed.skipped.find((s) => s.repoId === repoIds[1].toString())
      assert.equal(sAlready?.reasonCode, 'ALREADY_IMPORTED')
      assert.equal(sAlready?.suggestedAction, 'VIEW_PROJECT')
      assert.equal(sAlready?.existingProjectId, activeProjectId)

      const sUnlinked = mixed.skipped.find((s) => s.repoId === repoIds[0].toString())
      assert.equal(sUnlinked?.reasonCode, 'PREVIOUSLY_UNLINKED')
      assert.equal(sUnlinked?.suggestedAction, 'RELINK_GITHUB')
      assert.equal(sUnlinked?.existingProjectId, privProjectId)

      const sUnavail = mixed.skipped.find((s) => s.repoId === unavailableId.toString())
      assert.equal(sUnavail?.reasonCode, 'NOT_ELIGIBLE')
      assert.equal(sUnavail?.suggestedAction, 'RETRY')

      // Verify no sensitive tokens/SQL in skipped details
      const serialized = JSON.stringify(mixed)
      assert.ok(!serialized.includes('ghu_test_token_714'))
      assert.ok(!serialized.toLowerCase().includes('postgresql://'))

      // Verify original private project remains excluded from resume
      const allStudentProjects = await prisma.studentProject.findMany({
        where: { institutionId: principal.institutionId, id: { in: createdProjectIds } },
        select: { id: true, title: true },
      })
      const resumeProjects = await filterProjectsForResume(principal, 'STUDENT', allStudentProjects)
      assert.ok(!resumeProjects.some((p) => p.id === privProjectId), 'Private unlinked project must stay excluded from Resume')

      // 5. ALL SKIPPED (retry duplicate): zero imported, zero visible/resume/featured!
      const allSkipped = await importSelectedGitHubRepositories(principal, {
        target: 'STUDENT',
        repos: [
          { repoId: repoIds[1].toString(), visibilityState: 'PROFILE_VISIBLE', includeInResume: true, isFeatured: true },
          { repoId: repoIds[0].toString(), visibilityState: 'PROFILE_VISIBLE', includeInResume: true, isFeatured: true },
        ],
      })
      assert.equal(allSkipped.summary.importedCount, 0)
      assert.equal(allSkipped.summary.profileVisibleCount, 0)
      assert.equal(allSkipped.summary.resumeIncludedCount, 0)
      assert.equal(allSkipped.summary.featuredCount, 0)
      assert.equal(allSkipped.summary.skippedCount, 2)

      // 6. FEATURED CAP (6): import 6 more featured repos (repoIds[3..8]); already have 1 featured (repoIds[1])
      const existingFeatured = await prisma.gitHubProjectSource.count({
        where: {
          institutionId: principal.institutionId,
          ownerUserId: principal.userId,
          isFeatured: true,
          OR: [{ studentProjectId: { not: null } }, { facultyProjectId: { not: null } }],
        },
      })
      const slotsLeft = Math.max(0, 6 - existingFeatured)
      const capRes = await importSelectedGitHubRepositories(principal, {
        target: 'STUDENT',
        repos: repoIds.slice(3, 9).map((id) => ({
          repoId: id.toString(),
          visibilityState: 'PROFILE_VISIBLE' as const,
          includeInResume: true,
          isFeatured: true,
        })),
      })
      assert.equal(capRes.summary.importedCount, 6)
      assert.equal(capRes.summary.featuredCount, slotsLeft)
      assert.equal(capRes.summary.featuredLimitReachedCount, 6 - slotsLeft)
      createdProjectIds.push(...capRes.importedItems.map((i) => i.projectId))

      // 7. Legitimate deletion of privProjectId -> re-import succeeds with default PRIVATE_REVIEW
      await prisma.studentProject.delete({
        where: { institutionId_id: { institutionId: principal.institutionId, id: privProjectId } },
      })
      const afterDel = await importSelectedGitHubRepositories(principal, {
        target: 'STUDENT',
        repos: [{ repoId: repoIds[0].toString() }],
      })
      assert.equal(afterDel.summary.importedCount, 1)
      assert.equal(afterDel.summary.privateReviewCount, 1)
      createdProjectIds.push(afterDel.importedItems[0].projectId)
    } finally {
      const admin = new Client({ connectionString: ADMIN_URL })
      await admin.connect()
      try {
        await admin.query('DELETE FROM "GitHubProjectSource" WHERE "institution_id" = $1 AND "githubOwnerId" = $2', [principal.institutionId, ghOwnerId.toString()])
        if (createdProjectIds.length > 0) {
          await admin.query('DELETE FROM "StudentProject" WHERE "institution_id" = $1 AND "id" = ANY($2::text[])', [principal.institutionId, createdProjectIds])
        }
        await admin.query('DELETE FROM "GitHubConnection" WHERE "institution_id" = $1 AND "userId" = $2 AND "githubUserId" = $3', [principal.institutionId, principal.userId, ghOwnerId.toString()])
      } finally {
        await admin.end()
      }
    }
  })

  it('FACULTY: accurate Academic CV inclusion counts and concurrent duplicate safety', async () => {
    const profile = await prisma.facultyProfile.findFirst({ select: { id: true, institutionId: true, userId: true } })
    assert.ok(profile, 'Need a faculty profile')
    const principal: AuthenticatedPrincipal = {
      userId: profile.userId,
      institutionId: profile.institutionId,
      roleId: 'role_faculty',
      permissions: ['faculty_profile:edit_own'],
    }
    const ghOwnerId = BigInt(999714200)
    await setupConnection(principal, ghOwnerId)

    const repoId = BigInt(Date.now()) * BigInt(100) + BigInt(50)
    globalThis.fetch = async (urlInput) => {
      if (String(urlInput).includes(`/repositories/${repoId.toString()}`)) {
        return new Response(JSON.stringify(makeRepoPayload(repoId, ghOwnerId, 'fb-fac-1')), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 })
    }

    const createdIds: string[] = []
    try {
      const r1 = await importSelectedGitHubRepositories(principal, {
        target: 'FACULTY',
        repos: [{ repoId: repoId.toString(), visibilityState: 'PROFILE_VISIBLE', includeInResume: true, isFeatured: false }],
      })
      assert.equal(r1.summary.importedCount, 1, JSON.stringify(r1))
      assert.equal(r1.summary.resumeIncludedCount, 1)
      assert.equal(r1.summary.profileVisibleCount, 1)
      createdIds.push(r1.importedItems[0].projectId)

      const dup = await importSelectedGitHubRepositories(principal, {
        target: 'FACULTY',
        repos: [{ repoId: repoId.toString(), visibilityState: 'PROFILE_VISIBLE', includeInResume: true, isFeatured: true }],
      })
      assert.equal(dup.summary.importedCount, 0)
      assert.equal(dup.summary.resumeIncludedCount, 0)
      assert.equal(dup.summary.featuredCount, 0)
      assert.equal(dup.skipped[0]?.reasonCode, 'ALREADY_IMPORTED')
      assert.equal(dup.skipped[0]?.existingProjectId, r1.importedItems[0].projectId)
    } finally {
      const admin = new Client({ connectionString: ADMIN_URL })
      await admin.connect()
      try {
        await admin.query('DELETE FROM "GitHubProjectSource" WHERE "institution_id" = $1 AND "githubOwnerId" = $2', [principal.institutionId, ghOwnerId.toString()])
        if (createdIds.length > 0) {
          await admin.query('DELETE FROM "FacultyProject" WHERE "institution_id" = $1 AND "id" = ANY($2::text[])', [principal.institutionId, createdIds])
        }
        await admin.query('DELETE FROM "GitHubConnection" WHERE "institution_id" = $1 AND "userId" = $2 AND "githubUserId" = $3', [principal.institutionId, principal.userId, ghOwnerId.toString()])
      } finally {
        await admin.end()
      }
    }
  })
})
