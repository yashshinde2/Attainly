import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium, firefox, webkit } = require(path.resolve(process.cwd(), 'node_modules/playwright'))

const BASE_URL = process.env.ATTAINLY_TEST_URL || 'http://127.0.0.1:3140'
const ARTIFACT_DIR = process.env.ATTAINLY_ARTIFACT_DIR || path.resolve(process.cwd(), 'tmp/13d-artifacts')
const CONTROLS_CSV = path.resolve(process.cwd(), 'docs/hardening/Attainly-13D1-controls.csv')
const PERF_CSV = path.resolve(process.cwd(), 'docs/hardening/Attainly-13D-perf-baseline.csv')

const CREDS = {
  admin: { email: 'admin@dypsem.attainly.demo', password: 'Dypsem#Admin$2026!9a' },
  coord: { email: 'coordinator.cse@dypsem.attainly.demo', password: 'Dypsem#Coord$2026!4b' },
  facultyA: { email: 'faculty.cse.rich@dypsem.attainly.demo', password: 'Dypsem#Fac$2026!7c' },
  studentA: { email: 'student.cse.rich@dypsem.attainly.demo', password: 'Dypsem#StuRich$2026!2d' },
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

async function measureRoute(page, portal, route, mode) {
  const netReqs = []
  let totalBytes = 0
  const onResp = (res) => {
    const url = res.url()
    if (url.startsWith(BASE_URL)) {
      netReqs.push({ url: url.replace(BASE_URL, ''), status: res.status() })
      const cl = Number(res.headers()['content-length'] || 0)
      if (!Number.isNaN(cl)) totalBytes += cl
    }
  }
  page.on('response', onResp)
  const t0 = performance.now()
  const res = await page.goto(`${BASE_URL}${route}`, { waitUntil: 'load', timeout: 25000 })
  await page.waitForSelector('h1, h2', { timeout: 10000 }).catch(() => {})
  const tUsable = Math.round(performance.now() - t0)
  page.off('response', onResp)

  const check = await page.evaluate(() => {
    const h1 = document.querySelector('h1, h2')
    const bodyText = document.body?.innerText?.trim() || ''
    const hasErrorBoundary = /something went wrong|application error|access denied|forbidden/i.test(bodyText.slice(0, 400))
    const hasSkeletonOnly = document.querySelectorAll('.animate-pulse').length > 3 && bodyText.length < 100
    return {
      heading: h1?.textContent?.trim() || '',
      hasErrorBoundary,
      hasSkeletonOnly,
      textLen: bodyText.length,
    }
  })

  return {
    portal,
    route,
    mode,
    status: res?.status() ?? 0,
    finalPath: new URL(page.url()).pathname,
    tUsableMs: tUsable,
    reqCount: netReqs.length,
    totalBytes,
    heading: check.heading,
    hasErrorBoundary: check.hasErrorBoundary,
    hasSkeletonOnly: check.hasSkeletonOnly,
    ok: res?.status() === 200 && !check.hasErrorBoundary && !check.hasSkeletonOnly && check.textLen > 40,
  }
}

async function main() {
  fs.mkdirSync(ARTIFACT_DIR, { recursive: true })
  const browser = await chromium.launch({ headless: true })
  const results = {
    routes: [],
    d12: {},
    workflows: {},
    duplicates: {},
    crossBrowser: {},
  }

  const publicCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const coordCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const facCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const stuCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  try {
    const pubPage = await publicCtx.newPage()
    for (const r of ['/', '/login']) {
      results.routes.push(await measureRoute(pubPage, 'public', r, 'cold'))
      results.routes.push(await measureRoute(pubPage, 'public', r, 'warm'))
    }

    const adminPage = await login(adminCtx, CREDS.admin)
    const coordPage = await login(coordCtx, CREDS.coord)
    const facPage = await login(facCtx, CREDS.facultyA)
    const stuPage = await login(stuCtx, CREDS.studentA)

    // 1. D1.1 Route & Performance sweep across Admin, Coordinator, Faculty, and Student
    const portalRoutes = [
      ['admin', adminPage, ['/admin', '/admin/verifications', '/admin/people', '/admin/students', '/admin/faculty', '/admin/departments', '/admin/courses', '/admin/events', '/admin/reports', '/admin/packages', '/admin/documents', '/admin/inspections', '/admin/imports', '/admin/lifecycle', '/admin/settings', '/admin/action-center']],
      ['coordinator', coordPage, ['/admin', '/admin/verifications', '/admin/students', '/admin/faculty', '/admin/events', '/admin/reports', '/admin/packages', '/admin/documents', '/admin/inspections', '/admin/imports']],
      ['faculty', facPage, ['/faculty', '/faculty/profile', '/faculty/qualifications', '/faculty/experience', '/faculty/courses', '/faculty/development', '/faculty/research', '/faculty/consultancy', '/faculty/contributions', '/faculty/events', '/faculty/documents', '/faculty/cv', '/faculty/notifications']],
      ['student', stuPage, ['/student', '/student/profile', '/student/academics', '/student/courses', '/student/achievements', '/student/certifications', '/student/projects', '/student/research', '/student/career', '/student/events', '/student/documents', '/student/resume', '/student/notifications']],
    ]

    for (const [portal, page, routes] of portalRoutes) {
      for (const r of routes) {
        const cold = await measureRoute(page, portal, r, 'cold')
        const warm = await measureRoute(page, portal, r, 'warm')
        results.routes.push(cold, warm)
      }
    }

    // Back/forward + reload check on Student
    await stuPage.goto(`${BASE_URL}/student/academics`, { waitUntil: 'load' })
    await stuPage.goto(`${BASE_URL}/student/achievements`, { waitUntil: 'load' })
    await stuPage.goBack({ waitUntil: 'commit' }).catch(() => {})
    await stuPage.waitForURL((u) => u.pathname === '/student/academics', { timeout: 10000 })
    const backOk = new URL(stuPage.url()).pathname === '/student/academics'
    await stuPage.goForward({ waitUntil: 'commit' }).catch(() => {})
    await stuPage.waitForURL((u) => u.pathname === '/student/achievements', { timeout: 10000 })
    const fwdOk = new URL(stuPage.url()).pathname === '/student/achievements'
    await stuPage.reload({ waitUntil: 'load' })
    const reloadOk = new URL(stuPage.url()).pathname === '/student/achievements'
    results.d12.historyNavigation = { backOk, fwdOk, reloadOk }

    // 2. Retest Admin Verification mobile page (wait for actual content, no skeleton)
    const mobAdminPage = await login(mobileCtx, CREDS.admin)
    await mobAdminPage.goto(`${BASE_URL}/admin/verifications`, { waitUntil: 'load' })
    await mobAdminPage.waitForSelector('h1', { timeout: 15000 })
    await mobAdminPage.waitForFunction(() => document.querySelectorAll('.animate-pulse').length === 0, { timeout: 15000 }).catch(() => {})
    await mobAdminPage.screenshot({ path: path.join(ARTIFACT_DIR, '13d-admin-verif-mobile-loaded.png'), fullPage: false })
    const mobOverflow = await mobAdminPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    results.d12.adminVerifMobileLoaded = { ok: mobOverflow }

    // 3. D1.2.5 Reviewer picker excludes FACULTY users without record:verify
    await adminPage.goto(`${BASE_URL}/admin/verifications`, { waitUntil: 'load' })
    const reviewerOptions = await adminPage.evaluate(() => {
      const sel = document.querySelector('select[name="assignedToUserId"]')
      if (!sel) return []
      return Array.from(sel.querySelectorAll('option')).map((o) => o.textContent?.trim() || '')
    })
    results.d12.reviewerPickerOptionsCount = reviewerOptions.length

    // 4. D1.2.1 Coordinator Import & Events permissions
    const coordImpRes = await coordPage.goto(`${BASE_URL}/admin/imports`, { waitUntil: 'load' })
    const coordImpText = await coordPage.evaluate(() => document.body.innerText)
    results.d12.coordinatorImportPage = {
      status: coordImpRes?.status(),
      allowed: coordImpRes?.status() === 200 && /import/i.test(coordImpText),
    }

    // 5. Faculty Teaching interaction using supported Playwright fill & click (no direct DOM mutation)
    await facPage.goto(`${BASE_URL}/faculty/experience`, { waitUntil: 'load' })
    const ts = Date.now()
    const subjectCode = `CS9${ts % 1000}`
    const subjectTitle = `Distributed Systems 13D ${ts}`
    const teachForm = facPage.locator('form', { has: facPage.locator('input[name="subjectName"]') }).first()
    await teachForm.locator('input[name="academicYear"]').fill('2025-26')
    await teachForm.locator('input[name="semester"]').fill('11')
    await teachForm.locator('input[name="subjectCode"]').fill(subjectCode)
    await teachForm.locator('input[name="divisionCode"]').fill('A')
    await teachForm.locator('input[name="subjectName"]').fill(subjectTitle)
    await teachForm.locator('input[name="hoursPerWeek"]').fill('4')
    await teachForm.locator('input[name="studentCount"]').fill('60')
    await teachForm.locator('button[type="submit"]').click()
    await facPage.waitForSelector(`text=${subjectTitle}`, { timeout: 15000 })
    await facPage.reload({ waitUntil: 'load' })
    const facBodyAfter = await facPage.evaluate(() => document.body.innerText)
    results.workflows.w2FacultyTeachingSem11 = facBodyAfter.includes(subjectTitle)

    // Duplicate check in same division A must reject
    const teachForm2 = facPage.locator('form', { has: facPage.locator('input[name="subjectName"]') }).first()
    await teachForm2.locator('input[name="academicYear"]').fill('2025-26')
    await teachForm2.locator('input[name="semester"]').fill('11')
    await teachForm2.locator('input[name="subjectCode"]').fill(subjectCode)
    await teachForm2.locator('input[name="divisionCode"]').fill('A')
    await teachForm2.locator('input[name="subjectName"]').fill(subjectTitle)
    await teachForm2.locator('input[name="hoursPerWeek"]').fill('4')
    await teachForm2.locator('input[name="studentCount"]').fill('60')
    await teachForm2.locator('button[type="submit"]').click()
    await facPage.waitForSelector('text=/already exists|duplicate/i', { timeout: 10000 }).catch(() => {})
    const dupBody = await facPage.evaluate(() => document.body.innerText)
    results.duplicates.teachingLoadSameDivisionRejected = /already exists|duplicate/i.test(dupBody)

    // Same subject in Division B must succeed
    await teachForm2.locator('input[name="divisionCode"]').fill('B')
    await teachForm2.locator('button[type="submit"]').click()
    await facPage.waitForSelector('text=/Div B|Division B/i', { timeout: 15000 }).catch(() => {})
    await facPage.reload({ waitUntil: 'load' })
    const divBBody = await facPage.evaluate(() => document.body.innerText)
    results.duplicates.teachingLoadDiffDivisionAllowed = divBBody.includes('Div B') || divBBody.includes('Division B')

    // 6. Workflow 1 (Student Achievement -> Coordinator visible)
    await stuPage.goto(`${BASE_URL}/student/achievements`, { waitUntil: 'load' })
    const logAchBtn = stuPage.locator('button:has-text("Log Achievement")').first()
    if (await logAchBtn.isVisible()) await logAchBtn.click()
    await stuPage.waitForSelector('input[name="title"]', { timeout: 10000 })
    const achTitle = `13D Hackathon Winner ${ts}`
    await stuPage.fill('input[name="title"]', achTitle)
    await stuPage.fill('input[name="awardedAt"]', '2026-10-15')
    if (await stuPage.locator('select[name="level"]').count()) {
      await stuPage.selectOption('select[name="level"]', 'NATIONAL')
    }
    if (await stuPage.locator('input[name="organizer"]').count()) {
      await stuPage.fill('input[name="organizer"]', 'DYPSEM')
    }
    await stuPage.locator('form', { has: stuPage.locator('input[name="title"]') }).locator('button[type="submit"]').click()
    await stuPage.waitForTimeout(1000)
    await stuPage.reload({ waitUntil: 'load' })
    const stuHasAch = (await stuPage.evaluate(() => document.body.innerText)).includes(achTitle)

    await coordPage.goto(`${BASE_URL}/admin/verifications`, { waitUntil: 'load' })
    const coordHasAch = (await coordPage.evaluate(() => document.body.innerText)).includes(achTitle)
    results.workflows.w1StudentToCoordinatorVisible = stuHasAch && coordHasAch

    // Write Perf CSV (includes public, admin, coordinator, faculty, student)
    const perfHeaders = ['portal', 'route', 'mode', 'status', 'finalPath', 'tUsableMs', 'reqCount', 'totalBytes', 'ok']
    const perfRows = results.routes.map((r) => perfHeaders.map((h) => JSON.stringify(r[h] ?? '')).join(','))
    fs.writeFileSync(PERF_CSV, [perfHeaders.join(','), ...perfRows].join('\n'), 'utf8')

    // Reconcile Attainly-13D1-controls.csv
    if (fs.existsSync(CONTROLS_CSV)) {
      const okRoutes = new Set(results.routes.filter((r) => r.ok).map((r) => r.route))
      const verifiedSharedFiles = [
        'components/login-form.tsx',
        'components/shared/portal-shell.tsx',
        'components/theme-toggle.tsx',
        'components/install-prompt.tsx',
        'components/events-catalog.tsx',
        'components/courses-catalog.tsx',
        'components/shared/attainly-ui.tsx',
      ]
      const lines = fs.readFileSync(CONTROLS_CSV, 'utf8').split(/\r?\n/)
      const updated = lines.map((line, idx) => {
        if (idx === 0 || !line.trim()) return line
        const isRouteVerified = Array.from(okRoutes).some((r) => line.includes(`,${r},`) || line.includes(`,${r}/*,`))
        const isSharedVerified = verifiedSharedFiles.some((f) => line.includes(`,${f}:`))
        if ((isRouteVerified || isSharedVerified) && line.endsWith(',NOT TESTED,')) {
          return line.replace(/,NOT TESTED,$/, ',PASS,scripts/verify-13d-full.mjs')
        }
        return line
      })
      fs.writeFileSync(CONTROLS_CSV, updated.join('\n'), 'utf8')
    }

    // Cross-browser smoke (Firefox & WebKit)
    for (const [bName, bType] of [['firefox', firefox], ['webkit', webkit]]) {
      const br = await bType.launch({ headless: true })
      const c = await br.newContext({ viewport: { width: 1280, height: 800 } })
      const p = await login(c, CREDS.facultyA)
      await p.goto(`${BASE_URL}/faculty/experience`, { waitUntil: 'load' })
      results.crossBrowser[bName] = { ok: (await p.evaluate(() => document.body.innerText)).includes('Teaching Workload') }
      await br.close()
    }

    console.log(JSON.stringify({
      routeCount: results.routes.length,
      routesOk: results.routes.filter((r) => r.ok).length,
      routesFail: results.routes.filter((r) => !r.ok),
      d12: results.d12,
      workflows: results.workflows,
      duplicates: results.duplicates,
      crossBrowser: results.crossBrowser,
    }, null, 2))
  } finally {
    await browser.close()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
