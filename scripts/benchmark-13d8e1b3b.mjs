import { resolve, join } from 'node:path'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'

const require = createRequire(resolve(process.cwd(), 'package.json'))
const { chromium, firefox, webkit } = require('playwright')

const BASE_URL = process.env.VERIFY_BASE_URL ?? 'http://127.0.0.1:3099'
const SAMPLES = Number(process.env.BENCH_SAMPLES || 100)
const OUT_DIR = join(process.cwd(), 'docs', 'hardening')
const FAIL_DIR = join(OUT_DIR, 'failures-13d8e1b3b')
mkdirSync(OUT_DIR, { recursive: true })
mkdirSync(FAIL_DIR, { recursive: true })

const CREDS = {
  admin: { email: 'admin@dypsem.attainly.demo', password: 'Dypsem#Admin$2026!9a' },
  coord: { email: 'coordinator.cse@dypsem.attainly.demo', password: 'Dypsem#Coord$2026!4b' },
  faculty: { email: 'faculty.cse.rich@dypsem.attainly.demo', password: 'Dypsem#Fac$2026!7c' },
  student: { email: 'student.cse.rich@dypsem.attainly.demo', password: 'Dypsem#StuRich$2026!2d' },
}

const TARGETS = [
  { role: 'admin', name: 'Admin Events (KPI Card)', start: '/admin', href: '/admin/events', menu: null, heading: 'Institutional Event Management', control: 'button:has-text("Reports")', thresholdMs: 500 },
  { role: 'admin', name: 'Admin Events (Operations Menu)', start: '/admin', href: '/admin/events', menu: 'Operations', heading: 'Institutional Event Management', control: 'button:has-text("Reports")', thresholdMs: 500 },
  { role: 'admin', name: 'Admin Verifications', start: '/admin', href: '/admin/verifications', menu: 'Operations', heading: 'Centralized Verification Center', control: 'select, button', thresholdMs: 500 },
  { role: 'admin', name: 'Admin Documents', start: '/admin', href: '/admin/documents', menu: 'Reports', heading: 'Institutional Document Vault', control: 'input[type="search"]', thresholdMs: 750 },
  { role: 'student', name: 'Student Academics', start: '/student', href: '/student/academics', menu: null, heading: 'Academic Performance', control: 'main button, main input', thresholdMs: 500 },
  { role: 'student', name: 'Student Research', start: '/student', href: '/student/research', menu: 'Portfolio', heading: 'Research Publications', control: 'main button, main input', thresholdMs: 500 },
  { role: 'student', name: 'Student Courses', start: '/student', href: '/student/courses', menu: 'Portfolio', heading: 'Academic Courses', control: 'main input, main select, main button', thresholdMs: 500 },
  { role: 'student', name: 'Student Career', start: '/student', href: '/student/career', menu: 'Portfolio', heading: 'Placement Offers', control: 'main button, main input', thresholdMs: 500 },
  { role: 'student', name: 'Student Resume', start: '/student', href: '/student/resume', menu: 'Portfolio', heading: 'Resume Builder', control: 'main button', thresholdMs: 500 },
  { role: 'faculty', name: 'Faculty Teaching', start: '/faculty', href: '/faculty/experience', menu: null, heading: 'Teaching Workload', control: 'main input', thresholdMs: 500 },
  { role: 'faculty', name: 'Faculty Academic CV', start: '/faculty', href: '/faculty/cv', menu: 'Portfolio', heading: 'Academic CV', control: 'main button', thresholdMs: 500 },
  { role: 'faculty', name: 'Faculty Research', start: '/faculty', href: '/faculty/research', menu: null, heading: 'Research Publications', control: 'main button, main input', thresholdMs: 500 },
  { role: 'faculty', name: 'Faculty Courses', start: '/faculty', href: '/faculty/courses', menu: 'Portfolio', heading: 'Courses', control: 'main input, main select, main button, main table', thresholdMs: 500 },
  { role: 'faculty', name: 'Faculty Consultancy', start: '/faculty', href: '/faculty/consultancy', menu: 'Portfolio', heading: 'Consultancy', control: 'main button, main input', thresholdMs: 500 },
  { role: 'coord', name: 'Coord Verifications', start: '/admin/events', href: '/admin/verifications', menu: 'Operations', heading: 'Centralized Verification Center', control: 'select, button', thresholdMs: 500 },
  { role: 'coord', name: 'Coord Events', start: '/admin/verifications', href: '/admin/events', menu: 'Operations', heading: 'Institutional Event Management', control: 'button:has-text("Reports")', thresholdMs: 500 },
  { role: 'coord', name: 'Coord Documents', start: '/admin/verifications', href: '/admin/documents', menu: 'Reports', heading: 'Institutional Document Vault', control: 'input[type="search"]', thresholdMs: 750 },
]

function pct(sorted, p) {
  if (!sorted.length) return 0
  return Math.round(sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))] * 100) / 100
}

function csvCell(v) {
  const s = String(v ?? '')
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

async function waitForSourceReady(page) {
  await page.locator('main h1, main h2').first().waitFor({ state: 'visible', timeout: 15000 })
}

async function login(page, email, pw) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' })
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(pw)
  await page.locator('button[type="submit"]').click()
  await page.waitForFunction(() => !window.location.pathname.startsWith('/login'), { timeout: 25000 })
  await waitForSourceReady(page)
}

async function openAndClickNav(page, href, menu) {
  let retries = 0
  if (menu) {
    const trig = page.locator(`header button:has-text("${menu}"), nav button:has-text("${menu}")`).first()
    await trig.waitFor({ state: 'visible', timeout: 10000 })
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) retries++
      const expanded = await trig.getAttribute('aria-expanded')
      if (expanded !== 'true') {
        await trig.click()
      }
      const item = page.locator(`[role="menu"] a[href="${href}"]`).first()
      try {
        await item.waitFor({ state: 'visible', timeout: 3000 })
        await item.click()
        return retries
      } catch {
        if (attempt === 1) throw new Error(`Menu item ${menu} -> ${href} did not become visible`)
      }
    }
  }
  const direct = page.locator(`main a[href="${href}"], header a[href="${href}"], nav a[href="${href}"]`).first()
  await direct.waitFor({ state: 'visible', timeout: 10000 })
  await direct.click()
  return retries
}

async function runChromiumMatrix() {
  const raw = [['destination', 'sample', 'status', 'duration_ms', 'retries', 'requests', 'encoded_bytes', 'decoded_bytes', 'console_errors', 'page_errors', 'failed_reqs', 'nav_cancels', 'http_errors', 'error']]
  const summary = [['destination', 'samples', 'failures', 'retries', 'p50_ms', 'p95_ms', 'p99_ms', 'max_ms', 'threshold_ms', 'threshold_pass', 'avg_requests', 'avg_encoded_bytes', 'avg_decoded_bytes']]
  let totalFailures = 0
  let thresholdFailures = 0

  const browser = await chromium.launch({ headless: true })
  try {
    for (const role of ['admin', 'student', 'faculty', 'coord']) {
      const ctx = await browser.newContext({ viewport: { width: 1366, height: 820 } })
      const page = await ctx.newPage()
      await login(page, CREDS[role].email, CREDS[role].password)

      for (const t of TARGETS.filter((x) => x.role === role)) {
        const lats = []
        const reqsArr = []
        const encArr = []
        const decArr = []
        let fails = 0
        let totalRetries = 0

        for (let i = 0; i < SAMPLES; i++) {
          if (i % 25 === 0) {
            process.stderr.write(`[chromium] ${t.name} ${i}/${SAMPLES}\n`)
          }
          if (new URL(page.url()).pathname !== t.start) {
            await page.goto(`${BASE_URL}${t.start}`, { waitUntil: 'domcontentloaded' })
          }
          await waitForSourceReady(page)

          let reqs = 0
          let encBytes = 0
          let hasEncoded = false
          let decBytes = 0
          let consoleErrs = 0
          let pageErrs = 0
          let failedReqs = 0
          let navCancels = 0
          let httpErrs = 0
          const pendingBodies = []

          const onRes = (res) => {
            reqs++
            if (res.status() >= 400) httpErrs++
            pendingBodies.push(
              res.request().sizes().then((sz) => {
                // Only accumulate valid non-negative encoded byte sizes (Chromium returns -1 for cached/streaming)
                if (typeof sz.responseBodySize === 'number' && sz.responseBodySize >= 0) {
                  encBytes += sz.responseBodySize
                  hasEncoded = true
                }
              }).catch(() => {}),
            )
            pendingBodies.push(
              res.body().then((b) => {
                decBytes += b.length
              }).catch(() => {}),
            )
          }
          const onConsole = (msg) => {
            if (msg.type() === 'error') consoleErrs++
          }
          const onPageErr = () => {
            pageErrs++
          }
          const onReqFail = (req) => {
            const reason = req.failure()?.errorText ?? ''
            if (/ERR_ABORTED|canceled/i.test(reason)) {
              navCancels++
            } else {
              failedReqs++
            }
          }

          page.on('response', onRes)
          page.on('console', onConsole)
          page.on('pageerror', onPageErr)
          page.on('requestfailed', onReqFail)

          const t0 = performance.now()
          let sampleRetries = 0
          try {
            sampleRetries = await openAndClickNav(page, t.href, t.menu)
            totalRetries += sampleRetries
            await page.waitForURL((u) => u.pathname === t.href, { timeout: 10000 })
            await page.locator(`main h1:has-text("${t.heading}"), main h2:has-text("${t.heading}")`).first().waitFor({ state: 'visible', timeout: 10000 })
            if (t.control) {
              await page.locator(t.control).first().waitFor({ state: 'visible', timeout: 5000 })
            }
            const bodyText = await page.locator('body').innerText()
            if (bodyText.includes('Something went wrong loading this page')) {
              throw new Error('Error boundary detected')
            }
            const dur = Math.round((performance.now() - t0) * 100) / 100
            await Promise.allSettled(pendingBodies)
            if (httpErrs > 0 || pageErrs > 0 || consoleErrs > 0 || failedReqs > 0) {
              throw new Error(`httpErr=${httpErrs} pageErr=${pageErrs} consoleErr=${consoleErrs} failedReq=${failedReqs}`)
            }
            lats.push(dur)
            reqsArr.push(reqs)
            if (hasEncoded) encArr.push(encBytes)
            decArr.push(decBytes)
            raw.push([t.name, i + 1, 'PASS', dur, sampleRetries, reqs, hasEncoded ? encBytes : 'N/A', decBytes, consoleErrs, pageErrs, failedReqs, navCancels, httpErrs, ''])
          } catch (err) {
            fails++
            totalFailures++
            await Promise.allSettled(pendingBodies)
            raw.push([t.name, i + 1, 'FAIL', Math.round((performance.now() - t0) * 100) / 100, sampleRetries, reqs, hasEncoded ? encBytes : 'N/A', decBytes, consoleErrs, pageErrs, failedReqs, navCancels, httpErrs, err?.message ?? String(err)])
            if (fails <= 2) {
              await page.screenshot({ path: join(FAIL_DIR, `${t.name.replace(/[^a-z0-9]/gi, '_')}_s${i + 1}.png`) }).catch(() => {})
            }
          } finally {
            page.off('response', onRes)
            page.off('console', onConsole)
            page.off('pageerror', onPageErr)
            page.off('requestfailed', onReqFail)
          }
        }

        const s = [...lats].sort((a, b) => a - b)
        const p95 = pct(s, 95)
        const passThresh = fails === 0 && p95 < t.thresholdMs
        if (!passThresh) thresholdFailures++
        summary.push([
          t.name,
          SAMPLES,
          fails,
          totalRetries,
          pct(s, 50),
          p95,
          pct(s, 99),
          s.length ? Math.round(s[s.length - 1] * 100) / 100 : 0,
          t.thresholdMs,
          passThresh ? 'PASS' : 'FAIL',
          reqsArr.length ? Math.round((reqsArr.reduce((a, b) => a + b, 0) / reqsArr.length) * 10) / 10 : 0,
          encArr.length ? Math.round(encArr.reduce((a, b) => a + b, 0) / encArr.length) : 'N/A',
          decArr.length ? Math.round(decArr.reduce((a, b) => a + b, 0) / decArr.length) : 0,
        ])
      }
      await ctx.close()
    }
  } finally {
    await browser.close()
  }

  writeFileSync(join(OUT_DIR, 'Attainly-13D8E1B3B-raw.csv'), raw.map((r) => r.map(csvCell).join(',')).join('\n'))
  writeFileSync(join(OUT_DIR, 'Attainly-13D8E1B3B-summary.csv'), summary.map((r) => r.map(csvCell).join(',')).join('\n'))
  return { totalFailures, thresholdFailures, summary: summary.slice(1) }
}

async function runSmoke(browserName, launcher, targetsList) {
  const browser = await launcher.launch({ headless: true })
  const results = []
  try {
    const roles = [...new Set(targetsList.map((t) => t.role))]
    for (const role of roles) {
      const ctx = await browser.newContext({ viewport: { width: 1366, height: 820 } })
      const page = await ctx.newPage()
      await login(page, CREDS[role].email, CREDS[role].password)
      for (const t of targetsList.filter((x) => x.role === role)) {
        try {
          if (new URL(page.url()).pathname !== t.start) {
            await page.goto(`${BASE_URL}${t.start}`, { waitUntil: 'domcontentloaded' })
          }
          await waitForSourceReady(page)
          const retries = await openAndClickNav(page, t.href, t.menu)
          await page.waitForURL((u) => u.pathname === t.href, { timeout: 10000 })
          await page.locator(`main h1:has-text("${t.heading}"), main h2:has-text("${t.heading}")`).first().waitFor({ state: 'visible', timeout: 10000 })
          results.push({ browser: browserName, destination: t.name, status: 'PASS', retries })
        } catch (err) {
          results.push({ browser: browserName, destination: t.name, status: 'FAIL', error: err?.message ?? String(err) })
        }
      }
      await ctx.close()
    }
  } finally {
    await browser.close()
  }
  return results
}

async function main() {
  const chromiumRes = await runChromiumMatrix()
  const ffRes = await runSmoke('firefox', firefox, TARGETS)
  const wkRes = await runSmoke('webkit', webkit, TARGETS)

  const smokeFailures = [...ffRes, ...wkRes].filter((r) => r.status !== 'PASS').length
  const smokeReport = {
    ok: chromiumRes.totalFailures === 0 && chromiumRes.thresholdFailures === 0 && smokeFailures === 0,
    chromiumTotalFailures: chromiumRes.totalFailures,
    chromiumThresholdFailures: chromiumRes.thresholdFailures,
    smokeFailures,
    firefox: ffRes,
    webkit: wkRes,
  }
  writeFileSync(join(OUT_DIR, 'Attainly-13D8E1B3B-smoke.json'), JSON.stringify(smokeReport, null, 2))
  console.log(JSON.stringify({ ...smokeReport, chromiumSummary: chromiumRes.summary }, null, 2))
  if (!smokeReport.ok) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
