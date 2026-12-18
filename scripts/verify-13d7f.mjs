import { chromium } from 'playwright'
import assert from 'node:assert/strict'

const BASE_URL = process.env.VERIFY_BASE_URL ?? 'http://127.0.0.1:3099'
const NAV_SAMPLES = Number(process.env.BENCH_NAV_SAMPLES || 100)

const CREDS = {
  admin: { email: 'admin@dypsem.attainly.demo', password: 'Dypsem#Admin$2026!9a' },
  coord: { email: 'coordinator.cse@dypsem.attainly.demo', password: 'Dypsem#Coord$2026!4b' },
  faculty: { email: 'faculty.cse.rich@dypsem.attainly.demo', password: 'Dypsem#Fac$2026!7c' },
  student: { email: 'student.cse.rich@dypsem.attainly.demo', password: 'Dypsem#StuRich$2026!2d' },
}

function pct(sorted, p) {
  if (!sorted.length) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return Math.round(sorted[idx] * 100) / 100
}

async function loginThroughUi(page, email, password) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' })
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(password)
  await Promise.all([
    page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 20000 }),
    page.locator('button[type="submit"]').click(),
  ])
  await page.waitForLoadState('networkidle')
}

async function testRealMultiTabLogout(browser, roleKey, cred, paths) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 820 } })
  const tabA = await ctx.newPage()
  await loginThroughUi(tabA, cred.email, cred.password)
  await tabA.goto(`${BASE_URL}${paths[0]}`, { waitUntil: 'networkidle' })

  const tabB = await ctx.newPage()
  await tabB.goto(`${BASE_URL}${paths[1]}`, { waitUntil: 'networkidle' })

  const tabC = await ctx.newPage()
  await tabC.goto(`${BASE_URL}${paths[2]}`, { waitUntil: 'networkidle' })

  // Click actual account menu button in Tab A, then actual Sign out button
  const accountBtn = tabA.locator('button[aria-label="Account menu"]').first()
  await accountBtn.click()
  const signOutBtn = tabA.locator('button[role="menuitem"]:has-text("Sign out")').first()
  await Promise.all([
    tabA.waitForURL((url) => url.pathname.startsWith('/login'), { timeout: 15000 }),
    signOutBtn.click(),
  ])

  // Verify Tab B and Tab C immediately redirect to /login
  await Promise.all([
    tabB.waitForURL((url) => url.pathname.startsWith('/login'), { timeout: 10000 }),
    tabC.waitForURL((url) => url.pathname.startsWith('/login'), { timeout: 10000 }),
  ])

  // Verify server session and protected API endpoints return 401
  const sa = await tabA.request.get(`${BASE_URL}/api/auth/session-activity`)
  assert.equal(sa.status(), 401, `${roleKey}: /api/auth/session-activity must return 401 after logout`)
  const docs = await tabA.request.get(`${BASE_URL}/api/documents/mine`)
  assert.equal(docs.status(), 401, `${roleKey}: /api/documents/mine must return 401 after logout`)

  // Verify cookies invalidated
  const cookies = await ctx.cookies()
  const activeSessionCookie = cookies.find((c) => c.name.includes('next-auth.session-token') && c.value.length > 0)
  assert.equal(activeSessionCookie, undefined, `${roleKey}: session cookie must be cleared`)

  // Browser Back and reload each protected route must stay on /login
  await tabA.goBack().catch(() => {})
  await tabA.waitForTimeout(300)
  for (const p of paths) {
    await tabB.goto(`${BASE_URL}${p}`, { waitUntil: 'domcontentloaded' })
    assert.ok(tabB.url().includes('/login'), `${roleKey}: reloading ${p} after logout must redirect to /login`)
  }

  // Sign in with a different account and verify no old drafts remain
  const otherCred = roleKey === 'student' ? CREDS.faculty : CREDS.student
  await loginThroughUi(tabA, otherCred.email, otherCred.password)
  const draftsLeft = await tabA.evaluate(() =>
    Object.keys(localStorage).filter((k) => k.startsWith('attainly-draft:')),
  )
  assert.equal(draftsLeft.length, 0, `${roleKey}: old drafts must be cleared on logout`)
  await ctx.close()
}

async function testLoginCredentialRetention(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 820 } })
  const page = await ctx.newPage()
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' })
  await page.locator('#email').fill('wrong@dypsem.attainly.demo')
  await page.locator('#password').fill('WrongPass123!')
  // Toggle visibility
  await page.locator('button[aria-label="Show password"]').click()
  assert.equal(await page.locator('#password').getAttribute('type'), 'text')
  await page.locator('button[type="submit"]').click()
  await page.locator('[role="alert"]').waitFor({ state: 'visible', timeout: 10000 })

  // Reload / Back-Forward clears application fields & resets visibility
  await page.reload({ waitUntil: 'networkidle' })
  assert.equal(await page.locator('#email').inputValue(), '')
  assert.equal(await page.locator('#password').inputValue(), '')
  assert.equal(await page.locator('#password').getAttribute('type'), 'password')
  await ctx.close()
}

async function benchmarkClientClickNavigation(browser) {
  const routesToMeasure = [
    { name: 'Student Academics', role: 'student', start: '/student', href: '/student/academics', samples: Math.ceil(NAV_SAMPLES / 4) },
    { name: 'Student Research', role: 'student', start: '/student/academics', href: '/student/research', samples: Math.ceil(NAV_SAMPLES / 4) },
    { name: 'Faculty Teaching', role: 'faculty', start: '/faculty', href: '/faculty/experience', samples: Math.ceil(NAV_SAMPLES / 4) },
    { name: 'Admin Verifications', role: 'admin', start: '/admin', href: '/admin/verifications', samples: Math.ceil(NAV_SAMPLES / 4) },
  ]

  const report = {}
  for (const item of routesToMeasure) {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 820 } })
    const page = await ctx.newPage()
    await loginThroughUi(page, CREDS[item.role].email, CREDS[item.role].password)

    const latencies = []
    const reqCounts = []
    const transferBytes = []
    let failures = 0

    for (let i = 0; i < item.samples; i++) {
      const targetHref = i % 2 === 0 ? item.href : item.start
      let reqCount = 0
      let bytes = 0
      const onResponse = async (res) => {
        reqCount++
        try {
          const buf = await res.body().catch(() => null)
          if (buf) bytes += buf.length
        } catch {
          // ignore
        }
      }
      page.on('response', onResponse)
      try {
        const link = page.locator(`a[href="${targetHref}"]`).first()
        const t0 = performance.now()
        await Promise.all([
          page.waitForURL((u) => u.pathname === targetHref, { timeout: 10000 }),
          link.click(),
        ])
        await page.locator('main h1, main h2').first().waitFor({ state: 'visible', timeout: 10000 })
        latencies.push(performance.now() - t0)
        reqCounts.push(reqCount)
        transferBytes.push(bytes)
      } catch {
        failures++
      } finally {
        page.off('response', onResponse)
      }
    }

    const sorted = [...latencies].sort((a, b) => a - b)
    report[item.name] = {
      samples: item.samples,
      failures,
      p50Ms: pct(sorted, 50),
      p95Ms: pct(sorted, 95),
      p99Ms: pct(sorted, 99),
      avgRequests: reqCounts.length ? Math.round((reqCounts.reduce((a, b) => a + b, 0) / reqCounts.length) * 10) / 10 : 0,
      avgBytes: transferBytes.length ? Math.round(transferBytes.reduce((a, b) => a + b, 0) / transferBytes.length) : 0,
    }
    await ctx.close()
  }
  return report
}

async function run() {
  const browser = await chromium.launch({ headless: true })
  try {
    await testLoginCredentialRetention(browser)
    await testRealMultiTabLogout(browser, 'student', CREDS.student, ['/student/academics', '/student/research', '/student/resume'])
    await testRealMultiTabLogout(browser, 'faculty', CREDS.faculty, ['/faculty/experience', '/faculty/research', '/faculty/cv'])
    await testRealMultiTabLogout(browser, 'admin', CREDS.admin, ['/admin/events', '/admin/people', '/admin/reports'])
    await testRealMultiTabLogout(browser, 'coord', CREDS.coord, ['/admin/verifications', '/admin/reports', '/admin/events'])

    const navPerf = await benchmarkClientClickNavigation(browser)
    console.log(JSON.stringify({ ok: true, multiTabLogoutAllRoles: 'PASS', loginRetention: 'PASS', navPerf }, null, 2))
  } finally {
    await browser.close()
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
