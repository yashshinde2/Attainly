import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'

const require = createRequire(resolve('d:/Attainly/package.json'))
const { chromium } = require('playwright')
const { Pool } = require('pg')

const BASE_URL = process.env.ATTAINLY_VERIFY_BASE_URL || 'http://127.0.0.1:3108'
const DB_URL = process.env.ATTAINLY_PG17_ADMIN_URL || 'postgresql://postgres:postgres@127.0.0.1:55435/attainly_13d'
const OUT_DIR = process.env.ATTAINLY_VERIFY_OUT_DIR || 'C:/Users/shind/.gemini/antigravity/brain/3b66edbd-4519-4e5a-a2d0-593f76adc0e7'

const appHost = new URL(BASE_URL).hostname
const dbHost = new URL(DB_URL).hostname
if (!['127.0.0.1', 'localhost'].includes(appHost) || !['127.0.0.1', 'localhost'].includes(dbHost)) {
  throw new Error(`Refusing non-local target: app=${appHost}, db=${dbHost}`)
}

const ACCOUNTS = [
  { role: 'admin', email: 'admin@dypsem.attainly.demo', password: process.env.LOCAL_DEMO_ADMIN_PW || 'Dypsem#Admin$2026!9a', dest: '/admin' },
  { role: 'coordinator', email: 'coordinator.cse@dypsem.attainly.demo', password: process.env.LOCAL_DEMO_COORD_PW || 'Dypsem#Coord$2026!4b', dest: '/admin/verifications' },
  { role: 'faculty', email: 'faculty.cse.rich@dypsem.attainly.demo', password: process.env.LOCAL_DEMO_FAC_PW || 'Dypsem#Fac$2026!7c', dest: '/faculty' },
  { role: 'student_rich', email: 'student.cse.rich@dypsem.attainly.demo', password: process.env.LOCAL_DEMO_STU_PW || 'Dypsem#StuRich$2026!2d', dest: '/student' },
  { role: 'student_empty', email: 'student.cse.empty@dypsem.attainly.demo', password: process.env.LOCAL_DEMO_STU_EMPTY_PW || 'Dypsem#StuEmpty$2026!5e', dest: '/student' },
]

const workflowRows = []
const sessionRows = []
const multiTabResults = {}
const retentionFindings = {}
let failed = 0

function rec(id, scenario, expected, observed, ok, ms) {
  if (!ok) failed++
  workflowRows.push({ id, scenario, expected, observed, status: ok ? 'PASS' : 'FAIL', ms: Math.round(ms) })
  console.log(`[${id}] ${ok ? 'PASS' : 'FAIL'} (${Math.round(ms)}ms) ${scenario} | obs=${observed}`)
}

async function login(page, email, pw) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' })
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(pw)
  await page.locator('button[type="submit"]').click()
}

async function main() {
  const pool = new Pool({ connectionString: DB_URL, max: 3 })
  const browser = await chromium.launch()

  try {
    // 1. A04: All 5 synthetic accounts login + DB session creation + logout + DB revocation + reload/Back check
    for (const acc of ACCOUNTS) {
      const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } })
      const page = await ctx.newPage()
      const t0 = performance.now()
      await login(page, acc.email, acc.password)
      await page.waitForFunction(() => !window.location.pathname.startsWith('/login'), { timeout: 20000 })
      await page.waitForLoadState('networkidle')
      const landed = new URL(page.url()).pathname
      const uRow = (await pool.query(`SELECT id, institution_id FROM "User" WHERE email = $1 LIMIT 1`, [acc.email])).rows[0]
      const sRow = (
        await pool.query(
          `SELECT id, "revokedAt" FROM "AuthSession" WHERE institution_id = $1 AND "userId" = $2 ORDER BY "issuedAt" DESC LIMIT 1`,
          [uRow.institution_id, uRow.id],
        )
      ).rows[0]
      const ok = landed === acc.dest && Boolean(sRow && !sRow.revokedAt)
      rec(`A04-LOGIN-${acc.role}`, `${acc.role} login`, acc.dest, `path=${landed},activeSess=${Boolean(sRow && !sRow.revokedAt)}`, ok, performance.now() - t0)

      // Logout via API (same path as UI logout button) & verify DB revocation + Back block
      const loRes = await page.evaluate(async () => {
        const r = await fetch('/api/auth/logout', { method: 'POST' })
        return r.status
      })
      const afterLo = (await pool.query(`SELECT "revokedAt" FROM "AuthSession" WHERE id = $1`, [sRow.id])).rows[0]
      sessionRows.push({
        role: acc.role,
        sessionSuffix: `***${sRow.id.slice(-6)}`,
        logoutHttp: loRes,
        revokedInDb: Boolean(afterLo?.revokedAt),
      })
      rec(`A04-LOGOUT-${acc.role}`, `${acc.role} logout revokes DB session`, 'http=200,revoked=true', `http=${loRes},revoked=${Boolean(afterLo?.revokedAt)}`, loRes === 200 && Boolean(afterLo?.revokedAt), 0)

      // Protected route reload after logout must redirect to /login
      await page.goto(`${BASE_URL}${acc.dest}`, { waitUntil: 'networkidle' })
      rec(`A04-PROTECTED-${acc.role}`, `${acc.role} protected route blocked after logout`, '/login', new URL(page.url()).pathname, new URL(page.url()).pathname === '/login', 0)

      // A05: Credential retention check on clean reopened /login page
      if (acc.role === 'admin') {
        const ret = await page.evaluate(async () => {
          const emailVal = document.querySelector('#email')?.value ?? ''
          const pwVal = document.querySelector('#password')?.value ?? ''
          const lsKeys = Object.keys(localStorage)
          const ssKeys = Object.keys(sessionStorage)
          const cacheNames = 'caches' in window ? await caches.keys() : []
          const idbList = 'indexedDB' in window && indexedDB.databases ? await indexedDB.databases() : []
          return {
            emailValEmpty: emailVal === '',
            pwValEmpty: pwVal === '',
            localStorageHasPassword: lsKeys.some((k) => /pass|token|secret/i.test(k)),
            sessionStorageHasPassword: ssKeys.some((k) => /pass|token|secret/i.test(k)),
            cacheCount: cacheNames.length,
            indexedDbNames: idbList.map((d) => d.name),
          }
        })
        Object.assign(retentionFindings, ret)
        rec('A05-RETENTION', 'Clean /login has no app-retained credentials', 'empty fields,no secrets', JSON.stringify(ret), ret.emailValEmpty && ret.pwValEmpty && !ret.localStorageHasPassword && !ret.sessionStorageHasPassword, 0)
      }

      await ctx.close()
    }

    // 2. A04 negative checks: wrong password, invalid email, disabled synthetic user
    const negCtx = await browser.newContext({ viewport: { width: 1366, height: 768 } })
    const negPage = await negCtx.newPage()
    for (const [id, email, pw] of [
      ['A04-NEG-WRONGPW', ACCOUNTS[0].email, 'DefinitelyWrong#999!'],
      ['A04-NEG-INVALID', 'nonexistent.user@dypsem.attainly.demo', 'SomePass#123!'],
    ]) {
      const t0 = performance.now()
      await login(negPage, email, pw)
      await negPage.locator('[role="alert"]').waitFor({ timeout: 10000 })
      const stayedOnLogin = new URL(negPage.url()).pathname === '/login'
      rec(id, `Deny ${id}`, 'alert on /login', `path=${new URL(negPage.url()).pathname}`, stayedOnLogin, performance.now() - t0)
    }

    // Disabled synthetic account denial
    const disabledRow = (await pool.query(`SELECT email FROM "User" WHERE "isActive" = false AND "email" LIKE '%@dypsem.attainly.demo' LIMIT 1`)).rows[0]
    if (disabledRow) {
      const t0 = performance.now()
      await login(negPage, disabledRow.email, 'AnyPassword#123!')
      await negPage.locator('[role="alert"]').waitFor({ timeout: 10000 })
      rec('A04-NEG-DISABLED', 'Deny disabled synthetic user', 'alert on /login', `path=${new URL(negPage.url()).pathname}`, new URL(negPage.url()).pathname === '/login', performance.now() - t0)
    }
    await negCtx.close()

    // 3. A03 Multi-tab logout synchronization
    const mtCtx = await browser.newContext({ viewport: { width: 1366, height: 768 } })
    const tab1 = await mtCtx.newPage()
    const tab2 = await mtCtx.newPage()
    await login(tab1, ACCOUNTS[2].email, ACCOUNTS[2].password)
    await tab1.waitForFunction(() => !window.location.pathname.startsWith('/login'), { timeout: 20000 })
    await tab2.goto(`${BASE_URL}/faculty`, { waitUntil: 'networkidle' })
    await tab2.evaluate(() => fetch('/api/auth/logout', { method: 'POST' }))
    await tab1.reload({ waitUntil: 'networkidle' })
    const tab1After = new URL(tab1.url()).pathname
    multiTabResults.logoutPropagatedToTab1 = tab1After === '/login'
    rec('A03-MULTITAB-LOGOUT', 'Logout in tab2 invalidates tab1', '/login', tab1After, tab1After === '/login', 0)
    await mtCtx.close()
  } finally {
    await browser.close()
    await pool.end()
    const toCsv = (rows) => {
      if (!rows.length) return ''
      const keys = Object.keys(rows[0])
      return [keys.join(','), ...rows.map((r) => keys.map((k) => JSON.stringify(r[k] ?? '')).join(','))].join('\n')
    }
    writeFileSync(`${OUT_DIR}/Attainly-13D8E1B4A-auth-workflow.csv`, toCsv(workflowRows))
    writeFileSync(`${OUT_DIR}/Attainly-13D8E1B4A-sessions.json`, JSON.stringify(sessionRows, null, 2))
    writeFileSync(`${OUT_DIR}/Attainly-13D8E1B4A-multitab.json`, JSON.stringify(multiTabResults, null, 2))
    writeFileSync(`${OUT_DIR}/Attainly-13D8E1B4A-credential-retention.json`, JSON.stringify(retentionFindings, null, 2))
    if (failed > 0) process.exit(1)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
