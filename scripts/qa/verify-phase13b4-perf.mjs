import { createRequire } from 'node:module'
import * as path from 'node:path'
const require = createRequire(path.join(process.cwd(), 'package.json'))
const { chromium } = require('playwright')

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:3137'

async function measureVitals(page) {
  return page.evaluate(() => new Promise((resolve) => {
    let lcp = 0
    let cls = 0
    try {
      const lcpObs = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) lcp = Math.max(lcp, e.startTime)
      })
      lcpObs.observe({ type: 'largest-contentful-paint', buffered: true })
      const clsObs = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) if (!e.hadRecentInput) cls += e.value
      })
      clsObs.observe({ type: 'layout-shift', buffered: true })
    } catch {}
    setTimeout(() => resolve({ lcpMs: Math.round(lcp), cls: Number(cls.toFixed(4)) }), 350)
  }))
}

async function main() {
  const browser = await chromium.launch({ headless: true })
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const page = await context.newPage()

  const tLogin0 = performance.now()
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' })
  const loginLoadMs = Math.round(performance.now() - tLogin0)
  const loginVitals = await measureVitals(page)

  const tAuth0 = performance.now()
  await page.fill('input[type="email"], input[name="email"]', 'admin@dypsem.attainly.demo')
  await page.fill('input[type="password"], input[name="password"]', 'Dypsem#Admin$2026!9a')
  await Promise.all([
    page.waitForURL((u) => u.pathname.startsWith('/admin'), { timeout: 25000 }),
    page.click('button[type="submit"]'),
  ])
  await page.waitForLoadState('networkidle')
  const coldLoginMs = Math.round(performance.now() - tAuth0)
  const adminVitals = await measureVitals(page)

  const tNav0 = performance.now()
  await page.goto(`${BASE_URL}/admin/students`, { waitUntil: 'networkidle' })
  const studentsNavMs = Math.round(performance.now() - tNav0)
  const studentsVitals = await measureVitals(page)

  const tWarm0 = performance.now()
  await page.goto(`${BASE_URL}/admin/students?page=2`, { waitUntil: 'networkidle' })
  const studentsWarmPage2Ms = Math.round(performance.now() - tWarm0)

  const tRep0 = performance.now()
  await page.goto(`${BASE_URL}/admin/reports`, { waitUntil: 'networkidle' })
  const reportsNavMs = Math.round(performance.now() - tRep0)

  console.log('PLAYWRIGHT_PERF:', JSON.stringify({
    loginLoadMs,
    loginVitals,
    coldLoginMs,
    adminVitals,
    studentsNavMs,
    studentsVitals,
    studentsWarmPage2Ms,
    reportsNavMs,
  }, null, 2))

  await context.close()
  await browser.close()
}

main().catch((e) => { console.error(e); process.exit(1) })
