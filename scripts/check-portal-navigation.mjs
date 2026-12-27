// Run only against a local build with a disposable test session for each role.
// ATTAINLY_TEST_STATES points outside the repo to admin.json, student.json,
// faculty.json and coordinator.json (Playwright storageState). Never commit them.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { chromium } from 'playwright'

const dir = process.env.ATTAINLY_TEST_STATES
assert.ok(dir, 'Set ATTAINLY_TEST_STATES to a local test session directory')
const base = new URL(process.env.ATTAINLY_TEST_BASE ?? 'http://localhost:3000')
assert.ok(['localhost', '127.0.0.1'].includes(base.hostname), 'Use an isolated local server')
const cases = [
  ['admin', '/admin/students', 'People', 'People', ['/admin/faculty', '/admin/people', '/admin/students']],
  ['student', '/student/academics', 'Portfolio', 'Portfolio', ['/student/achievements', '/student/documents']],
  ['faculty', '/faculty/experience', 'Portfolio', 'Portfolio', ['/faculty/qualifications', '/faculty/development']],
  ['coordinator', '/admin/verifications', 'Operations', 'More', ['/admin/action-center', '/admin/verifications']],
]
const browser = await chromium.launch()
try {
  for (const [role, start, desktop, mobile, destinations] of cases) {
    for (const javaScriptEnabled of [false, true]) {
      const page = await browser.newPage({ javaScriptEnabled, storageState: join(dir, role + '.json') })
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      try {
        await page.goto(new URL(start, base).href)
        assert.equal(new URL(page.url()).pathname, start, role + ' session or access mismatch')
        for (let i = 0; i < (javaScriptEnabled ? 30 : 2); i++) {
          const phone = i % 2 === 1
          await page.setViewportSize({ width: phone ? 390 : 1366, height: 820 })
          const nav = page.locator(phone ? 'nav[aria-label="Mobile navigation"]' : 'header nav')
          const menu = nav.locator('details').filter({ has: page.locator('summary', { hasText: phone ? mobile : desktop }) })
          const target = destinations[i % destinations.length]
          if (role === 'coordinator') assert.equal(await nav.locator('a[href="/admin/people"]').count(), 0)
          await menu.locator('summary').click()
          await menu.locator('a[href="' + target + '"]').click()
          await page.waitForURL(url => url.pathname === target, { timeout: 15000 })
          await page.locator('main [aria-busy="true"]').first().waitFor({ state: 'hidden', timeout: 15000 })
          assert.equal(new URL(page.url()).pathname, target)
        }
        assert.deepEqual(errors, [])
        console.log(role, { javaScriptEnabled, passed: true })
      } finally {
        await page.close()
      }
    }
  }
} finally {
  await browser.close()
}
