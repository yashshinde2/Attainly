import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const BASE_URL = process.env.VERIFY_BASE_URL ?? 'http://127.0.0.1:3099'
const NAV_SAMPLES = Number(process.env.BENCH_NAV_SAMPLES || 25)
const OUT_DIR = join(process.cwd(), 'docs', 'hardening')
mkdirSync(OUT_DIR, { recursive: true })

const CREDS = {
  admin: { email: 'admin@dypsem.attainly.demo', password: 'Dypsem#Admin$2026!9a' },
  coord: { email: 'coordinator.cse@dypsem.attainly.demo', password: 'Dypsem#Coord$2026!4b' },
  faculty: { email: 'faculty.cse.rich@dypsem.attainly.demo', password: 'Dypsem#Fac$2026!7c' },
  student: { email: 'student.cse.rich@dypsem.attainly.demo', password: 'Dypsem#StuRich$2026!2d' },
}

const WIDTHS = [320, 360, 390, 412, 430, 768, 820, 870, 871, 1024, 1280, 1366, 1440, 1920]

function pct(sorted, p) {
  if (!sorted.length) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return Math.round(sorted[idx] * 100) / 100
}

function csvCell(v) {
  const s = String(v ?? '')
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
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

async function clickVisibleNavLink(page, targetHref, menuLabel) {
  const direct = page.locator(`a[href="${targetHref}"]`).first()
  if (await direct.isVisible().catch(() => false)) {
    await direct.click()
    return
  }
  if (menuLabel) {
    const trigger = page.locator(`button:has-text("${menuLabel}")`).first()
    if (await trigger.isVisible().catch(() => false)) {
      await trigger.click()
      const menuItem = page.locator(`a[href="${targetHref}"]`).first()
      await menuItem.waitFor({ state: 'visible', timeout: 5000 })
      await menuItem.click()
      return
    }
  }
  throw new Error(`No visible navigation link or menu path found for ${targetHref} (menu: ${menuLabel ?? 'none'})`)
}

async function testLogoutFailureAndRetry(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 820 } })
  const page = await ctx.newPage()
  await loginThroughUi(page, CREDS.student.email, CREDS.student.password)

  // Intercept logout to simulate DB 503 failure
  let failLogout = true
  await page.route('**/api/auth/logout', async (route) => {
    if (failLogout) {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ ok: false, revoked: false, error: 'REVOCATION_FAILED' }),
      })
    } else {
      await route.continue()
    }
  })

  await page.locator('button[aria-label="Account menu"]').first().click()
  await page.locator('button[role="menuitem"]:has-text("Sign out")').first().click()

  // Must conceal protected content immediately, then transition to locked retry state on 503
  const lockedTitle = page.locator('#session-locked-title')
  await lockedTitle.waitFor({ state: 'visible', timeout: 5000 })
  await page.locator('#session-locked-title:has-text("Sign-out incomplete")').waitFor({ state: 'visible', timeout: 5000 })
  assert.equal((await lockedTitle.textContent())?.trim(), 'Sign-out incomplete')
  const retryBtn = page.locator('button:has-text("Retry sign out")')
  await retryBtn.waitFor({ state: 'visible', timeout: 5000 })
  assert.ok(!page.url().includes('/login'), 'Must NOT redirect to /login on unconfirmed 503 logout')

  // Now recover and retry
  failLogout = false
  await retryBtn.click()
  await page.waitForFunction(() => window.location.pathname.startsWith('/login'), { timeout: 15000 })
  await page.locator('#email').waitFor({ state: 'visible', timeout: 15000 })
  await ctx.close()
  return 'PASS'
}

async function testCredentialRetentionAudit(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 820 } })
  const page = await ctx.newPage()
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' })
  await page.locator('#email').fill(CREDS.student.email)
  await page.locator('#password').fill('WrongPassword!999')
  await page.locator('button[type="submit"]').click()
  await page.locator('[role="alert"]').waitFor({ state: 'visible', timeout: 10000 })

  const leakedInStorage = await page.evaluate((secret) => {
    const ls = Object.values(localStorage).join(' ')
    const ss = Object.values(sessionStorage).join(' ')
    return ls.includes(secret) || ss.includes(secret) || location.href.includes(secret)
  }, 'WrongPassword!999')
  assert.equal(leakedInStorage, false, 'Password must never appear in storage or URL')

  await page.reload({ waitUntil: 'networkidle' })
  assert.equal(await page.locator('#email').inputValue(), '')
  assert.equal(await page.locator('#password').inputValue(), '')
  await ctx.close()
  return 'PASS'
}

async function runPriorityNavigationAndPerf(browser) {
  const targets = [
    { role: 'student', name: 'Student Academics', start: '/student', href: '/student/academics', menu: null },
    { role: 'student', name: 'Student Research', start: '/student', href: '/student/research', menu: 'Portfolio' },
    { role: 'student', name: 'Student Career', start: '/student', href: '/student/career', menu: 'Portfolio' },
    { role: 'student', name: 'Student Courses', start: '/student', href: '/student/courses', menu: 'Portfolio' },
    { role: 'student', name: 'Student Resume', start: '/student', href: '/student/resume', menu: 'Portfolio' },
    { role: 'faculty', name: 'Faculty Teaching', start: '/faculty', href: '/faculty/experience', menu: null },
    { role: 'faculty', name: 'Faculty Academic CV', start: '/faculty', href: '/faculty/cv', menu: 'Portfolio' },
    { role: 'faculty', name: 'Faculty Research', start: '/faculty', href: '/faculty/research', menu: null },
    { role: 'faculty', name: 'Faculty Consultancy', start: '/faculty', href: '/faculty/consultancy', menu: 'Portfolio' },
    { role: 'faculty', name: 'Faculty Courses', start: '/faculty', href: '/faculty/courses', menu: 'Portfolio' },
  ]

  const navRows = [['route_name', 'role', 'href', 'menu', 'status', 'heading', 'has_error_boundary']]
  const perfRaw = [['route_name', 'direction', 'sample', 'duration_ms', 'requests', 'bytes', 'status']]
  const perfSummary = [['route_name', 'direction', 'samples', 'failures', 'p50_ms', 'p95_ms', 'p99_ms', 'avg_requests', 'avg_bytes']]
  let totalFailures = 0

  const contexts = {}
  const pages = {}
  try {
    for (const role of ['student', 'faculty']) {
      contexts[role] = await browser.newContext({ viewport: { width: 1366, height: 820 } })
      pages[role] = await contexts[role].newPage()
      await loginThroughUi(pages[role], CREDS[role].email, CREDS[role].password)
    }

    for (const t of targets) {
      const page = pages[t.role]
      const fwdLat = []
      const fwdReqs = []
      const fwdBytes = []
      let fwdFail = 0
      let headingText = ''
      let hasErr = false

      for (let i = 0; i < NAV_SAMPLES; i++) {
        // Navigate back to start cleanly first (reverse path)
        if (new URL(page.url()).pathname !== t.start) {
          await clickVisibleNavLink(page, t.start, null).catch(async () => {
            await page.goto(`${BASE_URL}${t.start}`, { waitUntil: 'networkidle' })
          })
          await page.waitForURL((u) => u.pathname === t.start, { timeout: 10000 })
        }

        let reqs = 0
        let bytes = 0
        const onRes = async (res) => {
          reqs++
          try {
            const buf = await res.body().catch(() => null)
            if (buf) bytes += buf.length
          } catch {
            // ignore
          }
        }
        page.on('response', onRes)
        const t0 = performance.now()
        try {
          await clickVisibleNavLink(page, t.href, t.menu)
          await page.waitForURL((u) => u.pathname === t.href, { timeout: 10000 })
          const heading = page.locator('main h1, main h2').first()
          await heading.waitFor({ state: 'visible', timeout: 10000 })
          const bodyText = await page.locator('body').innerText()
          if (bodyText.includes('Something went wrong loading this page')) {
            hasErr = true
            throw new Error(`Error boundary detected on ${t.href}`)
          }
          if (i === 0) headingText = (await heading.textContent())?.trim() ?? ''
          const dur = performance.now() - t0
          fwdLat.push(dur)
          fwdReqs.push(reqs)
          fwdBytes.push(bytes)
          perfRaw.push([t.name, 'forward', i + 1, Math.round(dur * 100) / 100, reqs, bytes, 'PASS'])
        } catch (err) {
          fwdFail++
          totalFailures++
          perfRaw.push([t.name, 'forward', i + 1, Math.round((performance.now() - t0) * 100) / 100, reqs, bytes, `FAIL:${err.message}`])
        } finally {
          page.off('response', onRes)
        }
      }

      const sorted = [...fwdLat].sort((a, b) => a - b)
      perfSummary.push([
        t.name,
        'forward',
        NAV_SAMPLES,
        fwdFail,
        pct(sorted, 50),
        pct(sorted, 95),
        pct(sorted, 99),
        fwdReqs.length ? Math.round((fwdReqs.reduce((a, b) => a + b, 0) / fwdReqs.length) * 10) / 10 : 0,
        fwdBytes.length ? Math.round(fwdBytes.reduce((a, b) => a + b, 0) / fwdBytes.length) : 0,
      ])
      navRows.push([t.name, t.role, t.href, t.menu ?? 'direct', fwdFail === 0 ? 'PASS' : 'FAIL', headingText, String(hasErr)])
    }
  } finally {
    for (const ctx of Object.values(contexts)) {
      await ctx.close()
    }
  }

  writeFileSync(join(OUT_DIR, 'Attainly-13D7G-nav-execution.csv'), navRows.map((r) => r.map(csvCell).join(',')).join('\n'))
  writeFileSync(join(OUT_DIR, 'Attainly-13D7G-perf-raw.csv'), perfRaw.map((r) => r.map(csvCell).join(',')).join('\n'))
  writeFileSync(join(OUT_DIR, 'Attainly-13D7G-perf-summary.csv'), perfSummary.map((r) => r.map(csvCell).join(',')).join('\n'))

  return { totalFailures, navRows: navRows.slice(1), perfSummary: perfSummary.slice(1) }
}

async function testResponsiveWidths(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 820 } })
  const page = await ctx.newPage()
  await loginThroughUi(page, CREDS.student.email, CREDS.student.password)
  const overflows = []
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 820 })
    await page.waitForTimeout(80)
    const ov = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    if (ov > 2) overflows.push({ width, overflowPx: ov })
  }
  await ctx.close()
  return overflows
}

async function run() {
  const browser = await chromium.launch({ headless: true })
  try {
    const logoutFailRetry = await testLogoutFailureAndRetry(browser)
    const credRetention = await testCredentialRetentionAudit(browser)
    const responsiveOverflows = await testResponsiveWidths(browser)
    const nav = await runPriorityNavigationAndPerf(browser)

    console.log(
      JSON.stringify(
        {
          ok: nav.totalFailures === 0 && responsiveOverflows.length === 0,
          logoutFailRetry,
          credRetention,
          responsiveOverflows,
          totalNavFailures: nav.totalFailures,
          perfSummary: nav.perfSummary,
        },
        null,
        2,
      ),
    )

    if (nav.totalFailures > 0) {
      process.exitCode = 1
    }
  } finally {
    await browser.close()
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
