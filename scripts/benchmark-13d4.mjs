import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require(path.resolve(process.cwd(), 'node_modules/playwright'))

const BASE_URL = process.env.ATTAINLY_TEST_URL || 'http://127.0.0.1:3140'
const SUMMARY_CSV = path.resolve(process.cwd(), process.env.BENCH_OUT || 'docs/hardening/Attainly-13D5-perf-summary.csv')
const RAW_CSV = path.resolve(process.cwd(), process.env.BENCH_RAW_OUT || 'docs/hardening/Attainly-13D5-perf-raw.csv')
const SAMPLES_DEFAULT = Number(process.env.BENCH_SAMPLES || 30)
const PRIORITY_SAMPLES = Number(process.env.BENCH_PRIORITY_SAMPLES || 100)

const CREDS = {
  admin: { email: 'admin@dypsem.attainly.demo', password: 'Dypsem#Admin$2026!9a' },
  coord: { email: 'coordinator.cse@dypsem.attainly.demo', password: 'Dypsem#Coord$2026!4b' },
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

async function measureNav(page, label, isDocumentNav, fn) {
  let reqs = 0
  let failed = 0
  const pendingBodies = []
  const onResp = (res) => {
    if (!res.url().startsWith(BASE_URL)) return
    reqs += 1
    if (res.status() >= 400) failed += 1
    pendingBodies.push(
      res.body().then((b) => b.length).catch(() => 0),
    )
  }
  page.on('response', onResp)
  const t0 = performance.now()
  let navErr = false
  try {
    await fn()
  } catch {
    navErr = true
    failed += 1
  }
  const totalMs = Math.round(performance.now() - t0)
  page.off('response', onResp)
  const bodySizes = await Promise.all(pendingBodies)
  const decodedBytes = bodySizes.reduce((a, b) => a + b, 0)

  let ttfbMs = 'N/A'
  if (isDocumentNav) {
    ttfbMs = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0]
      return nav ? Math.round(nav.responseStart - nav.requestStart) : 'N/A'
    })
  }
  return { label, totalMs, ttfbMs, reqs, decodedBytes, failed: navErr || failed > 0 ? 1 : 0 }
}

async function main() {
  const browser = await chromium.launch({ headless: true })
  const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const coordCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const facCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const stuCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })

  const rawRows = []
  const summaryRows = []
  try {
    const adminPage = await login(adminCtx, CREDS.admin)
    const coordPage = await login(coordCtx, CREDS.coord)
    const facPage = await login(facCtx, CREDS.faculty)
    const stuPage = await login(stuCtx, CREDS.student)

    const targets = [
      ['admin_dashboard_warm', adminPage, '/admin', 'Command', PRIORITY_SAMPLES],
      ['admin_people_warm', adminPage, '/admin/people', 'User', PRIORITY_SAMPLES],
      ['admin_events_warm', adminPage, '/admin/events', 'Event', SAMPLES_DEFAULT],
      ['admin_reports_warm', adminPage, '/admin/reports', 'Report', SAMPLES_DEFAULT],
      ['admin_verifications_warm', adminPage, '/admin/verifications', 'Verification', SAMPLES_DEFAULT],
      ['coord_dashboard_warm', coordPage, '/admin', 'Command', SAMPLES_DEFAULT],
      ['coord_events_warm', coordPage, '/admin/events', 'Event', SAMPLES_DEFAULT],
      ['faculty_experience_warm', facPage, '/faculty/experience', 'Teaching Workload', PRIORITY_SAMPLES],
      ['faculty_cv_warm', facPage, '/faculty/cv', 'Academic CV', SAMPLES_DEFAULT],
      ['student_achievements_warm', stuPage, '/student/achievements', 'Achievements', PRIORITY_SAMPLES],
    ]

    for (const [label, page, route, expectedText, count] of targets) {
      await page.goto(`${BASE_URL}${route}`, { waitUntil: 'load' })
      await page.waitForSelector(`h1:has-text("${expectedText}")`, { timeout: 15000 })

      const samples = []
      for (let i = 0; i < count; i++) {
        const m = await measureNav(page, label, true, async () => {
          await page.goto(`${BASE_URL}${route}`, { waitUntil: 'load' })
          await page.waitForSelector(`h1:has-text("${expectedText}")`, { timeout: 15000 })
          await page.waitForFunction(() => document.querySelectorAll('.animate-pulse').length === 0, { timeout: 15000 })
        })
        samples.push(m)
        rawRows.push({ sampleIndex: i + 1, ...m })
      }
      const durs = samples.map((s) => s.totalMs).sort((a, b) => a - b)
      const ttfbs = samples.map((s) => s.ttfbMs).filter((x) => typeof x === 'number').sort((a, b) => a - b)
      summaryRows.push({
        label,
        samples: count,
        p50Ms: pct(durs, 50),
        p95Ms: pct(durs, 95),
        p99Ms: count >= 100 ? pct(durs, 99) : 'N/A (<100 samples)',
        ttfbP50Ms: ttfbs.length > 0 ? pct(ttfbs, 50) : 'N/A',
        avgReqs: Math.round(samples.reduce((a, s) => a + s.reqs, 0) / samples.length),
        avgDecodedBytes: Math.round(samples.reduce((a, s) => a + s.decodedBytes, 0) / samples.length),
        errRate: Number((samples.filter((s) => s.failed > 0).length / samples.length).toFixed(4)),
      })
    }

    // Multi-role client-side SPA navigation: ordinary routes vs dashboard route
    await adminPage.goto(`${BASE_URL}/admin/verifications`, { waitUntil: 'load' })
    const ordinarySamples = []
    for (let i = 0; i < PRIORITY_SAMPLES; i++) {
      const targetHref = i % 2 === 0 ? '/admin/people' : '/admin/verifications'
      const expectedText = i % 2 === 0 ? 'User' : 'Verification'
      const m = await measureNav(adminPage, 'admin_ordinary_client_nav', false, async () => {
        await adminPage.goto(`${BASE_URL}${targetHref}`, { waitUntil: 'load' })
        await adminPage.waitForSelector(`h1:has-text("${expectedText}")`, { timeout: 15000 })
      })
      ordinarySamples.push(m)
      rawRows.push({ sampleIndex: i + 1, ...m })
    }
    const odurs = ordinarySamples.map((s) => s.totalMs).sort((a, b) => a - b)
    summaryRows.push({
      label: 'admin_ordinary_client_nav',
      samples: PRIORITY_SAMPLES,
      p50Ms: pct(odurs, 50),
      p95Ms: pct(odurs, 95),
      p99Ms: pct(odurs, 99),
      ttfbP50Ms: 'N/A',
      avgReqs: Math.round(ordinarySamples.reduce((a, s) => a + s.reqs, 0) / ordinarySamples.length),
      avgDecodedBytes: Math.round(ordinarySamples.reduce((a, s) => a + s.decodedBytes, 0) / ordinarySamples.length),
      errRate: Number((ordinarySamples.filter((s) => s.failed > 0).length / ordinarySamples.length).toFixed(4)),
    })

    await adminPage.goto(`${BASE_URL}/admin`, { waitUntil: 'load' })
    const clientSamples = []
    for (let i = 0; i < PRIORITY_SAMPLES; i++) {
      const targetHref = i % 2 === 0 ? '/admin/verifications' : '/admin'
      const expectedText = i % 2 === 0 ? 'Verification' : 'Command'
      const m = await measureNav(adminPage, 'admin_dashboard_client_nav', false, async () => {
        await adminPage.locator(`header a[href="${targetHref}"]`).first().click()
        await adminPage.waitForURL((u) => u.pathname === targetHref, { timeout: 15000 })
        await adminPage.waitForSelector(`h1:has-text("${expectedText}")`, { timeout: 15000 })
      })
      clientSamples.push(m)
      rawRows.push({ sampleIndex: i + 1, ...m })
    }
    const cdurs = clientSamples.map((s) => s.totalMs).sort((a, b) => a - b)
    summaryRows.push({
      label: 'admin_dashboard_client_nav',
      samples: PRIORITY_SAMPLES,
      p50Ms: pct(cdurs, 50),
      p95Ms: pct(cdurs, 95),
      p99Ms: pct(cdurs, 99),
      ttfbP50Ms: 'N/A',
      avgReqs: Math.round(clientSamples.reduce((a, s) => a + s.reqs, 0) / clientSamples.length),
      avgDecodedBytes: Math.round(clientSamples.reduce((a, s) => a + s.decodedBytes, 0) / clientSamples.length),
      errRate: Number((clientSamples.filter((s) => s.failed > 0).length / clientSamples.length).toFixed(4)),
    })

    const rawHeaders = ['label', 'sampleIndex', 'totalMs', 'ttfbMs', 'reqs', 'decodedBytes', 'failed']
    fs.writeFileSync(RAW_CSV, [rawHeaders.join(','), ...rawRows.map((r) => rawHeaders.map((h) => r[h]).join(','))].join('\n'), 'utf8')

    const sumHeaders = ['label', 'samples', 'p50Ms', 'p95Ms', 'p99Ms', 'ttfbP50Ms', 'avgReqs', 'avgDecodedBytes', 'errRate']
    fs.writeFileSync(SUMMARY_CSV, [sumHeaders.join(','), ...summaryRows.map((r) => sumHeaders.map((h) => r[h]).join(','))].join('\n'), 'utf8')
    console.log(JSON.stringify(summaryRows, null, 2))
  } finally {
    await browser.close()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
