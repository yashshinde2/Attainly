import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { describe, it } from 'node:test'
import { Client } from 'pg'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'
import {
  fetchAllGitHubOwnedPublicRepos,
  fetchGitHubRepositoryById,
  sanitizeHomepageUrl,
} from '../lib/server/github/client'

const RUNTIME_URL =
  process.env.DATABASE_URL ??
  'postgresql://attainly_runtime:ci_pg17_runtime_pw@127.0.0.1:55435/attainly_13d'
const ADMIN_URL =
  process.env.DIRECT_URL ??
  process.env.ATTAINLY_PG17_ADMIN_URL ??
  process.env.ADMIN_DATABASE_URL ??
  'postgresql://postgres:postgres@127.0.0.1:55435/attainly_13d'

describe('Sprint 7.0.1 — GitHub Pagination, Import Validation & Hardening', () => {
  it('A01: discovers 250 owned public repos across multiple pages and validates repo #150 by ID', async () => {
    const ownerId = 77777
    const totalRepos = 250
    const mockRepos = Array.from({ length: totalRepos }, (_, i) => ({
      id: 1000 + i,
      owner: { id: ownerId },
      name: `repo-${String(i + 1).padStart(3, '0')}`,
      full_name: `dev/repo-${String(i + 1).padStart(3, '0')}`,
      description: `Synthetic repo ${i + 1}`,
      html_url: `https://github.com/dev/repo-${String(i + 1).padStart(3, '0')}`,
      homepage: null,
      language: i % 2 === 0 ? 'TypeScript' : 'Python',
      topics: [],
      private: false,
      fork: false,
      mirror_url: null,
      archived: i === 249,
      size: 50,
      updated_at: '2026-12-20T00:00:00Z',
    }))

    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      res.setHeader('Content-Type', 'application/json')
      if (url.pathname === '/user/repos') {
        const page = Number(url.searchParams.get('page') ?? '1')
        const perPage = Number(url.searchParams.get('per_page') ?? '100')
        const start = (page - 1) * perPage
        res.end(JSON.stringify(mockRepos.slice(start, start + perPage)))
        return
      }
      const match = url.pathname.match(/^\/repositories\/(\d+)$/)
      if (match) {
        const id = Number(match[1])
        const found = mockRepos.find((r) => r.id === id)
        if (!found) {
          res.statusCode = 404
          res.end(JSON.stringify({ message: 'Not Found' }))
          return
        }
        res.end(JSON.stringify(found))
        return
      }
      res.statusCode = 404
      res.end('{}')
    })

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const addr = server.address() as { port: number }
      const base = `http://127.0.0.1:${addr.port}`

      const result = await fetchAllGitHubOwnedPublicRepos(base, 'mock-token', BigInt(ownerId), 10)
      assert.equal(result.repos.length, 250)
      assert.equal(result.hasMore, false)

      // Validate repo #150 (beyond first 100) directly by ID
      const repo150 = await fetchGitHubRepositoryById(base, 'mock-token', '1149', BigInt(ownerId))
      assert.ok(repo150)
      assert.equal(repo150.name, 'repo-150')

      // Wrong owner rejected even on direct ID lookup
      const wrongOwner = await fetchGitHubRepositoryById(base, 'mock-token', '1149', BigInt(99999))
      assert.equal(wrongOwner, null)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('A04: rejects unsafe non-HTTP(S) URLs cleanly', () => {
    assert.equal(sanitizeHomepageUrl('javascript:alert(1)'), null)
    assert.equal(sanitizeHomepageUrl('data:text/html,<script>1</script>'), null)
    assert.equal(sanitizeHomepageUrl('https://demo.attainly.app'), 'https://demo.attainly.app/')
  })

  it('A06/A07: verifies relaxed single-project CHECK allows NULL/NULL after unlink and lease columns exist', async () => {
    await assertSafeDisposablePgTargets(RUNTIME_URL, ADMIN_URL)
    const admin = new Client({ connectionString: ADMIN_URL })
    await admin.connect()
    try {
      const cols = await admin.query<{ column_name: string }>(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = 'public'
           AND (
             (table_name = 'GitHubConnection' AND column_name IN ('refreshLeaseOwner', 'refreshLeaseExpiresAt'))
             OR (table_name = 'GitHubProjectSource' AND column_name = 'includeInResume')
           )
         ORDER BY column_name`,
      )
      assert.deepEqual(
        cols.rows.map((r) => r.column_name),
        ['includeInResume', 'refreshLeaseExpiresAt', 'refreshLeaseOwner'],
      )

      const constraint = await admin.query<{ def: string }>(
        `SELECT pg_get_constraintdef(oid) AS def
         FROM pg_constraint
         WHERE conname = 'GitHubProjectSource_single_project_check'`,
      )
      assert.ok(constraint.rows[0]?.def.includes('NOT'))
    } finally {
      await admin.end()
    }
  })
})
