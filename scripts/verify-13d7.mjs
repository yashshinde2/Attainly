import { chromium } from 'playwright'
import assert from 'node:assert/strict'

const BASE_URL = process.env.VERIFY_BASE_URL ?? 'http://127.0.0.1:3099'
const CREDS = {
  admin: { email: 'admin@dypsem.attainly.demo', password: 'Dypsem#Admin$2026!9a' },
  coord: { email: 'coordinator.cse@dypsem.attainly.demo', password: 'Dypsem#Coord$2026!4b' },
  faculty: { email: 'faculty.cse.rich@dypsem.attainly.demo', password: 'Dypsem#Fac$2026!7c' },
  student: { email: 'student.cse.rich@dypsem.attainly.demo', password: 'Dypsem#StuRich$2026!2d' },
}

async function loginAs(page, email, password) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' })
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(password)
  await Promise.all([
    page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 20000 }),
    page.locator('button[type="submit"]').click(),
  ])
}

async function run() {
  const browser = await chromium.launch({ headless: true })
  const results = {
    cacheHeaders: {},
    sessionActivityAuth: null,
    sessionActivityUnauth: null,
    crossTabLogout: false,
    loginAutoCompleteOff: false,
    portalBenchmarksMs: {},
  }

  try {
    // 1. Check login form credential retention hardening
    const ctx1 = await browser.newContext({ viewport: { width: 1366, height: 820 } })
    const page1 = await ctx1.newPage()
    await page1.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' })
    const emailAc = await page1.locator('#email').getAttribute('autocomplete')
    const pwAc = await page1.locator('#password').getAttribute('autocomplete')
    results.loginAutoCompleteOff = emailAc === 'off' && pwAc === 'off'
    assert.equal(results.loginAutoCompleteOff, true, 'Login inputs must disable credential retention')

    // 2. Unauthenticated session-activity returns 401 + no-store
    const unauthRes = await page1.request.get(`${BASE_URL}/api/auth/session-activity`)
    results.sessionActivityUnauth = unauthRes.status()
    assert.equal(results.sessionActivityUnauth, 401)

    // 3. Student login, Cache-Control verification, heartbeat, and navigation benchmark
    await loginAs(page1, CREDS.student.email, CREDS.student.password)
    const studentResp = await page1.goto(`${BASE_URL}/student`, { waitUntil: 'domcontentloaded' })
    results.cacheHeaders.student = studentResp.headers()['cache-control'] ?? ''
    assert.ok(results.cacheHeaders.student.includes('no-store'), `Expected no-store on /student, got ${results.cacheHeaders.student}`)

    const hbRes = await page1.request.post(`${BASE_URL}/api/auth/session-activity`)
    results.sessionActivityAuth = hbRes.status()
    assert.equal(results.sessionActivityAuth, 200)

    const studentNavStart = performance.now()
    await page1.goto(`${BASE_URL}/student/academics`, { waitUntil: 'domcontentloaded' })
    results.portalBenchmarksMs.studentAcademics = Math.round(performance.now() - studentNavStart)

    // 4. Cross-tab logout synchronization
    const page2 = await ctx1.newPage()
    await page2.goto(`${BASE_URL}/student/achievements`, { waitUntil: 'networkidle' })
    await page1.evaluate((email) => {
      localStorage.setItem('attainly-auth-event', JSON.stringify({ type: 'LOGOUT', userEmail: email, ts: Date.now() }))
    }, CREDS.student.email)
    await page2.waitForURL((url) => url.pathname.startsWith('/login'), { timeout: 10000 })
    results.crossTabLogout = true
    await ctx1.close()

    // 5. Faculty, Admin, and Coordinator portal navigation benchmarks + Cache-Control
    for (const [role, cred, path, targetPath] of [
      ['faculty', CREDS.faculty, '/faculty', '/faculty/experience'],
      ['admin', CREDS.admin, '/admin', '/admin/verifications'],
      ['coord', CREDS.coord, '/admin/verifications', '/admin/reports'],
    ]) {
      const ctx = await browser.newContext({ viewport: { width: 1366, height: 820 } })
      const page = await ctx.newPage()
      await loginAs(page, cred.email, cred.password)
      const r1 = await page.goto(`${BASE_URL}${path}`, { waitUntil: 'domcontentloaded' })
      results.cacheHeaders[role] = r1.headers()['cache-control'] ?? ''
      assert.ok(results.cacheHeaders[role].includes('no-store'))
      const t0 = performance.now()
      await page.goto(`${BASE_URL}${targetPath}`, { waitUntil: 'domcontentloaded' })
      results.portalBenchmarksMs[role] = Math.round(performance.now() - t0)
      await ctx.close()
    }

    console.log(JSON.stringify({ ok: true, results }, null, 2))
  } finally {
    await browser.close()
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
