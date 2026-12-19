import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { NextRequest } from 'next/server'
import { encode } from 'next-auth/jwt'
import { POST as logoutPost } from '../app/api/auth/logout/route'

test('H01: POST /api/auth/logout does NOT revoke or clear cookies for a newer sessionId', async () => {
  const prevSecret = process.env.NEXTAUTH_SECRET
  const secret = 'test-13d7h-logout-secret-32-chars-min'
  process.env.NEXTAUTH_SECRET = secret
  try {
    const newerJwt = await encode({
      token: {
        sub: 'user-b',
        institutionId: 'inst-1',
        sessionId: 'session-new-account-b',
        issuedAt: Date.now(),
        lastActivityAt: Date.now(),
      },
      secret,
      maxAge: 3600,
    })

    const req = new NextRequest('http://127.0.0.1:3099/api/auth/logout', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: `next-auth.session-token=${newerJwt}`,
      },
      body: JSON.stringify({ expectedSessionId: 'session-old-account-a' }),
    })

    const res = await logoutPost(req)
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.deepEqual(body, { ok: true, revoked: false, staleSession: true })
    // Must NOT emit Set-Cookie clearing the newer account's session token
    const setCookie = res.headers.get('set-cookie') ?? ''
    assert.equal(setCookie.includes('next-auth.session-token='), false)
  } finally {
    if (prevSecret === undefined) delete process.env.NEXTAUTH_SECRET
    else process.env.NEXTAUTH_SECRET = prevSecret
  }
})

test('H02/H03/H05: SessionGuard enforces bounded init failures, server-confirmed activity, and inert background', () => {
  const src = readFileSync('components/shared/session-guard.tsx', 'utf8')
  assert.match(src, /MAX_INIT_FAILURES\s*=\s*3/)
  assert.match(src, /Unable to verify session/)
  assert.match(src, /serverConfirmedActivityRef/)
  assert.match(src, /BROADCAST_THROTTLE_MS/)
  assert.match(src, /setAttribute\('inert',\s*''\)/)
  assert.match(src, /setAttribute\('aria-hidden',\s*'true'\)/)
})

test('H04: setInstitutionUserActive wraps user update and AuthSession revocation in a single transaction', () => {
  const src = readFileSync('lib/server/services/institution-user.ts', 'utf8')
  assert.match(src, /prisma\.\$transaction\(async\s*\(tx\)\s*=>/)
  assert.match(src, /tx\.authSession\.updateMany/)
})
