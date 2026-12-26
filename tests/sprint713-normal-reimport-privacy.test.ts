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

describe('Sprint 7.1.3 — Normal Re-Import Privacy Protection (Student & Faculty)', () => {
  before(async () => {
    await assertSafeDisposablePgTargets(RUNTIME_URL, ADMIN_URL)
  })

  for (const target of ['STUDENT', 'FACULTY'] as const) {
    it(`${target}: blocks normal re-import after unlink when original private project exists; allows re-import after deletion`, async () => {
      const profile =
        target === 'STUDENT'
          ? await prisma.studentProfile.findFirst({ select: { id: true, institutionId: true, userId: true } })
          : await prisma.facultyProfile.findFirst({ select: { id: true, institutionId: true, userId: true } })
      assert.ok(profile, `Need at least one ${target} profile in isolated PG17`)

      const principal: AuthenticatedPrincipal = {
        userId: profile.userId,
        institutionId: profile.institutionId,
        roleId: target === 'STUDENT' ? 'role_student' : 'role_faculty',
        permissions: [target === 'STUDENT' ? 'student_profile:edit_own' : 'faculty_profile:edit_own'],
      }

      const ghOwnerId = BigInt(target === 'STUDENT' ? 999713101 : 999713202)
      const ghRepoId = BigInt(Date.now()) * BigInt(10) + BigInt(target === 'STUDENT' ? 1 : 2)
      const repoName = `reimport-priv-${target.toLowerCase()}`
      const encKey = Buffer.from(TEST_ENC_KEY_HEX, 'hex')

      process.env.ATTAINLY_GITHUB_ENABLED = 'true'
      process.env.ATTAINLY_GITHUB_ROLLOUT_MODE = 'allowlist'
      process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS = `${principal.institutionId}:${principal.userId}`
      process.env.ATTAINLY_GITHUB_CLIENT_ID = 'test-client-id'
      process.env.ATTAINLY_GITHUB_CLIENT_SECRET = 'test-client-secret'
      process.env.ATTAINLY_GITHUB_CALLBACK_URL = 'http://127.0.0.1:3000/api/github/callback'
      process.env.ATTAINLY_GITHUB_TOKEN_ENCRYPTION_KEY = TEST_ENC_KEY_HEX

      // Controlled GitHub provider HTTP fixture (does NOT mock Attainly services!)
      globalThis.fetch = async (urlInput) => {
        const u = String(urlInput)
        if (u.includes(`/repositories/${ghRepoId.toString()}`)) {
          return new Response(
            JSON.stringify({
              id: Number(ghRepoId),
              name: repoName,
              full_name: `test-owner/${repoName}`,
              owner: { id: Number(ghOwnerId), login: 'test-owner' },
              description: 'Private test repo description',
              html_url: `https://github.com/test-owner/${repoName}`,
              homepage: null,
              language: 'TypeScript',
              topics: [],
              private: false,
              fork: false,
              mirror_url: null,
              archived: false,
              size: 42,
              updated_at: '2026-12-26T10:00:00Z',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        return new Response('Not found', { status: 404 })
      }

      const admin = new Client({ connectionString: ADMIN_URL })
      await admin.connect()
      const conn = await prisma.gitHubConnection.upsert({
        where: {
          institutionId_userId: { institutionId: principal.institutionId, userId: principal.userId },
        },
        create: {
          institutionId: principal.institutionId,
          userId: principal.userId,
          githubUserId: ghOwnerId,
          githubLogin: 'test-owner',
          githubProfileUrl: 'https://github.com/test-owner',
          accessTokenEncrypted: encryptGitHubSecret(
            'ghu_test_token_value',
            encKey,
            tokenAad(principal.institutionId, principal.userId, 'access'),
          ),
          state: 'CONNECTED',
          connectedAt: new Date(),
        },
        update: {
          githubUserId: ghOwnerId,
          accessTokenEncrypted: encryptGitHubSecret(
            'ghu_test_token_value',
            encKey,
            tokenAad(principal.institutionId, principal.userId, 'access'),
          ),
          state: 'CONNECTED',
        },
        select: { id: true },
      })

      let sourceId: string | undefined
      let origProjectId: string | undefined
      let reimportedProjectId: string | undefined

      try {
        // A. Normal initial import (PRIVATE_REVIEW default)
        const imp1 = await importSelectedGitHubRepositories(principal, {
          target,
          repos: [{ repoId: ghRepoId.toString(), title: `Priv ${target} Repo`, visibilityState: 'PRIVATE_REVIEW' }],
        })
        assert.deepEqual(imp1.imported, [repoName])
        assert.equal(imp1.skipped.length, 0)

        const src1 = await prisma.gitHubProjectSource.findUnique({
          where: {
            institutionId_githubOwnerId_githubRepoId: {
              institutionId: principal.institutionId,
              githubOwnerId: ghOwnerId,
              githubRepoId: ghRepoId,
            },
          },
          select: { id: true, studentProjectId: true, facultyProjectId: true },
        })
        assert.ok(src1)
        sourceId = src1.id
        origProjectId = target === 'STUDENT' ? src1.studentProjectId! : src1.facultyProjectId!
        assert.ok(origProjectId)

        // B. Unlink Repository A
        const unlinked = await unlinkGitHubProjectSourceService(principal, sourceId)
        assert.equal(unlinked.ok, true)

        // C. Attempt NORMAL re-import while original private project still exists -> MUST BE BLOCKED!
        const imp2 = await importSelectedGitHubRepositories(principal, {
          target,
          repos: [{ repoId: ghRepoId.toString(), title: `Dup ${target} Repo`, visibilityState: 'PROFILE_VISIBLE' }],
        })
        assert.equal(imp2.imported.length, 0)
        assert.equal(imp2.skipped.length, 1)
        assert.match(imp2.skipped[0].reason, /Relink GitHub/i)

        // D & E & F. No duplicate project created; original private project STILL excluded from resume/CV!
        const afterBlock = await prisma.gitHubProjectSource.findUnique({
          where: { institutionId_id: { institutionId: principal.institutionId, id: sourceId } },
          select: { studentProjectId: true, facultyProjectId: true, visibilityState: true, includeInResume: true },
        })
        assert.equal(target === 'STUDENT' ? afterBlock?.studentProjectId : afterBlock?.facultyProjectId, origProjectId)
        assert.equal(afterBlock?.visibilityState, 'PRIVATE_REVIEW')
        assert.equal(afterBlock?.includeInResume, false)
        const filtered = await filterProjectsForResume(principal, target, [{ id: origProjectId }])
        assert.equal(filtered.length, 0)

        // I. Delete the original local project legitimately (ON DELETE SET NULL nulls only FK column)
        if (target === 'STUDENT') {
          await prisma.studentProject.delete({
            where: { institutionId_id: { institutionId: principal.institutionId, id: origProjectId } },
          })
        } else {
          await prisma.facultyProject.delete({
            where: { institutionId_id: { institutionId: principal.institutionId, id: origProjectId } },
          })
        }

        // J. Subsequent normal re-import MUST now succeed cleanly with default PRIVATE_REVIEW!
        const imp3 = await importSelectedGitHubRepositories(principal, {
          target,
          repos: [{ repoId: ghRepoId.toString(), title: `Reimported ${target} Repo` }],
        })
        assert.deepEqual(imp3.imported, [repoName])
        const src3 = await prisma.gitHubProjectSource.findUnique({
          where: { institutionId_id: { institutionId: principal.institutionId, id: sourceId } },
          select: { studentProjectId: true, facultyProjectId: true, visibilityState: true, unlinkedAt: true },
        })
        reimportedProjectId = target === 'STUDENT' ? src3?.studentProjectId ?? undefined : src3?.facultyProjectId ?? undefined
        assert.ok(reimportedProjectId)
        assert.notEqual(reimportedProjectId, origProjectId)
        assert.equal(src3?.visibilityState, 'PRIVATE_REVIEW')
        assert.equal(src3?.unlinkedAt, null)
      } finally {
        if (sourceId) {
          await admin.query('DELETE FROM "GitHubProjectSource" WHERE "id" = $1', [sourceId])
        }
        if (origProjectId) {
          await admin.query(
            target === 'STUDENT'
              ? 'DELETE FROM "StudentProject" WHERE "id" = $1'
              : 'DELETE FROM "FacultyProject" WHERE "id" = $1',
            [origProjectId],
          )
        }
        if (reimportedProjectId) {
          await admin.query(
            target === 'STUDENT'
              ? 'DELETE FROM "StudentProject" WHERE "id" = $1'
              : 'DELETE FROM "FacultyProject" WHERE "id" = $1',
            [reimportedProjectId],
          )
        }
        await admin.query('DELETE FROM "GitHubConnection" WHERE "id" = $1', [conn.id])
        await admin.end()
      }
    })
  }
})
