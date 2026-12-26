import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { describe, it } from 'node:test'
import { Client } from 'pg'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'
import {
  decryptGitHubSecret,
  encryptGitHubSecret,
  generateOAuthState,
  generatePkcePair,
  hashOAuthState,
} from '../lib/server/github/crypto'
import {
  isGitHubEnabled,
  parseEncryptionKey,
  sanitizeGitHubReturnPath,
} from '../lib/server/github/config'
import {
  evaluateRepositoryEligibility,
  readableProjectTitleFromRepoName,
  sanitizeHomepageUrl,
  type GitHubRepoRecord,
} from '../lib/server/github/client'

const RUNTIME_URL =
  process.env.DATABASE_URL ??
  'postgresql://attainly_runtime:ci_pg17_runtime_pw@127.0.0.1:55435/attainly_13d'
const ADMIN_URL =
  process.env.DIRECT_URL ??
  process.env.ATTAINLY_PG17_ADMIN_URL ??
  process.env.ADMIN_DATABASE_URL ??
  'postgresql://postgres:postgres@127.0.0.1:55435/attainly_13d'

function makeRepo(overrides: Partial<GitHubRepoRecord> = {}): GitHubRepoRecord {
  return {
    id: BigInt(101),
    ownerId: BigInt(999),
    name: 'attainly-web',
    fullName: 'dev/attainly-web',
    description: 'Institutional platform',
    htmlUrl: 'https://github.com/dev/attainly-web',
    homepage: 'https://attainly.example.com',
    language: 'TypeScript',
    topics: ['nextjs', 'postgres'],
    isPrivate: false,
    isFork: false,
    isMirror: false,
    isArchived: false,
    size: 420,
    updatedAt: '2026-12-20T00:00:00Z',
    ...overrides,
  }
}

describe('Sprint 7.0 — GitHub Integration Security & Schema', () => {
  it('defaults ATTAINLY_GITHUB_ENABLED to false and allowlists callback return paths', () => {
    const prev = process.env.ATTAINLY_GITHUB_ENABLED
    delete process.env.ATTAINLY_GITHUB_ENABLED
    assert.equal(isGitHubEnabled(), false)
    process.env.ATTAINLY_GITHUB_ENABLED = 'true'
    assert.equal(isGitHubEnabled(), true)
    if (prev === undefined) delete process.env.ATTAINLY_GITHUB_ENABLED
    else process.env.ATTAINLY_GITHUB_ENABLED = prev

    assert.equal(sanitizeGitHubReturnPath('/student/projects'), '/student/projects')
    assert.equal(sanitizeGitHubReturnPath('/faculty/profile'), '/faculty/profile')
    assert.equal(sanitizeGitHubReturnPath('https://evil.example.com'), '/student/projects')
    assert.equal(sanitizeGitHubReturnPath('/admin/settings'), '/student/projects')
  })

  it('encrypts secrets with AES-256-GCM, unique nonces, and strict AAD binding', () => {
    const key = randomBytes(32)
    const aadA = 'inst_1:user_a:github:access'
    const aadB = 'inst_1:user_b:github:access'
    const c1 = encryptGitHubSecret('ghu_test_token_12345', key, aadA)
    const c2 = encryptGitHubSecret('ghu_test_token_12345', key, aadA)
    assert.notEqual(c1, c2, 'Each encryption must use a fresh random IV')
    assert.ok(!c1.includes('ghu_test_token_12345'))
    assert.equal(decryptGitHubSecret(c1, key, aadA), 'ghu_test_token_12345')
    assert.throws(() => decryptGitHubSecret(c1, key, aadB), 'AAD mismatch must fail decryption')

    const { state, stateHash } = generateOAuthState()
    assert.equal(hashOAuthState(state), stateHash)
    const pkce = generatePkcePair()
    assert.ok(pkce.verifier.length >= 43)
    assert.ok(pkce.challenge.length >= 43)
  })

  it('rejects reusing NEXTAUTH_SECRET as the GitHub encryption key', () => {
    const prev = process.env.NEXTAUTH_SECRET
    const shared = randomBytes(32).toString('hex')
    process.env.NEXTAUTH_SECRET = shared
    assert.throws(() => parseEncryptionKey(shared), /NEXTAUTH_SECRET/)
    assert.throws(() => parseEncryptionKey('too-short'), /32 bytes/)
    assert.equal(parseEncryptionKey(randomBytes(32).toString('hex')).length, 32)
    if (prev === undefined) delete process.env.NEXTAUTH_SECRET
    else process.env.NEXTAUTH_SECRET = prev
  })

  it('enforces owned public non-fork non-mirror non-empty repository eligibility', () => {
    const ownerId = BigInt(999)
    assert.equal(evaluateRepositoryEligibility(makeRepo(), ownerId).eligible, true)
    assert.equal(evaluateRepositoryEligibility(makeRepo({ isArchived: true }), ownerId).eligible, true)

    assert.equal(evaluateRepositoryEligibility(makeRepo({ ownerId: BigInt(123) }), ownerId).reason, 'OWNER_MISMATCH')
    assert.equal(evaluateRepositoryEligibility(makeRepo({ isPrivate: true }), ownerId).reason, 'PRIVATE')
    assert.equal(evaluateRepositoryEligibility(makeRepo({ isFork: true }), ownerId).reason, 'FORK')
    assert.equal(evaluateRepositoryEligibility(makeRepo({ isMirror: true }), ownerId).reason, 'MIRROR')
    assert.equal(evaluateRepositoryEligibility(makeRepo({ size: 0 }), ownerId).reason, 'EMPTY')

    assert.equal(sanitizeHomepageUrl('javascript:alert(1)'), null)
    assert.equal(sanitizeHomepageUrl('https://demo.example.com'), 'https://demo.example.com/')
    assert.equal(readableProjectTitleFromRepoName('smart_attendance-v2'), 'Smart Attendance V2')
  })

  it('verifies all 5 Sprint 7.0 tables have RLS enabled and least-privilege grants on isolated PG17', async () => {
    await assertSafeDisposablePgTargets(RUNTIME_URL, ADMIN_URL)
    const admin = new Client({ connectionString: ADMIN_URL })
    await admin.connect()
    try {
      const rls = await admin.query<{ tablename: string; rowsecurity: boolean }>(
        `SELECT tablename, rowsecurity
         FROM pg_tables
         WHERE schemaname = 'public'
           AND tablename IN (
             'FacultyProject',
             'GitHubOAuthTransaction',
             'GitHubConnection',
             'GitHubProjectSource',
             'GitHubContributionCache'
           )
         ORDER BY tablename`,
      )
      assert.equal(rls.rows.length, 5)
      for (const row of rls.rows) {
        assert.equal(row.rowsecurity, true, `${row.tablename} must have RLS enabled`)
      }

      const privs = await admin.query<{ tbl: string; can_delete: boolean }>(
        `SELECT t AS tbl, has_table_privilege('attainly_runtime', 'public."' || t || '"', 'DELETE') AS can_delete
         FROM unnest(ARRAY['GitHubConnection', 'GitHubProjectSource']) AS t`,
      )
      for (const p of privs.rows) {
        assert.equal(p.can_delete, false, `attainly_runtime must not have DELETE on ${p.tbl}`)
      }
    } finally {
      await admin.end()
    }
  })
})
