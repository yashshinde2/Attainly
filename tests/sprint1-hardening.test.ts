import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { isAuthorizedCronRequest } from '../lib/server/cron-auth'
import { validateServerEnv } from '../lib/server/env'
import { requirePermission, AuthorizationError } from '../lib/server/authorization'
import { CANONICAL_ROLE_DEFINITIONS } from '../lib/rbac/canonical-roles'
import {
  resolveScanMode,
  scanDocumentBuffer,
  isDocumentDownloadAllowed,
} from '../lib/server/services/malware-scanner'

const ROOT = process.cwd()

function mockReq(authHeader?: string) {
  return {
    headers: {
      get(name: string) {
        return name.toLowerCase() === 'authorization' ? (authHeader ?? null) : null
      },
    },
  }
}

test('Sprint 1 #1 (SEC-05): resetPassword revokes active AuthSessions inside prisma.$transaction', () => {
  const src = readFileSync(join(ROOT, 'lib/server/repositories/institution-user-repository.ts'), 'utf8')
  const fnStart = src.indexOf('async resetPassword(')
  assert.ok(fnStart >= 0, 'resetPassword must exist')
  const fnBody = src.slice(fnStart)
  assert.match(fnBody, /prisma\.\$transaction\(/)
  assert.match(fnBody, /tx\.authSession\.updateMany\(/)
  assert.match(fnBody, /revokedAt:\s*new Date\(\)/)
})

test('Sprint 1 #2 (SEC-08): credential-authenticator runs dummy bcrypt compare for unknown or hashless users', () => {
  const src = readFileSync(join(ROOT, 'lib/server/repositories/credential-authenticator.ts'), 'utf8')
  assert.match(src, /const DUMMY_BCRYPT_HASH = '\$2b\$12\$/)
  assert.match(src, /matches\.length !== 1[\s\S]*compare\(password, DUMMY_BCRYPT_HASH\)/)
  assert.match(src, /!user\.passwordHash[\s\S]*compare\(password, DUMMY_BCRYPT_HASH\)/)
})

test('Sprint 1 #3 (SEC-12): /api/health restricts detailed env diagnostics to CRON_SECRET bearer', () => {
  const src = readFileSync(join(ROOT, 'app/api/health/route.ts'), 'utf8')
  assert.match(src, /isAuthorizedCronRequest\(request\)/)
  assert.match(src, /if \(!authorized\)\s*\{\s*return NextResponse\.json\(base/)
})

test('Sprint 1 #4 (SEC-14): POST /api/documents checks file.size before calling file.arrayBuffer()', () => {
  const src = readFileSync(join(ROOT, 'app/api/documents/route.ts'), 'utf8')
  const sizeIdx = src.indexOf('if (file.size < 1 || file.size > 10 * 1024 * 1024)')
  const bufIdx = src.indexOf('await file.arrayBuffer()')
  assert.ok(sizeIdx > 0, 'file.size guard must exist')
  assert.ok(bufIdx > sizeIdx, 'file.size check must precede file.arrayBuffer()')
})

test('Sprint 1 #5 (SEC-15): isAuthorizedCronRequest uses timingSafeEqual and all workers share it', () => {
  const prev = process.env.CRON_SECRET
  try {
    delete process.env.CRON_SECRET
    assert.equal(isAuthorizedCronRequest(mockReq('Bearer anything')), false)

    process.env.CRON_SECRET = 'super-secret-cron-token-123'
    assert.equal(isAuthorizedCronRequest(mockReq()), false)
    assert.equal(isAuthorizedCronRequest(mockReq('Bearer wrong')), false)
    assert.equal(isAuthorizedCronRequest(mockReq('Bearer super-secret-cron-token-124')), false)
    assert.equal(isAuthorizedCronRequest(mockReq('Bearer super-secret-cron-token-123')), true)
  } finally {
    if (prev === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = prev
  }

  for (const rel of [
    'app/api/imports/worker/route.ts',
    'app/api/exports/worker/route.ts',
    'app/api/admin/reminders/run/route.ts',
    'app/api/maintenance/run/route.ts',
    'app/api/health/route.ts',
  ]) {
    const src = readFileSync(join(ROOT, rel), 'utf8')
    assert.match(src, /isAuthorizedCronRequest/, `${rel} must use shared isAuthorizedCronRequest`)
  }
  assert.match(readFileSync(join(ROOT, 'lib/server/cron-auth.ts'), 'utf8'), /timingSafeEqual/)
})

test('Sprint 1 #6 (SEC-17): unused @supabase/ssr and @supabase/supabase-js removed from package.json', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>
  }
  assert.equal(pkg.dependencies?.['@supabase/ssr'], undefined)
  assert.equal(pkg.dependencies?.['@supabase/supabase-js'], undefined)
})

test('Sprint 1 #7 (SEC-11): FACULTY canonical role omits record:verify and migration exists', () => {
  const faculty = CANONICAL_ROLE_DEFINITIONS.find((r) => r.key === 'FACULTY')
  assert.ok(faculty)
  assert.equal((faculty.permissions as readonly string[]).includes('record:verify'), false)

  const mig = join(ROOT, 'prisma/migrations/20261221000000_sprint1_remove_faculty_record_verify/migration.sql')
  assert.ok(existsSync(mig))
  assert.match(readFileSync(mig, 'utf8'), /DELETE FROM "RolePermission"/)
})

test('Sprint 1 #8: maintenance endpoint, DELETE grants migration, and single daily vercel.json cron exist', () => {
  const routeSrc = readFileSync(join(ROOT, 'app/api/maintenance/run/route.ts'), 'utf8')
  assert.match(routeSrc, /cleanupExpiredExportOutputs/)
  assert.match(routeSrc, /claimNextQueuedExportJob/)
  assert.match(routeSrc, /claimNextQueuedImportJob/)
  assert.match(routeSrc, /runDurableRemindersForInstitution/)
  assert.match(routeSrc, /prisma\.authSession\.deleteMany/)
  assert.match(routeSrc, /prisma\.rateLimitBucket\.deleteMany/)

  const mig = join(ROOT, 'prisma/migrations/20261221000100_sprint1_maintenance_delete_grants/migration.sql')
  assert.ok(existsSync(mig))
  const migSql = readFileSync(mig, 'utf8')
  assert.match(migSql, /IF EXISTS \(SELECT 1 FROM pg_roles WHERE rolname = 'attainly_runtime'\)/)
  assert.match(migSql, /GRANT DELETE ON TABLE "AuthSession" TO attainly_runtime/)
  assert.match(migSql, /GRANT DELETE ON TABLE "RateLimitBucket" TO attainly_runtime/)

  const vercel = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8')) as {
    crons?: Array<{ path: string; schedule: string }>
  }
  assert.equal(vercel.crons?.length, 1)
  assert.equal(vercel.crons?.[0].path, '/api/maintenance/run')
})

test('Sprint 1 #9: validateServerEnv requires CRON_SECRET and >=32-char NEXTAUTH_SECRET in staging/production', () => {
  const snap = {
    ATTAINLY_ENV: process.env.ATTAINLY_ENV,
    DATABASE_URL: process.env.DATABASE_URL,
    NEXTAUTH_URL: process.env.NEXTAUTH_URL,
    NEXTAUTH_SECRET: process.env.NEXTAUTH_SECRET,
    AUTH_SECRET: process.env.AUTH_SECRET,
    BLOB_READ_WRITE_TOKEN: process.env.BLOB_READ_WRITE_TOKEN,
    CRON_SECRET: process.env.CRON_SECRET,
  }
  try {
    process.env.ATTAINLY_ENV = 'production'
    process.env.DATABASE_URL = 'postgresql://x:y@127.0.0.1:5432/db'
    process.env.NEXTAUTH_URL = 'https://app.example.edu'
    process.env.BLOB_READ_WRITE_TOKEN = 'blob_test_token'
    process.env.NEXTAUTH_SECRET = 'short-secret'
    delete process.env.AUTH_SECRET
    delete process.env.CRON_SECRET

    const bad = validateServerEnv()
    assert.equal(bad.ok, false)
    assert.ok(bad.missing.some((m) => m.includes('32 characters')))
    assert.ok(bad.missing.includes('CRON_SECRET'))

    process.env.NEXTAUTH_SECRET = 'a'.repeat(32)
    process.env.CRON_SECRET = 'cron-secret-value'
    const good = validateServerEnv()
    assert.equal(good.ok, true)
  } finally {
    for (const [k, v] of Object.entries(snap)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

test('Sprint 1 #10: ATTAINLY_SCAN_MODE supports off and clamav-http asynchronously without spawnSync', async () => {
  const scannerSrc = readFileSync(join(ROOT, 'lib/server/services/malware-scanner.ts'), 'utf8')
  assert.doesNotMatch(scannerSrc, /spawnSync|child_process/)

  assert.equal(resolveScanMode(undefined), 'off')
  assert.equal(resolveScanMode('off'), 'off')
  assert.equal(resolveScanMode('clamav-http'), 'clamav-http')

  const pdf = Buffer.from('%PDF-1.4\nhello')
  const offRes = await scanDocumentBuffer(pdf, { mode: 'off' })
  assert.equal(offRes.status, 'NOT_SCANNED')
  assert.equal(isDocumentDownloadAllowed('NOT_SCANNED', 'off'), true)
  assert.equal(isDocumentDownloadAllowed('NOT_SCANNED', 'clamav-http'), false)

  const cleanRes = await scanDocumentBuffer(pdf, {
    mode: 'clamav-http',
    endpointUrl: 'https://scanner.internal/scan',
    fetchImpl: async () =>
      new Response(JSON.stringify({ status: 'CLEAN' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  })
  assert.equal(cleanRes.status, 'CLEAN')

  const infectedRes = await scanDocumentBuffer(pdf, {
    mode: 'clamav-http',
    endpointUrl: 'https://scanner.internal/scan',
    fetchImpl: async () => new Response('infected', { status: 422 }),
  })
  assert.equal(infectedRes.status, 'QUARANTINED')

  const routeSrc = readFileSync(join(ROOT, 'app/api/documents/route.ts'), 'utf8')
  assert.match(routeSrc, /forceAttachment = docRecord\.scanStatus !== 'CLEAN'/)
  assert.match(routeSrc, /'X-Content-Type-Options': 'nosniff'/)
})

test('Sprint 1 #11: AuthorizationError message omits missing permission key', () => {
  assert.throws(
    () =>
      requirePermission(
        { userId: 'u1', institutionId: 'i1', roleId: 'r1', permissions: [] },
        'secret:admin_only',
      ),
    (err: unknown) => {
      assert.ok(err instanceof AuthorizationError)
      assert.equal(err.message.includes('secret:admin_only'), false)
      assert.equal(err.message, 'You do not have permission to perform this action.')
      return true
    },
  )
})

test('Sprint 1 #12: HSTS header includes includeSubDomains', () => {
  const src = readFileSync(join(ROOT, 'next.config.mjs'), 'utf8')
  assert.match(src, /Strict-Transport-Security[\s\S]*max-age=63072000; includeSubDomains/)
})

test('Sprint 1 #5b: validateServerEnv reports unset ATTAINLY_SCAN_MODE and missing ATTAINLY_CLAMAV_HTTP_URL', () => {
  const snap = {
    ATTAINLY_ENV: process.env.ATTAINLY_ENV,
    DATABASE_URL: process.env.DATABASE_URL,
    NEXTAUTH_URL: process.env.NEXTAUTH_URL,
    NEXTAUTH_SECRET: process.env.NEXTAUTH_SECRET,
    BLOB_READ_WRITE_TOKEN: process.env.BLOB_READ_WRITE_TOKEN,
    CRON_SECRET: process.env.CRON_SECRET,
    ATTAINLY_SCAN_MODE: process.env.ATTAINLY_SCAN_MODE,
    ATTAINLY_CLAMAV_HTTP_URL: process.env.ATTAINLY_CLAMAV_HTTP_URL,
  }
  try {
    process.env.ATTAINLY_ENV = 'production'
    process.env.DATABASE_URL = 'postgresql://x:y@127.0.0.1:5432/db'
    process.env.NEXTAUTH_URL = 'https://app.example.edu'
    process.env.NEXTAUTH_SECRET = 'a'.repeat(32)
    process.env.BLOB_READ_WRITE_TOKEN = 'blob_test_token'
    process.env.CRON_SECRET = 'cron-secret-value'
    delete process.env.ATTAINLY_SCAN_MODE
    delete process.env.ATTAINLY_CLAMAV_HTTP_URL

    const unsetRes = validateServerEnv()
    assert.ok(unsetRes.warnings.some((w) => w.includes('ATTAINLY_SCAN_MODE is unset')))

    process.env.ATTAINLY_SCAN_MODE = 'clamav-http'
    const missingUrlRes = validateServerEnv()
    assert.equal(missingUrlRes.ok, false)
    assert.ok(missingUrlRes.missing.some((m) => m.includes('ATTAINLY_CLAMAV_HTTP_URL')))
  } finally {
    for (const [k, v] of Object.entries(snap)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

test('Sprint 1 #6 PG17: resetPassword revokes all AuthSessions for target user and leaves other user untouched', {
  skip: !process.env.ATTAINLY_PG17_TEST_URL || !process.env.ATTAINLY_PG17_ADMIN_URL
    ? 'ATTAINLY_PG17_TEST_URL/ADMIN_URL not set'
    : false,
}, async () => {
  const { Pool } = await import('pg')
  const { PrismaPg } = await import('@prisma/adapter-pg')
  const { PrismaClient } = await import('../generated/prisma/client')
  const { PrismaInstitutionUserRepository } = await import('../lib/server/repositories/institution-user-repository')

  const adminPool = new Pool({ connectionString: process.env.ATTAINLY_PG17_ADMIN_URL, max: 2 })
  const adminPrisma = new PrismaClient({ adapter: new PrismaPg(adminPool) })
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`
  const instId = `sp1_rst_${suffix}`
  const roleId = `${instId}_role`
  const userA = `${instId}_user_a`
  const userB = `${instId}_user_b`
  const sessA1 = `${instId}_sess_a1`
  const sessA2 = `${instId}_sess_a2`
  const sessB1 = `${instId}_sess_b1`

  try {
    await adminPrisma.institution.create({ data: { id: instId, name: 'Sprint1 Reset Test', slug: instId } })
    await adminPrisma.role.create({ data: { id: roleId, institutionId: instId, key: 'STUDENT', name: 'Student' } })
    await adminPrisma.user.createMany({
      data: [
        { id: userA, institutionId: instId, roleId, email: `a.${suffix}@test.local`, firstName: 'A', lastName: 'User', isActive: true },
        { id: userB, institutionId: instId, roleId, email: `b.${suffix}@test.local`, firstName: 'B', lastName: 'User', isActive: true },
      ],
    })
    const now = new Date()
    const exp = new Date(now.getTime() + 60 * 60 * 1000)
    await adminPrisma.authSession.createMany({
      data: [
        { id: sessA1, institutionId: instId, userId: userA, issuedAt: now, lastActivityAt: now, expiresAt: exp },
        { id: sessA2, institutionId: instId, userId: userA, issuedAt: now, lastActivityAt: now, expiresAt: exp },
        { id: sessB1, institutionId: instId, userId: userB, issuedAt: now, lastActivityAt: now, expiresAt: exp },
      ],
    })

    const repo = new PrismaInstitutionUserRepository()
    await repo.resetPassword({ institutionId: instId, userId: userA })

    const sessions = await adminPrisma.authSession.findMany({
      where: { institutionId: instId, id: { in: [sessA1, sessA2, sessB1] } },
      select: { id: true, revokedAt: true },
    })
    const byId = new Map(sessions.map((s) => [s.id, s.revokedAt]))
    assert.ok(byId.get(sessA1) !== null, 'userA session 1 must be revoked')
    assert.ok(byId.get(sessA2) !== null, 'userA session 2 must be revoked')
    assert.equal(byId.get(sessB1), null, 'userB session must remain untouched')
  } finally {
    await adminPrisma.institution.deleteMany({ where: { id: instId } }).catch(() => {})
    await adminPrisma.$disconnect()
    await adminPool.end()
  }
})
