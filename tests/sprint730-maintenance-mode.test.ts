import assert from 'node:assert/strict'
import test from 'node:test'
import { NextRequest } from 'next/server'
import {
  buildMaintenanceHeaders,
  isMaintenanceAllowedPath,
  isMaintenanceModeEnabled,
  MAINTENANCE_BODY,
  MAINTENANCE_FULL_MESSAGE,
  MAINTENANCE_HEADING,
  renderMaintenanceHtml,
} from '../lib/maintenance-mode'
import { middleware } from '../middleware'

test('isMaintenanceModeEnabled defaults to false and only activates for explicit true', () => {
  assert.equal(isMaintenanceModeEnabled({}), false)
  assert.equal(isMaintenanceModeEnabled({ ATTAINLY_MAINTENANCE_MODE: '' }), false)
  assert.equal(isMaintenanceModeEnabled({ ATTAINLY_MAINTENANCE_MODE: 'false' }), false)
  assert.equal(isMaintenanceModeEnabled({ ATTAINLY_MAINTENANCE_MODE: '1' }), false)
  assert.equal(isMaintenanceModeEnabled({ ATTAINLY_MAINTENANCE_MODE: 'true' }), true)
  assert.equal(isMaintenanceModeEnabled({ ATTAINLY_MAINTENANCE_MODE: ' TRUE ' }), true)
})

test('isMaintenanceAllowedPath allows only reviewed health and static assets', () => {
  assert.equal(isMaintenanceAllowedPath('/api/health'), true)
  assert.equal(isMaintenanceAllowedPath('/_next/static/chunks/app.js'), true)
  assert.equal(isMaintenanceAllowedPath('/_next/image/test.png'), true)
  assert.equal(isMaintenanceAllowedPath('/favicon.ico'), true)
  assert.equal(isMaintenanceAllowedPath('/manifest.webmanifest'), true)
  assert.equal(isMaintenanceAllowedPath('/offline.html'), true)
  assert.equal(isMaintenanceAllowedPath('/sw.js'), true)
  assert.equal(isMaintenanceAllowedPath('/icons/icon-192.png'), true)

  const blocked = [
    '/',
    '/login',
    '/student',
    '/student/achievements',
    '/faculty',
    '/faculty/projects',
    '/admin',
    '/admin/verifications',
    '/change-password',
    '/api/auth/session',
    '/api/auth/callback/credentials',
    '/api/documents',
    '/api/github/connect',
    '/api/github/callback',
    '/api/maintenance/run',
    '/api/health/extra',
    '/maintenance',
  ]
  for (const p of blocked) {
    assert.equal(isMaintenanceAllowedPath(p), false, `Expected ${p} to be blocked during maintenance`)
  }
})

test('buildMaintenanceHeaders and renderMaintenanceHtml include required headers and copy', () => {
  const headers = buildMaintenanceHeaders()
  assert.equal(headers['Retry-After'], '300')
  assert.match(headers['Cache-Control'], /no-store/)
  assert.equal(headers['Pragma'], 'no-cache')
  assert.equal(headers['Expires'], '0')
  assert.equal(headers['X-Attainly-Maintenance'], '1')
  assert.equal(headers['X-Content-Type-Options'], 'nosniff')

  const html = renderMaintenanceHtml()
  assert.ok(html.includes(MAINTENANCE_HEADING))
  assert.ok(html.includes(MAINTENANCE_BODY))
  assert.ok(html.includes('HTTP 503'))
})

test('middleware enforces 503 across pages, APIs, Server Actions, auth, GitHub, and cron without bypasses', async () => {
  const prev = process.env.ATTAINLY_MAINTENANCE_MODE
  process.env.ATTAINLY_MAINTENANCE_MODE = 'true'
  try {
    // Allowed health endpoint passes through
    const healthRes = await middleware(new NextRequest('http://localhost/api/health'))
    assert.notEqual(healthRes.status, 503)

    // Page routes return 503 HTML even with bypass query params or cookies
    for (const url of [
      'http://localhost/?bypass=1',
      'http://localhost/login?maintenance=false',
      'http://localhost/student/achievements',
      'http://localhost/faculty/projects',
      'http://localhost/admin/verifications',
    ]) {
      const req = new NextRequest(url, { headers: { cookie: 'maintenance_bypass=1' } })
      const res = await middleware(req)
      assert.equal(res.status, 503, `Expected 503 for ${url}`)
      assert.equal(res.headers.get('retry-after'), '300')
      assert.match(res.headers.get('cache-control') ?? '', /no-store/)
      const body = await res.text()
      assert.ok(body.includes(MAINTENANCE_HEADING))
      assert.ok(body.includes(MAINTENANCE_BODY))
    }

    // API routes (including GET cron & OAuth callback) return 503 JSON
    for (const apiUrl of [
      'http://localhost/api/auth/session',
      'http://localhost/api/documents',
      'http://localhost/api/github/connect',
      'http://localhost/api/github/callback?code=abc',
      'http://localhost/api/maintenance/run',
    ]) {
      const res = await middleware(new NextRequest(apiUrl, { method: 'GET' }))
      assert.equal(res.status, 503, `Expected 503 for ${apiUrl}`)
      const json = await res.json()
      assert.equal(json.maintenance, true)
      assert.equal(json.error, MAINTENANCE_FULL_MESSAGE)
    }

    // Server Action requests (Next-Action header) return 503 JSON
    const actionRes = await middleware(
      new NextRequest('http://localhost/student/achievements', {
        method: 'POST',
        headers: { 'next-action': 'fake-action-id' },
      }),
    )
    assert.equal(actionRes.status, 503)
    const actionJson = await actionRes.json()
    assert.equal(actionJson.maintenance, true)
  } finally {
    if (prev === undefined) delete process.env.ATTAINLY_MAINTENANCE_MODE
    else process.env.ATTAINLY_MAINTENANCE_MODE = prev
  }
})

test('middleware does not block normal requests when ATTAINLY_MAINTENANCE_MODE is disabled', async () => {
  const prev = process.env.ATTAINLY_MAINTENANCE_MODE
  delete process.env.ATTAINLY_MAINTENANCE_MODE
  try {
    const loginRes = await middleware(new NextRequest('http://localhost/login'))
    assert.notEqual(loginRes.status, 503)
    const healthRes = await middleware(new NextRequest('http://localhost/api/health'))
    assert.notEqual(healthRes.status, 503)
  } finally {
    if (prev !== undefined) process.env.ATTAINLY_MAINTENANCE_MODE = prev
  }
})
