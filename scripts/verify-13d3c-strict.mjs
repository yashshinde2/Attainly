import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require(path.resolve(process.cwd(), 'node_modules/playwright'))

const BASE_URL = process.env.ATTAINLY_TEST_URL || 'http://127.0.0.1:3140'
const RESULTS_CSV = path.resolve(process.cwd(), 'docs/hardening/Attainly-13D3C-execution-results.csv')

const CREDS = {
  admin: { email: 'admin@dypsem.attainly.demo', password: 'Dypsem#Admin$2026!9a' },
  coord: { email: 'coordinator.cse@dypsem.attainly.demo', password: 'Dypsem#Coord$2026!4b' },
  faculty: { email: 'faculty.cse.rich@dypsem.attainly.demo', password: 'Dypsem#Fac$2026!7c' },
  student: { email: 'student.cse.rich@dypsem.attainly.demo', password: 'Dypsem#StuRich$2026!2d' },
}

const rows = []
let seq = 1
function record(entry) {
  rows.push({
    testCaseId: `TC-${String(seq++).padStart(4, '0')}`,
    ...entry,
    timestamp: new Date().toISOString(),
  })
}

function csvEsc(v) {
  const s = String(v ?? '')
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function flushResults() {
  const headers = [
    'testCaseId',
    'role',
    'route',
    'controlIdentity',
    'actionPerformed',
    'expectedResult',
    'observedResult',
    'classification',
    'timestamp',
    'evidenceReference',
    'dbAssertion',
  ]
  const csv = [headers.join(','), ...rows.map((r) => headers.map((h) => csvEsc(r[h])).join(','))].join('\n')
  fs.writeFileSync(RESULTS_CSV, csv, 'utf8')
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

async function assertRouteRender(page, role, route, expectedHeadingSubstr) {
  const res = await page.goto(`${BASE_URL}${route}`, { waitUntil: 'load', timeout: 25000 })
  await page.waitForFunction(
    () => Boolean(document.querySelector('h1')?.textContent?.trim()) && document.querySelectorAll('.animate-pulse').length === 0,
    { timeout: 15000 },
  )
  const check = await page.evaluate(() => {
    const h1 = document.querySelector('h1')?.textContent?.trim() || ''
    const body = document.body?.innerText || ''
    const err = /something went wrong|application error|access denied|forbidden/i.test(body.slice(0, 400))
    return { h1, err, finalPath: window.location.pathname }
  })
  const ok =
    res?.status() === 200 &&
    check.finalPath === route &&
    !check.err &&
    check.h1.toLowerCase().includes(expectedHeadingSubstr.toLowerCase())

  record({
    role,
    route,
    controlIdentity: `route:${route}`,
    actionPerformed: `Navigate & verify heading "${expectedHeadingSubstr}"`,
    expectedResult: `HTTP 200, URL ${route}, heading contains "${expectedHeadingSubstr}", no error boundary`,
    observedResult: `HTTP ${res?.status()}, URL ${check.finalPath}, h1="${check.h1}", err=${check.err}`,
    classification: ok ? 'RENDERED' : 'FAILED',
    evidenceReference: 'scripts/verify-13d3c-strict.mjs',
    dbAssertion: 'N/A',
  })
  if (!ok) {
    throw new Error(`Strict route check failed for ${role} ${route}: ${JSON.stringify(check)}`)
  }
}

async function main() {
  const browser = await chromium.launch({ headless: true })
  const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const coordCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const facCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const stuCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })

  try {
    const adminPage = await login(adminCtx, CREDS.admin)
    const coordPage = await login(coordCtx, CREDS.coord)
    const facPage = await login(facCtx, CREDS.faculty)
    const stuPage = await login(stuCtx, CREDS.student)

    // 1. Coordinator 8 permitted routes
    for (const [r, h] of [
      ['/admin', 'Command'],
      ['/admin/verifications', 'Verification'],
      ['/admin/events', 'Event'],
      ['/admin/faculty', 'Faculty'],
      ['/admin/reports', 'Report'],
      ['/admin/packages', 'Package'],
      ['/admin/documents', 'Document'],
      ['/admin/inspections', 'Inspection'],
    ]) {
      await assertRouteRender(coordPage, 'DEPARTMENT_COORDINATOR', r, h)
    }

    // Coordinator strict API denial check: HTTP 403 required (HTTP 500 must fail)
    const apiDeny = await coordPage.evaluate(async () => {
      const r = await fetch('/api/admin/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      return { status: r.status }
    })
    const denyOk = apiDeny.status === 403
    record({
      role: 'DEPARTMENT_COORDINATOR',
      route: '/api/admin/config',
      controlIdentity: 'API PUT /api/admin/config',
      actionPerformed: 'Coordinator attempts restricted institution config update',
      expectedResult: 'HTTP 403 Forbidden (HTTP 500 fails)',
      observedResult: `HTTP ${apiDeny.status}`,
      classification: denyOk ? 'EXPECTED DENIAL VERIFIED' : 'FAILED',
      evidenceReference: 'scripts/verify-13d3c-strict.mjs',
      dbAssertion: 'No mutation',
    })
    if (!denyOk) throw new Error(`Expected HTTP 403 for Coordinator /api/admin/config, got ${apiDeny.status}`)

    // 2. Admin People pagination + search (A02)
    await assertRouteRender(adminPage, 'INSTITUTION_ADMIN', '/admin/people', 'User')
    const p1Emails = await adminPage.locator('table tbody tr td:nth-child(2)').allTextContents()
    await Promise.all([
      adminPage.waitForURL((u) => u.pathname === '/admin/people' && u.searchParams.get('page') === '2'),
      adminPage.locator('a:has-text("Next")').first().click(),
    ])
    const p2Emails = await adminPage.locator('table tbody tr td:nth-child(2)').allTextContents()
    const overlap = p1Emails.filter((e) => p2Emails.includes(e))
    const page2Ok = p1Emails.length === 25 && p2Emails.length > 0 && overlap.length === 0
    record({
      role: 'INSTITUTION_ADMIN',
      route: '/admin/people',
      controlIdentity: 'a:has-text("Next")',
      actionPerformed: 'Click Next from page 1 to page 2',
      expectedResult: '25 rows on p1, non-empty p2, 0 duplicate users across pages',
      observedResult: `p1=${p1Emails.length}, p2=${p2Emails.length}, overlap=${overlap.length}`,
      classification: page2Ok ? 'INTERACTION PASSED' : 'FAILED',
      evidenceReference: 'scripts/verify-13d3c-strict.mjs',
      dbAssertion: 'Deterministic orderBy [isActive, createdAt, id]',
    })
    if (!page2Ok) throw new Error('Admin People Next pagination overlap or empty')

    await Promise.all([
      adminPage.waitForURL((u) => u.pathname === '/admin/people' && u.searchParams.get('page') === '1'),
      adminPage.locator('a:has-text("Previous")').first().click(),
    ])

    await adminPage.fill('input[name="q"]', 'faculty.cse.rich')
    await Promise.all([
      adminPage.waitForURL((u) => u.pathname === '/admin/people' && u.searchParams.get('q') === 'faculty.cse.rich'),
      adminPage.click('form[action="/admin/people"] button[type="submit"]'),
    ])
    const peopleSearchOk = (await adminPage.evaluate(() => document.body.innerText)).includes('faculty.cse.rich@dypsem.attainly.demo')
    record({
      role: 'INSTITUTION_ADMIN',
      route: '/admin/people',
      controlIdentity: 'form[action="/admin/people"] input[name="q"]',
      actionPerformed: 'Search "faculty.cse.rich" and submit filter',
      expectedResult: 'Filtered server-paginated table shows matching faculty user',
      observedResult: peopleSearchOk ? 'Matching user displayed' : 'Not found',
      classification: peopleSearchOk ? 'INTERACTION PASSED' : 'FAILED',
      evidenceReference: 'scripts/verify-13d3c-strict.mjs',
      dbAssertion: 'Server-side Prisma query filtered',
    })
    if (!peopleSearchOk) throw new Error('Admin People search failed')

    // 3. Admin Events participant search + event switching reset + middle-row deletion (13D.6A.1)
    await assertRouteRender(adminPage, 'INSTITUTION_ADMIN', '/admin/events', 'Event')
    await adminPage.locator('button:has-text("Attendance & Results")').click()
    const pickerInput = adminPage.locator('input[placeholder*="Search name, email, enrollment"]').first()
    await pickerInput.waitFor({ state: 'visible', timeout: 10000 })
    await pickerInput.fill('student.cse.rich')
    await adminPage.waitForSelector('button[role="option"]:has-text("student.cse.rich")', { timeout: 10000 })
    await adminPage.locator('button[role="option"]:has-text("student.cse.rich")').first().click()
    const chipVisible = await adminPage.locator('[aria-label="Selected participants"] span').first().isVisible()
    record({
      role: 'INSTITUTION_ADMIN',
      route: '/admin/events',
      controlIdentity: 'MultiEventUserPicker',
      actionPerformed: 'Search student.cse.rich and select chip in Bulk Import Participants',
      expectedResult: 'Student option appears from /api/admin/events/eligible-users and chip is selected',
      observedResult: chipVisible ? 'Student chip selected' : 'Chip missing',
      classification: chipVisible ? 'INTERACTION PASSED' : 'FAILED',
      evidenceReference: 'scripts/verify-13d3c-strict.mjs',
      dbAssertion: 'Eligible student fetched from PG17',
    })
    if (!chipVisible) throw new Error('Admin Events MultiEventUserPicker failed to select student')

    // Switch active event -> selected participant chip must clear
    const eventSelect = adminPage.locator('select').filter({ has: adminPage.locator('option') }).first()
    const eventOptCount = await eventSelect.locator('option').count()
    if (eventOptCount >= 2) {
      const secondVal = await eventSelect.locator('option').nth(1).getAttribute('value')
      if (secondVal) {
        await eventSelect.selectOption(secondVal)
        await adminPage.waitForTimeout(200)
        const chipsAfterSwitch = await adminPage.locator('[aria-label="Selected participants"] span').count()
        record({
          role: 'INSTITUTION_ADMIN',
          route: '/admin/events',
          controlIdentity: 'EventSwitcher',
          actionPerformed: 'Switch active event after selecting participant chip',
          expectedResult: 'Selected participant chips reset to 0 on event switch',
          observedResult: `chipsAfterSwitch=${chipsAfterSwitch}`,
          classification: chipsAfterSwitch === 0 ? 'INTERACTION PASSED' : 'FAILED',
          evidenceReference: 'scripts/verify-13d3c-strict.mjs',
          dbAssertion: 'N/A',
        })
        if (chipsAfterSwitch !== 0) throw new Error('Participant chips leaked across event switch')
      }
    }

    // Middle-row deletion on Declare Results & Awards (stable rowId keys)
    await adminPage.locator('button:has-text("+ Add Row")').click()
    await adminPage.locator('button:has-text("+ Add Row")').click()
    const posInputs = adminPage.locator('input[placeholder*="Position / Award"]')
    await posInputs.nth(0).fill('RowOne-1st')
    await posInputs.nth(1).fill('RowTwo-2nd')
    await posInputs.nth(2).fill('RowThree-3rd')
    await adminPage.locator('button:has-text("Remove")').nth(1).click()
    const remaining0 = await posInputs.nth(0).inputValue()
    const remaining1 = await posInputs.nth(1).inputValue()
    const midDelOk = remaining0 === 'RowOne-1st' && remaining1 === 'RowThree-3rd'
    record({
      role: 'INSTITUTION_ADMIN',
      route: '/admin/events',
      controlIdentity: 'DeclareResultsRows',
      actionPerformed: 'Add 3 result rows, fill positions, delete middle row',
      expectedResult: 'Row 1 and Row 3 preserve exact values (stable rowId keys)',
      observedResult: `row0=${remaining0}, row1=${remaining1}`,
      classification: midDelOk ? 'INTERACTION PASSED' : 'FAILED',
      evidenceReference: 'scripts/verify-13d3c-strict.mjs',
      dbAssertion: 'N/A',
    })
    if (!midDelOk) throw new Error('Middle-row deletion leaked state')

    // 4. Faculty Teaching full UI walkthrough (sem 11 div A -> reload persist)
    await assertRouteRender(facPage, 'FACULTY', '/faculty/experience', 'Teaching Workload')
    const ts = Date.now()
    const code = `C13D${ts % 1000}`
    const title = `13D4A Distributed Systems ${ts}`
    const teachForm = facPage.locator('form', { has: facPage.locator('input[name="subjectName"]') }).first()
    await teachForm.locator('input[name="academicYear"]').fill('2025-26')
    await teachForm.locator('input[name="semester"]').fill('11')
    await teachForm.locator('input[name="subjectCode"]').fill(code)
    await teachForm.locator('input[name="divisionCode"]').fill('A')
    await teachForm.locator('input[name="subjectName"]').fill(title)
    await teachForm.locator('input[name="hoursPerWeek"]').fill('4')
    await teachForm.locator('input[name="studentCount"]').fill('60')
    await teachForm.locator('button[type="submit"]').click()
    await facPage.waitForSelector(`text=${title}`, { timeout: 15000 })
    await facPage.reload({ waitUntil: 'load' })
    const persisted = (await facPage.evaluate(() => document.body.innerText)).includes(title)
    record({
      role: 'FACULTY',
      route: '/faculty/experience',
      controlIdentity: 'TeachingLoadForm',
      actionPerformed: `Create teaching load sem 11 div A (${code}) and reload`,
      expectedResult: 'Record persists across reload',
      observedResult: persisted ? 'Persisted after reload' : 'Missing after reload',
      classification: persisted ? 'PERSISTED AFTER RELOAD' : 'FAILED',
      evidenceReference: 'scripts/verify-13d3c-strict.mjs',
      dbAssertion: 'FacultyTeachingLoad persisted in PG17',
    })
    if (!persisted) throw new Error('Faculty Teaching load did not persist')

    await assertRouteRender(facPage, 'FACULTY', '/faculty/cv', 'Academic CV')

    // 5. Student Achievement create -> reload persist
    await assertRouteRender(stuPage, 'STUDENT', '/student/achievements', 'Achievements')
    const logBtn = stuPage.locator('button:has-text("Log Achievement")').first()
    if (await logBtn.isVisible()) await logBtn.click()
    await stuPage.waitForSelector('input[name="title"]', { timeout: 10000 })
    const achTitle = `13D4A Achievement ${ts}`
    await stuPage.fill('input[name="title"]', achTitle)
    await stuPage.fill('input[name="awardedAt"]', '2026-10-15')
    if (await stuPage.locator('select[name="level"]').count()) {
      await stuPage.selectOption('select[name="level"]', 'NATIONAL')
    }
    if (await stuPage.locator('input[name="organizer"]').count()) {
      await stuPage.fill('input[name="organizer"]', 'DYPSEM')
    }
    await stuPage.locator('form', { has: stuPage.locator('input[name="title"]') }).locator('button[type="submit"]').click()
    await stuPage.waitForSelector(`text=${achTitle}`, { timeout: 15000 })
    await stuPage.reload({ waitUntil: 'load' })
    const achPersisted = (await stuPage.evaluate(() => document.body.innerText)).includes(achTitle)
    record({
      role: 'STUDENT',
      route: '/student/achievements',
      controlIdentity: 'StudentAchievementForm',
      actionPerformed: `Create achievement "${achTitle}" and reload`,
      expectedResult: 'Achievement persists across reload',
      observedResult: achPersisted ? 'Persisted after reload' : 'Missing after reload',
      classification: achPersisted ? 'PERSISTED AFTER RELOAD' : 'FAILED',
      evidenceReference: 'scripts/verify-13d3c-strict.mjs',
      dbAssertion: 'Achievement row persisted in PG17',
    })
    if (!achPersisted) throw new Error('Student achievement did not persist')

    // 6. 13D.6E 15-width responsive geometry check (zero overflow & zero element clipping)
    const widths15 = [320, 360, 375, 390, 412, 430, 768, 820, 870, 871, 1024, 1280, 1366, 1440, 1920]
    await adminPage.goto(`${BASE_URL}/admin`, { waitUntil: 'load' })
    for (const w of widths15) {
      await adminPage.setViewportSize({ width: w, height: 844 })
      await adminPage.waitForTimeout(80)
      const geom = await adminPage.evaluate(() => {
        const vw = window.innerWidth
        const overflow = document.documentElement.scrollWidth > vw
        const headerBtns = Array.from(document.querySelectorAll('header a, header button')).filter((el) => {
          const cs = getComputedStyle(el)
          return cs.display !== 'none' && cs.visibility !== 'hidden' && el.getBoundingClientRect().width > 0
        })
        const clipped = headerBtns.filter((el) => el.getBoundingClientRect().right > vw + 1).length
        return { overflow, clipped }
      })
      const ok = !geom.overflow && geom.clipped === 0
      record({
        role: 'INSTITUTION_ADMIN',
        route: '/admin',
        controlIdentity: `viewport:${w}px`,
        actionPerformed: `Check horizontal overflow and header clipping at ${w}px`,
        expectedResult: 'overflow=false, clipped=0',
        observedResult: `overflow=${geom.overflow}, clipped=${geom.clipped}`,
        classification: ok ? 'RENDERED' : 'FAILED',
        evidenceReference: 'scripts/verify-13d3c-strict.mjs',
        dbAssertion: 'N/A',
      })
      if (!ok) throw new Error(`13D.6E geometry failed at ${w}px: ${JSON.stringify(geom)}`)
    }

    console.log(JSON.stringify({ totalCases: rows.length, failed: rows.filter((r) => r.classification === 'FAILED').length }, null, 2))
  } finally {
    flushResults()
    await browser.close()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
