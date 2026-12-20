import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'

const require = createRequire(resolve('d:/Attainly/package.json'))
const { chromium } = require('playwright')

const BASE_URL = process.env.ATTAINLY_BENCH_URL || 'http://127.0.0.1:3110'
const OUT_FILE = process.env.ATTAINLY_BENCH_OUT || 'C:/Users/shind/.gemini/antigravity/brain/3b66edbd-4519-4e5a-a2d0-593f76adc0e7/Attainly-13D8E1B4B-auth-before.csv'
const SAMPLES = Number(process.env.ATTAINLY_BENCH_SAMPLES || 30)

const appHost = new URL(BASE_URL).hostname
if (!['127.0.0.1', 'localhost'].includes(appHost)) {
  throw new Error(`Refusing non-local benchmark URL: ${appHost}`)
}

const ACCOUNTS = [
  { role: 'admin', email: 'admin@dypsem.attainly.demo', password: process.env.LOCAL_DEMO_ADMIN_PW || 'Dypsem#Admin$2026!9a', dest: '/admin', heading: /Admin Command Center/i },
  { role: 'coordinator', email: 'coordinator.cse@dypsem.attainly.demo', password: process.env.LOCAL_DEMO_COORD_PW || 'Dypsem#Coord$2026!4b', dest: '/admin/verifications', heading: /Verification/i },
  { role: 'faculty', email: 'faculty.cse.rich@dypsem.attainly.demo', password: process.env.LOCAL_DEMO_FAC_PW || 'Dypsem#Fac$2026!7c', dest: '/faculty', heading: /Faculty|Welcome|Dr\./i },
  { role: 'student_rich', email: 'student.cse.rich@dypsem.attainly.demo', password: process.env.LOCAL_DEMO_STU_PW || 'Dypsem#StuRich$2026!2d', dest: '/student', heading: /Aarav|Student|Overview|Home/i },
  { role: 'student_empty', email: 'student.cse.empty@dypsem.attainly.demo', password: process.env.LOCAL_DEMO_STU_EMPTY_PW || 'Dypsem#StuEmpty$2026!5e', dest: '/student', heading: /./ },
]

function pct(arr, p) {
  const nums = arr.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b)
  if (!nums.length) return 'N/A'
  return Math.round(nums[Math.min(nums.length - 1, Math.max(0, Math.ceil((p / 100) * nums.length) - 1))])
}

async function main() {
  const browser = await chromium.launch()
  const rawRows = []
  let failures = 0

  try {
    for (const acc of ACCOUNTS) {
      let okCount = 0
      for (let i = 1; i <= SAMPLES; i++) {
        const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } })
        const page = await ctx.newPage()
        let measuringLogin = false
        let callbackMs = 'N/A'
        let sessionMs = 'N/A'
        let dashDocMs = 'N/A'
        let authReqs = 0
        let pageErrors = 0
        let failedReqs = 0
        const reqStarts = new Map()

        page.on('request', (req) => {
          if (!measuringLogin) return
          const u = req.url()
          if (u.includes('/api/auth/')) {
            authReqs++
            reqStarts.set(req, performance.now())
          } else if (new URL(u).pathname === acc.dest && req.resourceType() === 'document') {
            reqStarts.set(req, performance.now())
          }
        })
        page.on('response', (res) => {
          if (!measuringLogin) return
          const req = res.request()
          const st = reqStarts.get(req)
          if (!st) return
          const dt = Math.round(performance.now() - st)
          const u = res.url()
          if (u.includes('/api/auth/callback/credentials')) callbackMs = dt
          else if (u.endsWith('/api/auth/session')) sessionMs = dt
          else if (new URL(u).pathname === acc.dest && req.resourceType() === 'document') dashDocMs = dt
        })
        page.on('pageerror', () => { pageErrors++ })
        page.on('requestfailed', () => { if (measuringLogin) failedReqs++ })

        await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' })
        await page.locator('#email').fill(acc.email)
        await page.locator('#password').fill(acc.password)
        // Brief pause for background CSRF warm if still pending
        await page.waitForTimeout(50)

        measuringLogin = true
        const t0 = performance.now()
        try {
          await page.locator('button[type="submit"]').click()
          await page.waitForFunction(
            (expectedPath) => window.location.pathname === expectedPath,
            acc.dest,
            { timeout: 20000 },
          )
          await page.getByRole('heading', { name: acc.heading }).first().waitFor({ timeout: 15000 })
          const usableMs = Math.round(performance.now() - t0)
          measuringLogin = false

          // Diagnostic networkidle (not included in primary usableMs!)
          await page.waitForLoadState('networkidle').catch(() => {})
          const netIdleMs = Math.round(performance.now() - t0)

          // Separate dashboard reload timing (counters stopped above)
          const r0 = performance.now()
          await page.reload({ waitUntil: 'domcontentloaded' })
          await page.getByRole('heading', { name: acc.heading }).first().waitFor({ timeout: 15000 })
          const reloadUsableMs = Math.round(performance.now() - r0)

          okCount++
          rawRows.push({
            role: acc.role,
            sample: i,
            phase: i === 1 ? 'first_context' : 'warm',
            status: 'PASS',
            usableLoginMs: usableMs,
            netIdleDiagMs: netIdleMs,
            callbackMs,
            sessionMs,
            dashDocMs,
            reloadUsableMs,
            authReqs,
            pageErrors,
            failedReqs,
          })
        } catch (err) {
          measuringLogin = false
          failures++
          rawRows.push({
            role: acc.role,
            sample: i,
            phase: i === 1 ? 'first_context' : 'warm',
            status: 'FAIL',
            usableLoginMs: 'N/A',
            netIdleDiagMs: 'N/A',
            callbackMs,
            sessionMs,
            dashDocMs,
            reloadUsableMs: 'N/A',
            authReqs,
            pageErrors,
            failedReqs,
          })
          console.error(`[FAIL ${acc.role} #${i}] ${err.message}`)
        } finally {
          await ctx.close()
        }
      }
      const okRows = rawRows.filter((r) => r.role === acc.role && r.status === 'PASS')
      const ul = okRows.map((r) => r.usableLoginMs)
      const rl = okRows.map((r) => r.reloadUsableMs)
      const cb = okRows.map((r) => r.callbackMs)
      console.log(
        `[${acc.role}] ok=${okCount}/${SAMPLES} | usable p50=${pct(ul, 50)}ms p95=${pct(ul, 95)}ms max=${Math.max(...ul.filter((n) => typeof n === 'number'))}ms | cb p50=${pct(cb, 50)}ms | reload p50=${pct(rl, 50)}ms p95=${pct(rl, 95)}ms`,
      )
    }
  } finally {
    await browser.close()
  }

  const keys = Object.keys(rawRows[0] || {})
  writeFileSync(OUT_FILE, [keys.join(','), ...rawRows.map((r) => keys.map((k) => r[k]).join(','))].join('\n'))
  console.log(`Saved ${rawRows.length} rows (${failures} failures) -> ${OUT_FILE}`)
  if (failures > 0) process.exit(1)
}

main().catch((err) => { console.error(err); process.exit(1) })
