import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { resolvePostLoginDestination, sanitizeCallbackUrl } from '../lib/auth-redirect'

const ROOT = process.cwd()
const ORIGIN = 'https://attainly-recursa.vercel.app'

test('sanitizeCallbackUrl blocks open redirects, protocol-relative URLs, encoded slashes, control chars, and /login loops', () => {
  assert.equal(sanitizeCallbackUrl('https://evil.com/phish', ORIGIN), null)
  assert.equal(sanitizeCallbackUrl('//evil.com', ORIGIN), null)
  assert.equal(sanitizeCallbackUrl('/\\evil.com', ORIGIN), null)
  assert.equal(sanitizeCallbackUrl('/%2f/evil.com', ORIGIN), null)
  assert.equal(sanitizeCallbackUrl('/%5cevil.com', ORIGIN), null)
  assert.equal(sanitizeCallbackUrl('/student\r\nSet-Cookie:x', ORIGIN), null)
  assert.equal(sanitizeCallbackUrl('javascript:alert(1)', ORIGIN), null)
  assert.equal(sanitizeCallbackUrl('/login', ORIGIN), null)
  assert.equal(sanitizeCallbackUrl('/login?callbackUrl=%2Fstudent', ORIGIN), null)
  assert.equal(sanitizeCallbackUrl('/student/certifications?tab=all', ORIGIN), '/student/certifications?tab=all')
})

test('resolvePostLoginDestination enforces mustChangePassword, role-compatible callbackUrl, and role portals', () => {
  assert.equal(
    resolvePostLoginDestination({
      roleKey: 'STUDENT',
      mustChangePassword: true,
      callbackUrl: '/student',
      origin: ORIGIN,
    }),
    '/change-password',
  )
  assert.equal(
    resolvePostLoginDestination({
      roleKey: 'STUDENT',
      mustChangePassword: false,
      callbackUrl: '/admin/settings',
      origin: ORIGIN,
    }),
    '/student',
  )
  assert.equal(
    resolvePostLoginDestination({
      roleKey: 'DEPARTMENT_COORDINATOR',
      mustChangePassword: false,
      callbackUrl: '/admin/settings',
      origin: ORIGIN,
    }),
    '/admin/verifications',
  )
  assert.equal(
    resolvePostLoginDestination({
      roleKey: 'DEPARTMENT_COORDINATOR',
      mustChangePassword: false,
      callbackUrl: '/admin/verifications?status=PENDING',
      origin: ORIGIN,
    }),
    '/admin/verifications?status=PENDING',
  )
  assert.equal(
    resolvePostLoginDestination({
      roleKey: 'INSTITUTION_ADMIN',
      mustChangePassword: false,
      callbackUrl: '//evil.com',
      origin: ORIGIN,
    }),
    '/admin',
  )
  assert.equal(
    resolvePostLoginDestination({
      roleKey: 'FACULTY',
      mustChangePassword: false,
      callbackUrl: '/faculty/research',
      origin: ORIGIN,
    }),
    '/faculty/research',
  )
})

test('LoginForm confirms session before full-document navigation, uses AbortController, and avoids unauthenticated prefetch', () => {
  const src = readFileSync(join(ROOT, 'components/login-form.tsx'), 'utf8')
  assert.ok(!src.includes('router.prefetch'), 'Must not prefetch protected portal routes before authentication')
  assert.ok(src.includes('submittingRef'), 'Must guard against rapid double-click concurrent submissions')
  assert.ok(src.includes('AbortController'), 'Must abort timed-out/superseded auth requests')
  assert.ok(src.includes('attemptIdRef'), 'Must guard against late-resolving superseded attempts')
  assert.ok(src.includes('/api/auth/session'), 'Must confirm session establishment before navigating')
  assert.ok(src.includes('window.location.assign(destination)'), 'Must use deliberate full-document navigation post-auth')
  assert.ok(src.includes('AUTH_TIMEOUT_MS'), 'Must bound sign-in request with timeout so UI never hangs indefinitely')

  const nextCfg = readFileSync(join(ROOT, 'next.config.mjs'), 'utf8')
  assert.ok(nextCfg.includes("url.pathname.startsWith('/login')"), 'PWA must keep /login NetworkOnly')
})
