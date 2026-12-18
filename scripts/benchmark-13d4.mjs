import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require(path.resolve(process.cwd(), 'node_modules/playwright'))

const BASE_URL = process.env.ATTAINLY_TEST_URL || 'http://127.0.0.1:3140'
const OUT_CSV = path.resolve(process.cwd(), process.env.BENCH_OUT || 'docs/hardening/Attainly-13D4-perf-before.csv')
const SAMPLES = Number(process.env.BENCH_SAMPLES || 30)

const CREDS = {
  admin: { email: 'admin@dypsem.attainly.demo', password: 'Dypsem#Admin$2026!9a' },
  faculty: { email: 'faculty.cse.rich@dypsem.attainly.demo', password: 'Dypsem#Fac$2026!7c' },
  student: { email: 'student.cse.rich@dypsem.attainly.demo', password: 'Dypsem#StuRich$2026!2d' },
}

function pct(sorted, p) {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return Math.round(sorted[idx])
}

async function login(ctx, cred) {
  const page = await ctx.newPage()
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'load' })
  await page.fill('input[name="email"]', cred.email)
  await page.fill('input[name="password"]', cred.password)
  await Promise.all([
    page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 25000 }),
    page.click('button[type="submit"]'),
  ])
  await page.waitForLoadState('load')
  return page
}

async function measureNav(page, label, fn) {
  let bytes = 0
  let reqs = 0
  let failed = 0
  const onResp = async (res) => {
    if (!res.url().startsWith(BASE_URL)) return
    reqs += 1
    if (res.status() >= 400) failed += 1
    try {
      const buf = await res.body()
      bytes += buf.length
    } catch {}
  }
  page.on('response', onResp)
  const t0 = performance.now()
  await fn()
  const totalMs = Math.round(performance.now() - t0)
  page.off('response', onResp)
  const navTiming = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0]
    return nav ? { ttfbMs: Math.round(nav.responseStart - nav.requestStart) } : { ttfbMs: 0 }
  })
  return { label, totalMs, ttfbMs: navTiming.ttfbMs, reqs, bytes, failed }
}

async function main() {
  const browser = await chromium.launch({ headless: true })
  const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const facCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const stuCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })

  const rows = []
  try {
    const adminPage = await login(adminCtx, CREDS.admin)
    const facPage = await login(facCtx, CREDS.faculty)
    const stuPage = await login(stuCtx, CREDS.student)

    const targets = [
      ['admin_dashboard_warm', adminPage, '/admin', 'Admin'],
      ['admin_people_warm', adminPage, '/admin/people', 'Users & Access'],
      ['admin_events_warm', adminPage, '/admin/events', 'Events'],
      ['admin_reports_warm', adminPage, '/admin/reports', 'Reports'],
      ['admin_verifications_warm', adminPage, '/admin/verifications', 'Verification'],
      ['faculty_experience_warm', facPage, '/faculty/experience', 'Teaching Workload'],
      ['faculty_cv_warm', facPage, '/faculty/cv', 'Academic CV'],
      ['student_achievements_warm', stuPage, '/student/achievements', 'Achievements'],
    ]

    for (const [label, page, route, expectedText] of targets) {
      // Warm-up
      await page.goto(`${BASE_URL}${route}`, { waitUntil: 'load' })
      await page.waitForFunction(() => Boolean(document.querySelector('h1')?.textContent?.trim()) && document.querySelectorAll('.animate-pulse').length === 0, { timeout: 15000 }).catch(() => {})

      const samples = []
      for (let i = 0; i < SAMPLES; i++) {
        const m = await measureNav(page, label, async () => {
          await page.goto(`${BASE_URL}${route}`, { waitUntil: 'load' })
          await page.waitForFunction(() => Boolean(document.querySelector('h1')?.textContent?.trim()) && document.querySelectorAll('.animate-pulse').length === 0, { timeout: 15000 })
        })
        samples.push(m)
      }
      const durs = samples.map((s) => s.totalMs).sort((a, b) => a - b)
      const ttfbs = samples.map((s) => s.ttfbMs).sort((a, b) => a - b)
      const avgBytes = Math.round(samples.reduce((a, s) => a + s.bytes, 0) / samples.length)
      const avgReqs = Math.round(samples.reduce((a, s) => a + s.reqs, 0) / samples.length)
      const errRate = Number((samples.filter((s) => s.failed > 0).length / samples.length).toFixed(4))
      rows.push({
        label,
        samples: SAMPLES,
        p50Ms: pct(durs, 50),
        p95Ms: pct(durs, 95),
        p99Ms: pct(durs, 99),
        ttfbP50Ms: pct(ttfbs, 50),
        avgReqs,
        avgBytes,
        errRate,
      })
    }

    // Client-side navigation benchmark (Admin -> Verifications via Link click)
    await adminPage.goto(`${BASE_URL}/admin`, { waitUntil: 'load' })
    const clientSamples = []
    for (let i = 0; i < SAMPLES; i++) {
      const targetHref = i % 2 === 0 ? '/admin/verifications' : '/admin'
      const expectedText = i % 2 === 0 ? 'Centralized Verification Center' : 'Institutional'
      const m = await measureNav(adminPage, 'client_nav_click', async () => {
        await adminPage.locator(`header a[href="${targetHref}"]`).first().click()
        await adminPage.waitForURL((u) => u.pathname === targetHref, { timeout: 15000 })
        await adminPage.waitForFunction(() => Boolean(document.querySelector('h1')?.textContent?.trim()) && document.querySelectorAll('.animate-pulse').length === 0, { timeout: 15000 })
      })
      clientSamples.push(m)
    }
    const cdurs = clientSamples.map((s) => s.totalMs).sort((a, b) => a - b)
    rows.push({
      label: 'client_nav_click',
      samples: SAMPLES,
      p50Ms: pct(cdurs, 50),
      p95Ms: pct(cdurs, 95),
      p99Ms: pct(cdurs, 99),
      ttfbP50Ms: 0,
      avgReqs: Math.round(clientSamples.reduce((a, s) => a + s.reqs, 0) / clientSamples.length),
      avgBytes: Math.round(clientSamples.reduce((a, s) => a + s.bytes, 0) / clientSamples.length),
      errRate: 0,
    })

    const headers = ['label', 'samples', 'p50Ms', 'p95Ms', 'p99Ms', 'ttfbP50Ms', 'avgReqs', 'avgBytes', 'errRate']
    const csv = [headers.join(','), ...rows.map((r) => headers.map((h) => r[h]).join(','))].join('\n')
    fs.writeFileSync(OUT_CSV, csv, 'utf8')
    console.log(JSON.stringify(rows, null, 2))
  } finally {
    await browser.close()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
