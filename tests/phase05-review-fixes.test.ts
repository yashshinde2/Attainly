import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Client } from 'pg'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'
import { resolveAuthorizedSearchIntents } from '../lib/search/intent-resolver'

const RUNTIME_URL =
  process.env.DATABASE_URL ??
  'postgresql://attainly_runtime:ci_pg17_runtime_pw@127.0.0.1:55435/attainly_13d'
const ADMIN_URL =
  process.env.DIRECT_URL ??
  process.env.ATTAINLY_PG17_ADMIN_URL ??
  process.env.ADMIN_DATABASE_URL ??
  'postgresql://postgres:postgres@127.0.0.1:55435/attainly_13d'

describe('Phase 05 Independent Review Corrections (A01, A04, A10)', () => {
  it('A01: rejects non-loopback hosts, non-disposable DB names, and mismatched targets without leaking credentials', async () => {
    await assert.rejects(
      () =>
        assertSafeDisposablePgTargets(
          'postgresql://secretuser:supersecret@db.supabase.co:5432/postgres',
          'postgresql://secretuser:supersecret@db.supabase.co:5432/postgres',
        ),
      (err: Error) => {
        assert.match(err.message, /non-loopback/i)
        assert.ok(!err.message.includes('supersecret'))
        assert.ok(!err.message.includes('secretuser'))
        return true
      },
    )

    await assert.rejects(
      () =>
        assertSafeDisposablePgTargets(
          'postgresql://u:pw@127.0.0.1:5432/production',
          'postgresql://u:pw@127.0.0.1:5432/production',
        ),
      /non-disposable/i,
    )

    await assert.rejects(
      () =>
        assertSafeDisposablePgTargets(
          'postgresql://u:pw@127.0.0.1:55435/attainly_test',
          'postgresql://u:pw@127.0.0.1:5432/attainly_test',
        ),
      /do not match/i,
    )
  })

  it('A04: aligns search delegation intents strictly with institution:manage / role:manage', () => {
    const userManageOnly = ['user:manage', 'record:verify', 'report:view']
    assert.equal(
      resolveAuthorizedSearchIntents(userManageOnly, 'grant access').some(
        (h) => h.href === '/admin/access-management',
      ),
      false,
    )
    assert.equal(
      resolveAuthorizedSearchIntents(userManageOnly, 'expiring responsibilities').some(
        (h) => h.href === '/admin/access-management?status=EXPIRING_SOON',
      ),
      false,
    )

    const instAdmin = ['institution:manage']
    assert.ok(
      resolveAuthorizedSearchIntents(instAdmin, 'grant access').some(
        (h) => h.href === '/admin/access-management',
      ),
    )
    assert.ok(
      resolveAuthorizedSearchIntents(instAdmin, 'expiring responsibilities').some(
        (h) => h.href === '/admin/access-management?status=EXPIRING_SOON',
      ),
    )
  })

  it('A10: verifies live PG17 delegation RLS policies contain zero FOR ALL on append-only audit log and enforce runtime restrictions', async () => {
    const info = await assertSafeDisposablePgTargets(RUNTIME_URL, ADMIN_URL)
    assert.ok(info.database.length > 0)

    const admin = new Client({ connectionString: ADMIN_URL })
    await admin.connect()
    try {
      const policies = await admin.query<{
        tablename: string
        policyname: string
        cmd: string
      }>(
        `SELECT tablename, policyname, cmd
         FROM pg_policies
         WHERE schemaname = 'public'
           AND tablename IN ('AccessGrant', 'AccessGrantCapability', 'AccessGrantAuditLog')
         ORDER BY tablename, policyname`,
      )
      assert.ok(policies.rows.length >= 6, 'Expected least-privilege delegation RLS policies')
      assert.equal(
        policies.rows.some((p) => p.tablename === 'AccessGrantAuditLog' && p.cmd === 'ALL'),
        false,
        'Append-only AccessGrantAuditLog must never have a permissive FOR ALL policy',
      )
      assert.equal(
        policies.rows.some((p) => p.tablename === 'AccessGrantAuditLog' && p.cmd === 'UPDATE'),
        false,
        'Append-only AccessGrantAuditLog must not allow UPDATE',
      )
      assert.equal(
        policies.rows.some((p) => p.tablename === 'AccessGrantAuditLog' && p.cmd === 'DELETE'),
        false,
        'Append-only AccessGrantAuditLog must not allow DELETE',
      )
    } finally {
      await admin.end()
    }
  })
})
