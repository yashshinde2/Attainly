import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'

const require = createRequire(resolve('d:/Attainly/package.json'))
const { chromium } = require('playwright')

const BASE_URL = process.env.ATTAINLY_BENCH_URL || 'http://127.0.0.1:3110'
const NAV_OUT = process.env.ATTAINLY_NAV_OUT || 'C:/Users/shind/.gemini/antigravity/brain/3b66edbd-4519-4e5a-a2d0-593f76adc0e7/Attainly-13D8E1B4B-nav.csv'
const CONC_OUT = process.env.ATTAINLY_CONC_OUT || 'C:/Users/shind/.gemini/antigravity/brain/3b66edbd-4519-4e5a-a2d0-593f76adc0e7/Attainly-13D8E1B4B-concurrency.csv'

const CREDS = {
  admin: { email: 'admin@dypsem.attainly.demo', password: process.env.LOCAL_DEMO_ADMIN_PW || 'Dypsem#Admin$2026!9a' },
  faculty: { email: 'faculty.cse.rich@dypsem.attainly.demo', password: process.env.LOCAL_DEMO_FAC_PW || 'Dypsem#Fac$2026!7c' },
  student: { email: 'student.cse.rich@dypsem.attainly.demo', password: process.env.LOCAL_DEMO_STU_PW || 'Dypsem#StuRich$2026!2d' },
}

const ROUTES = [
  ['admin', '/admin'],
  ['admin', '/admin/verifications'],
  ['admin', '/admin/people'],
  ['admin', '/admin/students'],
  ['admin', '/admin/faculty'],
  ['admin', '/admin/reports'],
  ['admin', '/admin/events'],
  ['admin', '/admin/documents'],
  ['faculty', '/faculty'],
  ['faculty', '/faculty/experience'],
  ['faculty', '/faculty/cv'],
  ['faculty', '/faculty/research'],
  ['faculty', '/faculty/courses'],
  ['student', '/student'],
  ['student', '/student/academics'],
  ['student', '/student/research'],
  ['student', '/student/career'],
  ['student', '/student/resume'],
  ['student', '/student/courses'],
]

function pct(arr, p) {
  const s = [...arr].sort((a, b) => a - b)
  if (!s.length) return 0
  return Math.round(s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))])
}

async function login(page, email, pw) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' })
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(pw)
  await page.locator('button[type="submit"]').click()
  await page.waitForFunction(() => !window.location.pathname.startsWith('/login'), { timeout: 25000 })
}

async function main() {
  const browser = await chromium.launch()
  const navRows = []
  const concRows = []

  try {
    // PART E: Representative warm navigation (5 samples per route)
    for (const role of ['admin', 'faculty', 'student']) {
      const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } })
      const page = await ctx.newPage()
      await login(page, CREDS[role].email, CREDS[role].password)
      const roleRoutes = ROUTES.filter(([r]) => r === role)
      for (const [, path] of roleRoutes) {
        const samples = []
        let errors = 0
        // Warm once
        await page.goto(`${BASE_URL}${path}`, { waitUntil: 'domcontentloaded' })
        for (let i = 0; i < 5; i++) {
          const t0 = performance.now()
          const res = await page.goto(`${BASE_URL}${path}`, { waitUntil: 'domcontentloaded' })
          if (!res || res.status() >= 400) errors++
          samples.push(Math.round(performance.now() - t0))
        }
        navRows.push({
          role,
          route: path,
          samples: samples.length,
          p50Ms: pct(samples, 50),
          p95Ms: pct(samples, 95),
          maxMs: Math.max(...samples),
          errors,
          target500: pct(samples, 95) < 500 ? 'PASS' : 'OVER_TARGET',
        })
        console.log(`[NAV ${role}] ${path}: p50=${pct(samples, 50)}ms p95=${pct(samples, 95)}ms max=${Math.max(...samples)}ms err=${errors}`)
      }

      // PART F: Concurrency workload using authenticated cookie jar against GET /api/health & role dashboard
      if (role === 'admin') {
        const cookies = await ctx.cookies()
        const cookieHdr = cookies.map((c) => `${c.name}=${c.value}`).join('; ')
        for (const cLevel of [1, 5, 10, 20, 50]) {
          const lat = []
          let errCount = 0
          const w0 = performance.now()
          await Promise.all(
            Array.from({ length: cLevel }, async (_, idx) => {
              const targetPath = idx % 2 === 0 ? '/admin' : '/admin/verifications'
              const r0 = performance.now()
              try {
                const res = await fetch(`${BASE_URL}${targetPath}`, { headers: { Cookie: cookieHdr } })
                if (!res.ok) errCount++
                await res.text()
              } catch {
                errCount++
              }
              lat.push(Math.round(performance.now() - r0))
            }),
          )
          const wallMs = Math.round(performance.now() - w0)
          const rps = wallMs > 0 ? Math.round((cLevel / (wallMs / 1000)) * 10) / 10 : 0
          concRows.push({
            concurrency: cLevel,
            totalRequests: cLevel,
            errors: errCount,
            p50Ms: pct(lat, 50),
            p95Ms: pct(lat, 95),
            maxMs: Math.max(...lat),
            wallMs,
            throughputRps: rps,
          })
          console.log(`[CONC ${cLevel}] p50=${pct(lat, 50)}ms p95=${pct(lat, 95)}ms max=${Math.max(...lat)}ms err=${errCount} rps=${rps}`)
        }
      }
      await ctx.close()
    }
  } finally {
    await browser.close()
  }

  const toCsv = (rows) => {
    if (!rows.length) return ''
    const keys = Object.keys(rows[0])
    return [keys.join(','), ...rows.map((r) => keys.map((k) => r[k]).join(','))].join('\n')
  }
  writeFileSync(NAV_OUT, toCsv(navRows))
  writeFileSync(CONC_OUT, toCsv(concRows))
  console.log(`Saved ${navRows.length} nav rows & ${concRows.length} conc rows`)
}

main().catch((err) => { console.error(err); process.exit(1) })
