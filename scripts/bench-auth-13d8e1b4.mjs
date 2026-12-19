import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'

const require = createRequire(resolve('d:/Attainly/package.json'))
const { chromium } = require('playwright')

const BASE_URL = process.env.ATTAINLY_BENCH_URL || 'http://127.0.0.1:3107'
const OUT_FILE = process.env.ATTAINLY_BENCH_OUT || 'C:/Users/shind/.gemini/antigravity/brain/3b66edbd-4519-4e5a-a2d0-593f76adc0e7/Attainly-13D8E1B4-auth-baseline.csv'
const SAMPLES = Number(process.env.ATTAINLY_BENCH_SAMPLES || 5)

const ACCOUNTS = [
  { role: 'admin', email: 'admin@dypsem.attainly.demo', password: process.env.LOCAL_DEMO_ADMIN_PW || 'Dypsem#Admin$2026!9a', dashboard: '/admin' },
  { role: 'coordinator', email: 'coordinator.cse@dypsem.attainly.demo', password: process.env.LOCAL_DEMO_COORD_PW || 'Dypsem#Coord$2026!4b', dashboard: '/admin/verifications' },
  { role: 'faculty', email: 'faculty.cse.rich@dypsem.attainly.demo', password: process.env.LOCAL_DEMO_FAC_PW || 'Dypsem#Fac$2026!7c', dashboard: '/faculty' },
  { role: 'student_rich', email: 'student.cse.rich@dypsem.attainly.demo', password: process.env.LOCAL_DEMO_STU_PW || 'Dypsem#StuRich$2026!2d', dashboard: '/student' },
  { role: 'student_empty', email: 'student.cse.empty@dypsem.attainly.demo', password: process.env.LOCAL_DEMO_STU_EMPTY_PW || 'Dypsem#StuEmpty$2026!5e', dashboard: '/student' },
]

function pct(arr, p) {
  const s = [...arr].sort((a, b) => a - b)
  if (!s.length) return 0
  return Math.round(s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))])
}

async function main() {
  const browser = await chromium.launch()
  const rawRows = []

  try {
    for (const acc of ACCOUNTS) {
      for (let i = 1; i <= SAMPLES; i++) {
        const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } })
        const page = await ctx.newPage()
        const timings = { callbackMs: 0, sessionMs: 0, dashDocMs: 0, authReqs: 0, errors: 0 }
        const reqStarts = new Map()

        page.on('request', (req) => {
          const url = req.url()
          if (url.includes('/api/auth/')) {
            timings.authReqs++
            reqStarts.set(req, performance.now())
          } else if (new URL(url).pathname === acc.dashboard && req.resourceType() === 'document') {
            reqStarts.set(req, performance.now())
          }
        })
        page.on('response', (res) => {
          const req = res.request()
          const st = reqStarts.get(req)
          if (!st) return
          const dt = performance.now() - st
          const url = res.url()
          if (url.includes('/api/auth/callback/credentials')) timings.callbackMs = Math.round(dt)
          else if (url.endsWith('/api/auth/session')) timings.sessionMs = Math.round(dt)
          else if (new URL(url).pathname === acc.dashboard && req.resourceType() === 'document') timings.dashDocMs = Math.round(dt)
        })
        page.on('pageerror', () => { timings.errors++ })

        await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' })
        await page.locator('#email').fill(acc.email)
        await page.locator('#password').fill(acc.password)
        const t0 = performance.now()
        await page.locator('button[type="submit"]').click()
        await page.waitForFunction(() => !window.location.pathname.startsWith('/login'), { timeout: 25000 })
        await page.waitForLoadState('networkidle')
        const totalMs = Math.round(performance.now() - t0)

        // Warm navigation reload on dashboard
        const n0 = performance.now()
        await page.reload({ waitUntil: 'networkidle' })
        const reloadMs = Math.round(performance.now() - n0)

        rawRows.push({
          role: acc.role,
          sample: i,
          kind: i === 1 ? 'first' : 'repeat',
          totalLoginMs: totalMs,
          callbackMs: timings.callbackMs,
          sessionMs: timings.sessionMs,
          dashDocMs: timings.dashDocMs,
          reloadMs,
          authReqs: timings.authReqs,
          errors: timings.errors,
        })
        await ctx.close()
      }
      const subset = rawRows.filter((r) => r.role === acc.role)
      const totals = subset.map((r) => r.totalLoginMs)
      const reloads = subset.map((r) => r.reloadMs)
      const cb = subset.map((r) => r.callbackMs)
      const se = subset.map((r) => r.sessionMs)
      console.log(
        `[${acc.role}] login p50=${pct(totals, 50)}ms p95=${pct(totals, 95)}ms max=${Math.max(...totals)}ms | cb p50=${pct(cb, 50)}ms | sess p50=${pct(se, 50)}ms | reload p50=${pct(reloads, 50)}ms`,
      )
    }
  } finally {
    await browser.close()
  }

  const keys = Object.keys(rawRows[0] || {})
  const csv = [keys.join(','), ...rawRows.map((r) => keys.map((k) => r[k]).join(','))].join('\n')
  writeFileSync(OUT_FILE, csv)
  console.log(`Saved ${rawRows.length} samples to ${OUT_FILE}`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
