import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import * as path from 'node:path'
const require = createRequire(path.join(process.cwd(), 'package.json'))
const { chromium, firefox, webkit } = require('playwright')

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:3136'
const RICH_STU_ID = process.env.RICH_STU_ID
const RICH_FAC_ID = process.env.RICH_FAC_ID

const CREDS = {
  admin: 'Dypsem#Admin$2026!9a',
  coord: 'Dypsem#Coord$2026!4b',
  faculty: 'Dypsem#Fac$2026!7c',
  studentRich: 'Dypsem#StuRich$2026!2d',
}

async function login(page, email, password, expectedPrefix) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' })
  await page.fill('input[type="email"], input[name="email"]', email)
  await page.fill('input[type="password"], input[name="password"]', password)
  await Promise.all([
    page.waitForURL((u) => u.pathname.startsWith(expectedPrefix), { timeout: 25000 }),
    page.click('button[type="submit"]'),
  ])
  await page.waitForLoadState('networkidle')
}

async function visitRoutes(page, routes, visited) {
  for (const r of routes) {
    const res = await page.goto(`${BASE_URL}${r}`, { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(150)
    const status = res ? res.status() : 0
    const text = await page.locator('body').innerText()
    if (status >= 400 || text.includes('UNEXPECTED ERROR') || text.trim().length < 20) {
      throw new Error(`Route ${r} failed (status=${status}, len=${text.length})`)
    }
    visited.push(r)
  }
}

async function main() {
  const visited = []
  const summary = { browsers: [], visitedRoutesCount: 0, interactions: {} }

  // 1. Chromium Desktop: Public + all 18 Admin routes + all 13 Faculty routes + all 13 Student routes + interactions
  {
    const browser = await chromium.launch({ headless: true })
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true })
    const page = await context.newPage()
    const pageErrors = []
    page.on('pageerror', (e) => pageErrors.push(e.message))

    // Public routes
    await visitRoutes(page, ['/', '/login'], visited)

    // Admin 18 routes
    await login(page, 'admin@dypsem.attainly.demo', CREDS.admin, '/admin')
    const adminRoutes = [
      '/admin', '/admin/action-center', '/admin/courses', '/admin/departments',
      '/admin/documents', '/admin/events', '/admin/faculty', `/admin/faculty/${RICH_FAC_ID}`,
      '/admin/imports', '/admin/inspections', '/admin/lifecycle', '/admin/packages',
      '/admin/people', '/admin/reports', '/admin/settings', '/admin/students',
      `/admin/students/${RICH_STU_ID}`, '/admin/verifications',
    ]
    await visitRoutes(page, adminRoutes, visited)

    // Theme toggle + keyboard Tab + global search interaction
    const themeBtn = page.getByRole('button', { name: /theme|dark|light/i }).first()
    if (await themeBtn.count()) {
      await themeBtn.click()
      summary.interactions.themeToggled = true
    }
    await page.goto(`${BASE_URL}/admin/students`, { waitUntil: 'networkidle' })
    const stuSearch = page.locator('input[placeholder*="Search"], input[type="search"]').first()
    if (await stuSearch.count()) {
      await stuSearch.fill('Aarav')
      summary.interactions.studentSearchFilled = true
    }

    // /change-password (authenticated)
    await visitRoutes(page, ['/change-password'], visited)

    // Sign out -> Faculty 13 routes
    await context.clearCookies()
    await login(page, 'faculty.cse.rich@dypsem.attainly.demo', CREDS.faculty, '/faculty')
    const facultyRoutes = [
      '/faculty', '/faculty/consultancy', '/faculty/contributions', '/faculty/courses',
      '/faculty/cv', '/faculty/development', '/faculty/documents', '/faculty/events',
      '/faculty/experience', '/faculty/notifications', '/faculty/profile',
      '/faculty/qualifications', '/faculty/research',
    ]
    await visitRoutes(page, facultyRoutes, visited)

    // Sign out -> Student 13 routes + achievement filter & resume download
    await context.clearCookies()
    await login(page, 'student.cse.rich@dypsem.attainly.demo', CREDS.studentRich, '/student')
    const studentRoutes = [
      '/student', '/student/academics', '/student/achievements', '/student/career',
      '/student/certifications', '/student/courses', '/student/documents', '/student/events',
      '/student/notifications', '/student/profile', '/student/projects',
      '/student/research', '/student/resume',
    ]
    await visitRoutes(page, studentRoutes, visited)

    // Interactive resume template switch + Download A4 PDF
    await page.goto(`${BASE_URL}/student/resume`, { waitUntil: 'networkidle' })
    const modernBtn = page.getByRole('button', { name: /Modern Professional/i }).first()
    if (await modernBtn.count()) {
      await modernBtn.click()
      summary.interactions.resumeTemplateSwitched = true
    }
    const dlBtn = page.getByRole('button', { name: /Download A4 PDF/i }).first()
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), dlBtn.click()])
    const dlPath = await dl.path()
    summary.interactions.desktopResumePdfBytes = dlPath ? fs.statSync(dlPath).size : 0

    summary.browsers.push({ name: 'chromium-desktop', pageErrors })
    await context.close()
    await browser.close()
  }

  // 2. Chromium Android Mobile: drawer toggle + Escape + Android beforeinstallprompt + standalone hiding
  {
    const browser = await chromium.launch({ headless: true })
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
    })
    const page = await context.newPage()
    const pageErrors = []
    page.on('pageerror', (e) => pageErrors.push(e.message))

    await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' })
    // Simulate Android Chromium beforeinstallprompt event and verify Install button invokes prompt()
    const promptResult = await page.evaluate(() => {
      let prompted = false
      const ev = new Event('beforeinstallprompt', { cancelable: true })
      Object.defineProperty(ev, 'prompt', { value: async () => { prompted = true; return { outcome: 'accepted' } } })
      Object.defineProperty(ev, 'userChoice', { value: Promise.resolve({ outcome: 'accepted' }) })
      window.dispatchEvent(ev)
      return new Promise((resolve) => {
        setTimeout(() => {
          const btn = Array.from(document.querySelectorAll('button')).find((b) => /Install App|Install Now/i.test(b.textContent || ''))
          if (btn) btn.click()
          setTimeout(() => resolve({ foundBtn: Boolean(btn), prompted }), 100)
        }, 100)
      })
    })
    summary.interactions.androidNativePrompt = promptResult

    await login(page, 'student.cse.rich@dypsem.attainly.demo', CREDS.studentRich, '/student')
    const menuBtn = page.getByRole('button', { name: /Toggle navigation/i })
    await menuBtn.click()
    await page.keyboard.press('Escape')
    summary.interactions.mobileDrawerEscaped = true

    summary.browsers.push({ name: 'chromium-android-mobile', pageErrors })
    await context.close()
    await browser.close()
  }

  // 3. Firefox Tablet: Coordinator login + /admin/verifications (verify 0 pageErrors!)
  {
    const browser = await firefox.launch({ headless: true })
    const context = await browser.newContext({ viewport: { width: 768, height: 1024 } })
    const page = await context.newPage()
    const pageErrors = []
    page.on('pageerror', (e) => pageErrors.push(e.message))
    await login(page, 'coordinator.cse@dypsem.attainly.demo', CREDS.coord, '/admin')
    await page.waitForTimeout(300)
    await page.goto(`${BASE_URL}/admin/verifications`, { waitUntil: 'networkidle' })
    summary.browsers.push({ name: 'firefox-tablet', pageErrors })
    await context.close()
    await browser.close()
  }

  // 4. WebKit iOS Mobile: Apple install guidance + Faculty CV
  {
    const browser = await webkit.launch({ headless: true })
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    })
    const page = await context.newPage()
    const pageErrors = []
    page.on('pageerror', (e) => pageErrors.push(e.message))
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' })
    const iosInstallBtn = page.getByRole('button', { name: /Install|Add to Home/i }).first()
    if (await iosInstallBtn.count()) await iosInstallBtn.click()
    await page.waitForTimeout(200)
    const iosText = await page.locator('body').innerText()
    summary.interactions.iosGuidancePresent = /Add to Home Screen/i.test(iosText)
    await login(page, 'faculty.cse.rich@dypsem.attainly.demo', CREDS.faculty, '/faculty')
    await page.goto(`${BASE_URL}/faculty/cv`, { waitUntil: 'networkidle' })
    summary.browsers.push({ name: 'webkit-ios-mobile', pageErrors })
    await context.close()
    await browser.close()
  }

  summary.visitedRoutesCount = new Set(visited).size
  console.log(JSON.stringify(summary, null, 2))
  if (summary.visitedRoutesCount !== 47) throw new Error(`Expected 47 unique routes visited, got ${summary.visitedRoutesCount}`)
  const totalPageErrors = summary.browsers.reduce((a, b) => a + b.pageErrors.length, 0)
  if (totalPageErrors > 0) process.exit(1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
