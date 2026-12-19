import { resolve, join } from 'node:path'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'

const require = createRequire(resolve(process.cwd(), 'package.json'))
const { chromium, firefox, webkit } = require('playwright')

const BASE_URL = process.env.VERIFY_BASE_URL ?? 'http://127.0.0.1:3099'
const SAMPLES = Number(process.env.BENCH_SAMPLES || 100)
const OUT_DIR = join(process.cwd(), 'docs', 'hardening')
mkdirSync(OUT_DIR, { recursive: true })

const CREDS = {
  admin: { email: 'admin@dypsem.attainly.demo', password: 'Dypsem#Admin$2026!9a' },
  faculty: { email: 'faculty.cse.rich@dypsem.attainly.demo', password: 'Dypsem#Fac$2026!7c' },
  student: { email: 'student.cse.rich@dypsem.attainly.demo', password: 'Dypsem#StuRich$2026!2d' },
}

const TARGETS = [
  { role: 'admin', name: 'Admin Events', start: '/admin', href: '/admin/events', menu: null, heading: 'Institutional Event Management' },
  { role: 'admin', name: 'Admin Verifications', start: '/admin', href: '/admin/verifications', menu: null, heading: 'Centralized Verification Center' },
  { role: 'admin', name: 'Admin Documents', start: '/admin', href: '/admin/documents', menu: 'Reports', heading: 'Institutional Document Vault' },
  { role: 'student', name: 'Student Academics', start: '/student', href: '/student/academics', menu: null, heading: 'Academic Performance' },
  { role: 'student', name: 'Student Career', start: '/student', href: '/student/career', menu: 'Portfolio', heading: 'Placement Offers' },
  { role: 'student', name: 'Student Resume', start: '/student', href: '/student/resume', menu: 'Portfolio', heading: 'Resume Builder' },
  { role: 'faculty', name: 'Faculty Teaching', start: '/faculty', href: '/faculty/experience', menu: null, heading: 'Teaching Workload' },
  { role: 'faculty', name: 'Faculty Academic CV', start: '/faculty', href: '/faculty/cv', menu: 'Portfolio', heading: 'Academic CV' },
  { role: 'faculty', name: 'Faculty Research', start: '/faculty', href: '/faculty/research', menu: null, heading: 'Research Publications' },
]

function pct(sorted, p) {
  if (!sorted.length) return 0
  return Math.round(sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))] * 100) / 100
}

function csvCell(v) {
  const s = String(v ?? '')
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

async function login(page, email, pw) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' })
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(pw)
  await page.locator('button[type="submit"]').click()
  await page.waitForFunction(() => !window.location.pathname.startsWith('/login'), { timeout: 25000 })
  await page.waitForLoadState('networkidle')
}

async function clickActualNav(page, href, menu) {
  const direct = page.locator(`a[href="${href}"]`).first()
  if (await direct.isVisible().catch(() => false)) {
    await direct.click()
    return
  }
  if (menu) {
    const trig = page.locator(`button:has-text("${menu}")`).first()
    if (await trig.isVisible().catch(() => false)) {
      await trig.click()
      const item = page.locator(`a[href="${href}"]`).first()
      await item.waitFor({ state: 'visible', timeout: 5000 })
      await item.click()
      return
    }
  }
  throw new Error(`No visible nav link or menu "${menu ?? 'none'}" -> "${href}"`)
}

async function runChromiumMatrix() {
  const raw = [['destination', 'sample', 'status', 'duration_ms', 'requests', 'decoded_bytes', 'console_errors', 'error']]
  const summary = [['destination', 'samples', 'failures', 'p50_ms', 'p95_ms', 'p99_ms', 'avg_requests', 'avg_decoded_bytes']]
  let totalFailures = 0

  const browser = await chromium.launch({ headless: true })
  try {
    for (const role of ['admin', 'student', 'faculty']) {
      const ctx = await browser.newContext({ viewport: { width: 1366, height: 820 } })
      const page = await ctx.newPage()
      await login(page, CREDS[role].email, CREDS[role].password)

      for (const t of TARGETS.filter((x) => x.role === role)) {
        const lats = []
        const reqsArr = []
        const bytesArr = []
        let fails = 0

        for (let i = 0; i < SAMPLES; i++) {
          if (new URL(page.url()).pathname !== t.start) {
            await page.goto(`${BASE_URL}${t.start}`, { waitUntil: 'domcontentloaded' })
          }
          let reqs = 0
          let bytes = 0
          let cerrs = 0
          const onRes = async (res) => {
            reqs++
            try {
              const b = await res.body().catch(() => null)
              if (b) bytes += b.length
            } catch {}
          }
          const onErr = () => {
            cerrs++
          }
          page.on('response', onRes)
          page.on('pageerror', onErr)
          const t0 = performance.now()
          try {
            await clickActualNav(page, t.href, t.menu)
            await page.waitForURL((u) => u.pathname === t.href, { timeout: 10000 })
            await page.locator(`main h1:has-text("${t.heading}"), main h2:has-text("${t.heading}")`).first().waitFor({ state: 'visible', timeout: 10000 })
            const dur = Math.round((performance.now() - t0) * 100) / 100
            lats.push(dur)
            reqsArr.push(reqs)
            bytesArr.push(bytes)
            raw.push([t.name, i + 1, 'PASS', dur, reqs, bytes, cerrs, ''])
          } catch (err) {
            fails++
            totalFailures++
            raw.push([t.name, i + 1, 'FAIL', Math.round((performance.now() - t0) * 100) / 100, reqs, bytes, cerrs, err?.message ?? String(err)])
          } finally {
            page.off('response', onRes)
            page.off('pageerror', onErr)
          }
        }

        const s = [...lats].sort((a, b) => a - b)
        summary.push([
          t.name,
          SAMPLES,
          fails,
          pct(s, 50),
          pct(s, 95),
          pct(s, 99),
          reqsArr.length ? Math.round((reqsArr.reduce((a, b) => a + b, 0) / reqsArr.length) * 10) / 10 : 0,
          bytesArr.length ? Math.round(bytesArr.reduce((a, b) => a + b, 0) / bytesArr.length) : 0,
        ])
      }
      await ctx.close()
    }
  } finally {
    await browser.close()
  }

  writeFileSync(join(OUT_DIR, 'Attainly-13D8E1B3-raw-900.csv'), raw.map((r) => r.map(csvCell).join(',')).join('\n'))
  writeFileSync(join(OUT_DIR, 'Attainly-13D8E1B3-summary.csv'), summary.map((r) => r.map(csvCell).join(',')).join('\n'))
  return { totalFailures, summary: summary.slice(1) }
}

async function runBrowserSmoke(name, launcher) {
  const browser = await launcher.launch({ headless: true })
  const results = []
  try {
    for (const role of ['admin', 'student', 'faculty']) {
      const ctx = await browser.newContext({ viewport: { width: 1366, height: 820 } })
      const page = await ctx.newPage()
      await login(page, CREDS[role].email, CREDS[role].password)
      for (const t of TARGETS.filter((x) => x.role === role)) {
        try {
          if (new URL(page.url()).pathname !== t.start) {
            await page.goto(`${BASE_URL}${t.start}`, { waitUntil: 'domcontentloaded' })
          }
          await clickActualNav(page, t.href, t.menu)
          await page.waitForURL((u) => u.pathname === t.href, { timeout: 10000 })
          await page.locator(`main h1:has-text("${t.heading}"), main h2:has-text("${t.heading}")`).first().waitFor({ state: 'visible', timeout: 10000 })
          results.push({ browser: name, destination: t.name, status: 'PASS' })
        } catch (err) {
          results.push({ browser: name, destination: t.name, status: 'FAIL', error: err?.message ?? String(err) })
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
  const skipCross = process.env.SKIP_CROSS_BROWSER === 'true'
  const ffRes = skipCross ? [] : await runBrowserSmoke('firefox', firefox).catch((e) => [{ browser: 'firefox', status: 'BLOCKED', error: e.message }])
  const wkRes = skipCross ? [] : await runBrowserSmoke('webkit', webkit).catch((e) => [{ browser: 'webkit', status: 'BLOCKED', error: e.message }])
  const crossFailures = [...ffRes, ...wkRes].filter((r) => r.status === 'FAIL').length

  console.log(JSON.stringify({ ok: chromiumRes.totalFailures === 0 && crossFailures === 0, chromium: chromiumRes, firefox: ffRes, webkit: wkRes }, null, 2))
  if (chromiumRes.totalFailures > 0 || crossFailures > 0) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
