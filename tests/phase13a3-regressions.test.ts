import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { resolveBlobReadWriteToken, validateServerEnv } from '../lib/server/env'

const ROOT = process.cwd()

test('Phase 13A.3 DEF-001: verification.ts uses canonicalPublicationId on PublicationContributor', () => {
  const src = readFileSync(join(ROOT, 'lib/server/services/verification.ts'), 'utf8')
  assert.ok(
    src.includes('pc."canonicalPublicationId"'),
    'Expected PublicationContributor join to reference canonicalPublicationId',
  )
  assert.ok(
    !src.includes('pc."publicationId"'),
    'Must not reference non-existent column pc."publicationId"',
  )
})

test('Phase 13A.3 DEF-001/EMAXCONNSESSION: db.ts bounds pool size for serverless/Supabase Free', () => {
  const src = readFileSync(join(ROOT, 'lib/server/db.ts'), 'utf8')
  assert.ok(
    src.includes('process.env.VERCEL ? 1 : 2'),
    'Expected serverless pool max to be bounded to 1 on Vercel and 2 locally',
  )
})

test('Phase 13A.3 DEF-004: App Router defines error.tsx, global-error.tsx, and not-found.tsx boundaries', () => {
  assert.ok(existsSync(join(ROOT, 'app/error.tsx')), 'Missing app/error.tsx')
  assert.ok(existsSync(join(ROOT, 'app/global-error.tsx')), 'Missing app/global-error.tsx')
  assert.ok(existsSync(join(ROOT, 'app/not-found.tsx')), 'Missing app/not-found.tsx')
})

test('Phase 13A.3: bulk verification route maps AuthenticationRequiredError to 401 and AuthorizationError to 403', () => {
  const routeSrc = readFileSync(join(ROOT, 'app/api/admin/verifications/bulk/route.ts'), 'utf8')
  const apiErrSrc = readFileSync(join(ROOT, 'lib/server/api-error.ts'), 'utf8')
  assert.ok(routeSrc.includes('apiErrorResponse'), 'Expected bulk verification route to use apiErrorResponse')
  assert.ok(apiErrSrc.includes('AuthenticationRequiredError'), 'Expected AuthenticationRequiredError handling')
  assert.ok(apiErrSrc.includes('status: 401'), 'Expected 401 status for unauthenticated requests')
  assert.ok(apiErrSrc.includes('status: 403'), 'Expected 403 status for unauthorized requests')
})

test('Phase 13A.3: Attainly manifest & layout reference only Attainly icon assets', () => {
  const layout = readFileSync(join(ROOT, 'app/layout.tsx'), 'utf8')
  const manifest = readFileSync(join(ROOT, 'app/manifest.ts'), 'utf8')
  for (const legacy of ['icon-light-32x32', 'icon-dark-32x32', 'apple-icon.png', 'icon.svg']) {
    assert.ok(!layout.includes(legacy), `layout.tsx still references legacy ${legacy}`)
    assert.ok(!manifest.includes(legacy), `manifest.ts still references legacy ${legacy}`)
  }
  for (const asset of ['icon.png', 'icon-192x192.png', 'icon-512x512.png', 'icon-maskable.png', 'apple-touch-icon.png', 'favicon.ico']) {
    assert.ok(existsSync(join(ROOT, 'public', asset)), `Missing public/${asset}`)
  }
})

test('Phase 13A.3 DEF-002: SessionProvider wraps app and FormDraftBanner guards useSession', () => {
  const provider = readFileSync(join(ROOT, 'components/theme-provider.tsx'), 'utf8')
  const uploader = readFileSync(join(ROOT, 'components/shared/smart-evidence-uploader.tsx'), 'utf8')
  assert.ok(provider.includes('SessionProvider'), 'Expected SessionProvider in root provider')
  assert.ok(
    !uploader.includes('const { data: session } = useSession()'),
    'FormDraftBanner must not unsafely destructure useSession()',
  )
})

test('Phase 13A.3: credential authenticator distinguishes DB errors from invalid credentials and health reports missingEnvKeys', () => {
  const authSrc = readFileSync(join(ROOT, 'lib/server/repositories/credential-authenticator.ts'), 'utf8')
  const healthSrc = readFileSync(join(ROOT, 'app/api/health/route.ts'), 'utf8')
  assert.ok(authSrc.includes('SERVICE_UNAVAILABLE'), 'Expected SERVICE_UNAVAILABLE error on DB failure')
  assert.ok(healthSrc.includes('missingEnvKeys'), 'Expected /api/health to expose non-secret missingEnvKeys')
})

test('Phase 13A.3 Perf/PWA: shell consolidates DB query, SessionProvider avoids focus polling, manifest start_url is /, and skeletons do not duplicate sidebar', () => {
  const shellData = readFileSync(join(ROOT, 'lib/server/portal-shell-data.ts'), 'utf8')
  const provider = readFileSync(join(ROOT, 'components/theme-provider.tsx'), 'utf8')
  const manifest = readFileSync(join(ROOT, 'app/manifest.ts'), 'utf8')
  const stuLoad = readFileSync(join(ROOT, 'app/student/loading.tsx'), 'utf8')
  const admLoad = readFileSync(join(ROOT, 'app/admin/loading.tsx'), 'utf8')
  assert.ok(shellData.includes('getCurrentPrincipalWithShellContext'), 'Shell should reuse single cached DB query')
  assert.ok(provider.includes('refetchOnWindowFocus={false}'), 'SessionProvider must disable window-focus polling')
  assert.ok(manifest.includes("start_url: '/'"), 'PWA start_url should be / for all roles')
  assert.ok(!stuLoad.includes('lg:pl-[272px]'), 'StudentLoading must not double-indent inside AppShell')
  assert.ok(!admLoad.includes('PortalSkeleton'), 'AdminLoading must not render duplicate sidebar skeleton')
})

test('Phase 13A.3 Env: resolveBlobReadWriteToken supports both BLOB_READ_WRITE_TOKEN and ATTAINLY_READ_WRITE_TOKEN', () => {
  const prevBlob = process.env.BLOB_READ_WRITE_TOKEN
  const prevAtt = process.env.ATTAINLY_READ_WRITE_TOKEN
  const prevEnv = process.env.ATTAINLY_ENV
  const prevDb = process.env.DATABASE_URL
  const prevSecret = process.env.NEXTAUTH_SECRET
  const prevUrl = process.env.NEXTAUTH_URL
  const prevCron = process.env.CRON_SECRET

  try {
    process.env.ATTAINLY_ENV = 'production'
    process.env.DATABASE_URL = 'postgresql://user:pass@localhost:6543/postgres?pgbouncer=true'
    process.env.NEXTAUTH_SECRET = 'test-secret-must-be-at-least-32-chars-long'
    process.env.NEXTAUTH_URL = 'https://attainly-recursa.vercel.app'
    process.env.CRON_SECRET = 'test-cron-secret'

    // 1. Standard token
    process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_standard'
    process.env.ATTAINLY_READ_WRITE_TOKEN = ''
    assert.equal(resolveBlobReadWriteToken(), 'vercel_blob_rw_standard')
    assert.equal(validateServerEnv().ok, true)

    // 2. Fallback to ATTAINLY_READ_WRITE_TOKEN when standard is blank/whitespace
    process.env.BLOB_READ_WRITE_TOKEN = '   '
    process.env.ATTAINLY_READ_WRITE_TOKEN = 'vercel_blob_rw_attainly'
    assert.equal(resolveBlobReadWriteToken(), 'vercel_blob_rw_attainly')
    assert.equal(validateServerEnv().ok, true)

    // 3. Missing both tokens in production
    delete process.env.BLOB_READ_WRITE_TOKEN
    delete process.env.ATTAINLY_READ_WRITE_TOKEN
    assert.equal(resolveBlobReadWriteToken(), null)
    const missingRes = validateServerEnv()
    assert.equal(missingRes.ok, false)
    assert.ok(missingRes.missing.some((m) => m.includes('ATTAINLY_READ_WRITE_TOKEN')))
  } finally {
    if (prevBlob === undefined) delete process.env.BLOB_READ_WRITE_TOKEN
    else process.env.BLOB_READ_WRITE_TOKEN = prevBlob
    if (prevAtt === undefined) delete process.env.ATTAINLY_READ_WRITE_TOKEN
    else process.env.ATTAINLY_READ_WRITE_TOKEN = prevAtt
    if (prevEnv === undefined) delete process.env.ATTAINLY_ENV
    else process.env.ATTAINLY_ENV = prevEnv
    if (prevDb === undefined) delete process.env.DATABASE_URL
    else process.env.DATABASE_URL = prevDb
    if (prevSecret === undefined) delete process.env.NEXTAUTH_SECRET
    else process.env.NEXTAUTH_SECRET = prevSecret
    if (prevUrl === undefined) delete process.env.NEXTAUTH_URL
    else process.env.NEXTAUTH_URL = prevUrl
    if (prevCron === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = prevCron
  }
})

test('Phase 13A.3: all Blob SDK callers use centralized resolveBlobReadWriteToken and prisma.config supports DIRECT_URL', () => {
  for (const file of [
    'lib/server/repositories/blob-document-storage.ts',
    'app/api/documents/route.ts',
    'lib/server/services/export-jobs.ts',
    'lib/server/services/inspection.ts',
    'lib/server/services/report-package-renderers.ts',
  ]) {
    const src = readFileSync(join(ROOT, file), 'utf8')
    assert.ok(src.includes('resolveBlobReadWriteToken'), `${file} must use resolveBlobReadWriteToken()`)
    assert.ok(!src.includes('process.env.BLOB_READ_WRITE_TOKEN'), `${file} must not read process.env.BLOB_READ_WRITE_TOKEN directly`)
  }
  const prismaCfg = readFileSync(join(ROOT, 'prisma.config.ts'), 'utf8')
  assert.ok(prismaCfg.includes('DIRECT_URL'), 'prisma.config.ts should support DIRECT_URL for migrations')
})

test('Phase 13A.3 Closure: certifications-skills-section closes inline edit on success and uses deterministic UTC date formatting (Firefox #418 fix)', () => {
  const src = readFileSync(join(ROOT, 'components/student/certifications-skills-section.tsx'), 'utf8')
  assert.ok(src.includes("if (certEditState.status === 'success')"), 'Must collapse certification edit form on success')
  assert.ok(src.includes("if (skillEditState.status === 'success')"), 'Must collapse skill edit form on success')
  assert.ok(!src.includes('.toLocaleDateString()'), 'Must not call locale-dependent toLocaleDateString() during SSR/hydration')
  assert.ok(src.includes("timeZone: 'UTC'"), 'Must format dates deterministically in UTC')
})

test('Phase 13A.3 Closure: student certification repository resets verification status to PENDING and clears rejectionReason on edit/resubmit', () => {
  const src = readFileSync(join(ROOT, 'lib/server/repositories/student-certification-repository.ts'), 'utf8')
  assert.ok(src.includes("verificationStatus: 'PENDING'"), 'Editing a certification must reset verificationStatus to PENDING')
  assert.ok(src.includes('rejectionReason: null'), 'Editing a certification must clear stale rejectionReason')
  assert.ok(src.includes('verifiedByUserId: null'), 'Editing a certification must clear verifiedByUserId')
  assert.ok(src.includes('verifiedAt: null'), 'Editing a certification must clear verifiedAt')
})

test('Phase 13A.3 Closure: next.config.mjs PWA NetworkOnly fallback uses Workbox precache lookup', () => {
  const src = readFileSync(join(ROOT, 'next.config.mjs'), 'utf8')
  assert.ok(
    src.includes("precacheFallback: { fallbackURL: '/offline.html' }"),
    'Workbox must resolve the revisioned offline page',
  )
  const offlineHtml = readFileSync(join(ROOT, 'public/offline.html'), 'utf8')
  assert.ok(offlineHtml.includes('Try again'), 'offline.html must include a recovery action')
})

test('Phase 13A.3 DEF-007/DEF-009: report export maps 401/403 and interactive export worker scopes by institutionId', () => {
  const reportExportSrc = readFileSync(join(ROOT, 'app/api/reports/export/route.ts'), 'utf8')
  assert.ok(reportExportSrc.includes('AuthorizationError'), 'report export must handle AuthorizationError')
  assert.ok(reportExportSrc.includes('status: 403'), 'report export must return 403 on cross-department/unauthorized access')

  const workerRouteSrc = readFileSync(join(ROOT, 'app/api/exports/worker/route.ts'), 'utf8')
  assert.ok(workerRouteSrc.includes('scopedInstitutionId'), 'worker route must scope interactive job claim by principal.institutionId')

  const exportJobsSrc = readFileSync(join(ROOT, 'lib/server/services/export-jobs.ts'), 'utf8')
  assert.ok(
    exportJobsSrc.includes('...(institutionId ? { institutionId } : {})'),
    'claimNextQueuedExportJob must filter by institutionId when provided',
  )
})
