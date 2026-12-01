import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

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
  const src = readFileSync(join(ROOT, 'app/api/admin/verifications/bulk/route.ts'), 'utf8')
  assert.ok(src.includes('AuthenticationRequiredError'), 'Expected AuthenticationRequiredError handling')
  assert.ok(src.includes('? 401'), 'Expected 401 status for unauthenticated requests')
  assert.ok(src.includes('? 403'), 'Expected 403 status for unauthorized requests')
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
