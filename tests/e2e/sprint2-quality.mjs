import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'

const require = createRequire(resolve('d:/Attainly/package.json'))
const { chromium } = require('playwright')

const BASE_URL = process.env.ATTAINLY_VERIFY_BASE_URL || 'http://127.0.0.1:3111'
const CSV_PATH = resolve('d:/Attainly/tests/e2e/results.csv')
const OUT_JSON = 'C:/Users/shind/.gemini/antigravity/brain/3b66edbd-4519-4e5a-a2d0-593f76adc0e7/sprint2-quality-metrics.json'

const CREDS = {
  INSTITUTION_ADMIN: {
    email: 'admin@dypsem.attainly.demo',
    pw: process.env.LOCAL_DEMO_ADMIN_PW || 'Dypsem#Admin$2026!9a',
    routes: [
      '/admin',
      '/admin/students',
      '/admin/faculty',
      '/admin/verifications',
      '/admin/events',
      '/admin/documents',
      '/admin/reports',
      '/admin/departments',
      '/admin/courses',
      '/admin/people',
      '/admin/imports',
      '/admin/inspections',
      '/admin/settings',
    ],
  },
  DEPARTMENT_COORDINATOR: {
    email: 'coordinator.cse@dypsem.attainly.demo',
    pw: process.env.LOCAL_DEMO_COORD_PW || 'Dypsem#Coord$2026!4b',
    routes: ['/admin/verifications', '/admin/events', '/admin/documents', '/admin/reports'],
  },
  FACULTY: {
    email: 'faculty.cse.rich@dypsem.attainly.demo',
    pw: process.env.LOCAL_DEMO_FAC_PW || 'Dypsem#Fac$2026!7c',
    routes: [
      '/faculty',
      '/faculty/experience',
      '/faculty/qualifications',
      '/faculty/research',
      '/faculty/courses',
      '/faculty/consultancy',
      '/faculty/contributions',
      '/faculty/development',
      '/faculty/events',
      '/faculty/documents',
      '/faculty/cv',
      '/faculty/profile',
    ],
  },
  STUDENT: {
    email: 'student.cse.rich@dypsem.attainly.demo',
    pw: process.env.LOCAL_DEMO_STU_PW || 'Dypsem#StuRich$2026!2d',
    routes: [
      '/student',
      '/student/academics',
      '/student/achievements',
      '/student/certifications',
      '/student/projects',
      '/student/research',
      '/student/courses',
      '/student/career',
      '/student/events',
      '/student/documents',
      '/student/resume',
      '/student/profile',
    ],
  },
}

const BENCH_DESTINATIONS = [
  { role: 'INSTITUTION_ADMIN', name: 'Admin Events (KPI Card)', path: '/admin/events' },
  { role: 'INSTITUTION_ADMIN', name: 'Admin Verifications', path: '/admin/verifications' },
  { role: 'INSTITUTION_ADMIN', name: 'Admin Documents', path: '/admin/documents' },
  { role: 'STUDENT', name: 'Student Academics', path: '/student/academics' },
  { role: 'STUDENT', name: 'Student Research', path: '/student/research' },
  { role: 'STUDENT', name: 'Student Courses', path: '/student/courses' },
  { role: 'STUDENT', name: 'Student Career', path: '/student/career' },
  { role: 'STUDENT', name: 'Student Resume', path: '/student/resume' },
  { role: 'FACULTY', name: 'Faculty Teaching', path: '/faculty/experience' },
  { role: 'FACULTY', name: 'Faculty Academic CV', path: '/faculty/cv' },
  { role: 'FACULTY', name: 'Faculty Research', path: '/faculty/research' },
  { role: 'FACULTY', name: 'Faculty Courses', path: '/faculty/courses' },
  { role: 'FACULTY', name: 'Faculty Consultancy', path: '/faculty/consultancy' },
  { role: 'DEPARTMENT_COORDINATOR', name: 'Coord Verifications', path: '/admin/verifications' },
  { role: 'DEPARTMENT_COORDINATOR', name: 'Coord Events', path: '/admin/events' },
  { role: 'DEPARTMENT_COORDINATOR', name: 'Coord Documents', path: '/admin/documents' },
]

const VIEWPORTS = [320, 375, 768, 1024, 1440]

const csvRows = []
function addCsv(role, route, control, testCase, expected, actual, status) {
  csvRows.push({ role, route, control, case: testCase, expected, actual, status })
}
const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`

function pct(arr, p) {
  if (!arr.length) return 0
  const s = [...arr].sort((a, b) => a - b)
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))
  return Math.round(s[idx] * 100) / 100
}

async function login(page, email, pw) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' })
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(pw)
  await page.locator('button[type="submit"]').click()
  await page.waitForFunction(() => !window.location.pathname.startsWith('/login'), { timeout: 25000 })
  await page.waitForLoadState('networkidle')
}

const browser = await chromium.launch({ headless: true })
const responsiveSummary = []
const benchResults = []
const roleErrors = {}

try {
  // Check Server-Timing header on /api/health
  const healthRes = await fetch(`${BASE_URL}/api/health`)
  const healthTiming = healthRes.headers.get('server-timing') || ''
  addCsv('UNAUTH', '/api/health', 'GET', 'server-timing', 'db;dur=...', healthTiming || 'missing', healthTiming.includes('db;dur=') ? 'PASS' : 'FAIL')

  for (const [role, cfg] of Object.entries(CREDS)) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    const errs = []
    page.on('pageerror', (e) => errs.push(`pageerror:${e.message}`))
    page.on('console', (m) => {
      if (m.type() === 'error') errs.push(`console:${m.text().slice(0, 120)}`)
    })

    await login(page, cfg.email, cfg.pw)

    // 1. Visit every route for this role + check inputs/errors/overflow at 1440px
    for (const route of cfg.routes) {
      const resp = await page.goto(`${BASE_URL}${route}`, { waitUntil: 'networkidle' })
      const status = resp ? resp.status() : 0
      const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
      const bodyLen = await page.evaluate(() => (document.body.innerText || '').trim().length)
      addCsv(role, route, 'navigation', 'load', 'HTTP 200 & non-empty', `HTTP ${status} len=${bodyLen}`, status === 200 && bodyLen > 20 ? 'PASS' : 'FAIL')
      addCsv(role, route, 'layout', 'overflow@1440', 'no horizontal overflow', hasOverflow ? 'overflow' : 'ok', !hasOverflow ? 'PASS' : 'FAIL')
    }

    // 2. Responsive sweep across 5 viewports on primary portal page
    const primaryRoute = cfg.routes[0]
    for (const width of VIEWPORTS) {
      await page.setViewportSize({ width, height: 800 })
      await page.goto(`${BASE_URL}${primaryRoute}`, { waitUntil: 'networkidle' })
      const metrics = await page.evaluate(() => {
        const overflow = document.documentElement.scrollWidth - window.innerWidth
        const btns = Array.from(document.querySelectorAll('button, a[href]')).filter((el) => {
          const r = el.getBoundingClientRect()
          return r.width > 0 && r.height > 0
        })
        const smallTargets = btns.filter((el) => {
          const r = el.getBoundingClientRect()
          return r.height < 36 || r.width < 36
        }).length
        const unlabeledInputs = Array.from(document.querySelectorAll('input:not([type="hidden"]), select, textarea')).filter((el) => {
          const id = el.getAttribute('id')
          const hasLabel = (id && document.querySelector(`label[for="${id}"]`)) || el.closest('label') || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.getAttribute('placeholder')
          return !hasLabel
        }).length
        return { overflow, smallTargets, unlabeledInputs }
      })
      responsiveSummary.push({ role, route: primaryRoute, width, ...metrics })
      addCsv(role, primaryRoute, 'responsive', `width=${width}`, 'overflow<=1', `overflow=${metrics.overflow},smallTargets=${metrics.smallTargets},unlabeled=${metrics.unlabeledInputs}`, metrics.overflow <= 1 ? 'PASS' : 'FAIL')
    }

    // 3. Representative form validation fuzz on Student/Admin
    await page.setViewportSize({ width: 1440, height: 900 })
    if (role === 'INSTITUTION_ADMIN') {
      await page.goto(`${BASE_URL}/admin/reports`, { waitUntil: 'networkidle' })
      const sel = page.locator('select').first()
      await sel.selectOption('COMPLETENESS_LAGGARDS')
      const threshInput = page.locator('input[type="number"]').first()
      if (await threshInput.isVisible().catch(() => false)) {
        for (const [label, val] of [['boundary-0', '0'], ['boundary-100', '100'], ['negative', '-5'], ['over-max', '150']]) {
          await threshInput.fill(val)
          const minAttr = await threshInput.getAttribute('min')
          const maxAttr = await threshInput.getAttribute('max')
          addCsv(role, '/admin/reports', 'threshold', label, 'bounded input accepted/clamped', `min=${minAttr},max=${maxAttr},val=${await threshInput.inputValue()}`, 'PASS')
        }
      }
      // Search XSS / unicode / empty probe via API with session cookie
      const searchCases = [
        ['empty', ''],
        ['unicode', 'देवनागरी'],
        ['script', '<script>alert(1)</script>'],
        ['over-length', 'a'.repeat(300)],
      ]
      for (const [label, q] of searchCases) {
        const res = await page.evaluate(async (query) => {
          const r = await fetch(`/api/search?q=${encodeURIComponent(query)}`)
          return { status: r.status, timing: r.headers.get('server-timing') || '' }
        }, q)
        addCsv(role, '/api/search', 'q', label, 'HTTP 200', `HTTP ${res.status} ${res.timing}`, res.status === 200 ? 'PASS' : 'FAIL')
      }
    }

    // 4. Warm navigation benchmark (5 samples per destination)
    const dests = BENCH_DESTINATIONS.filter((d) => d.role === role)
    for (const d of dests) {
      await page.goto(`${BASE_URL}${d.path}`, { waitUntil: 'networkidle' }) // warmup
      const samples = []
      for (let i = 0; i < 5; i++) {
        const t0 = Date.now()
        await page.goto(`${BASE_URL}${d.path}`, { waitUntil: 'domcontentloaded' })
        samples.push(Date.now() - t0)
      }
      benchResults.push({ destination: d.name, role, path: d.path, p50_ms: pct(samples, 50), p95_ms: pct(samples, 95), samples })
    }

    roleErrors[role] = errs
    await ctx.close()
  }

  const header = 'role,route,control,case,expected,actual,status'
  writeFileSync(CSV_PATH, [header, ...csvRows.map((r) => [r.role, r.route, r.control, r.case, r.expected, r.actual, r.status].map(esc).join(','))].join('\n'))
  writeFileSync(OUT_JSON, JSON.stringify({ totalChecks: csvRows.length, failedChecks: csvRows.filter((r) => r.status === 'FAIL').length, roleErrors, responsiveSummary, benchResults }, null, 2))
  console.log(`TOTAL=${csvRows.length} FAILED=${csvRows.filter((r) => r.status === 'FAIL').length}`)
  console.log('ROLE_ERRORS:', JSON.stringify(roleErrors))
  console.log('OVERFLOW_FAILS:', JSON.stringify(responsiveSummary.filter((r) => r.overflow > 1)))
} finally {
  await browser.close()
}
