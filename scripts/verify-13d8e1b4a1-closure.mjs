import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'

const require = createRequire(resolve('d:/Attainly/package.json'))
const { chromium } = require('playwright')
const { Pool, types } = require('pg')

types.setTypeParser(1114, (val) => new Date(`${val.replace(' ', 'T')}Z`))

const BASE_URL = process.env.ATTAINLY_VERIFY_BASE_URL || 'http://127.0.0.1:3109'
const DB_URL = process.env.ATTAINLY_PG17_ADMIN_URL || 'postgresql://postgres:postgres@127.0.0.1:55435/attainly_13d'
const OUT_DIR = process.env.ATTAINLY_VERIFY_OUT_DIR || 'C:/Users/shind/.gemini/antigravity/brain/3b66edbd-4519-4e5a-a2d0-593f76adc0e7'

const appHost = new URL(BASE_URL).hostname
const dbHost = new URL(DB_URL).hostname
if (!['127.0.0.1', 'localhost'].includes(appHost) || !['127.0.0.1', 'localhost'].includes(dbHost)) {
  throw new Error('Refusing non-local verification target')
}

const CREDS = {
  admin: { email: 'admin@dypsem.attainly.demo', password: process.env.LOCAL_DEMO_ADMIN_PW || 'Dypsem#Admin$2026!9a' },
  stuRich: { email: 'student.cse.rich@dypsem.attainly.demo', password: process.env.LOCAL_DEMO_STU_PW || 'Dypsem#StuRich$2026!2d' },
  stuEmpty: { email: 'student.cse.empty@dypsem.attainly.demo', password: process.env.LOCAL_DEMO_STU_EMPTY_PW || 'Dypsem#StuEmpty$2026!5e' },
}

const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
const results = []
let failed = 0

function record(id, expected, observed, ok, ms = 0) {
  if (!ok) failed++
  results.push({ id, expected, observed, status: ok ? 'PASS' : 'FAIL', ms: Math.round(ms) })
  console.log(`[${id}] ${ok ? 'PASS' : 'FAIL'} (${Math.round(ms)}ms) obs=${observed}`)
}

async function login(page, email, pw) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' })
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(pw)
  await page.locator('button[type="submit"]').click()
  await page.waitForFunction(() => !window.location.pathname.startsWith('/login'), { timeout: 25000 })
  await page.waitForLoadState('networkidle')
}

async function clickSignOut(page) {
  const acctBtn = page.getByRole('button', { name: 'Account menu' }).first()
  if (await acctBtn.isVisible().catch(() => false)) {
    await acctBtn.click()
    await page.getByRole('menuitem', { name: /sign out/i }).first().click()
    return true
  }
  const direct = page.getByRole('button', { name: /sign out|log out/i }).first()
  if (await direct.isVisible().catch(() => false)) {
    await direct.click()
    return true
  }
  return false
}

async function main() {
  const pool = new Pool({ connectionString: DB_URL, max: 3 })
  const browser = await chromium.launch()

  try {
    // A02: Immediate cross-tab UI logout WITHOUT reloading Tab 1
    const ctx2 = await browser.newContext({ viewport: { width: 1366, height: 768 } })
    const tab1 = await ctx2.newPage()
    const tab2 = await ctx2.newPage()
    await login(tab1, CREDS.admin.email, CREDS.admin.password)
    await tab2.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' })
    const adminRow = (await pool.query(`SELECT id, institution_id FROM "User" WHERE email = $1 LIMIT 1`, [CREDS.admin.email])).rows[0]
    const sRow = (await pool.query(`SELECT id FROM "AuthSession" WHERE institution_id = $1 AND "userId" = $2 ORDER BY "issuedAt" DESC LIMIT 1`, [adminRow.institution_id, adminRow.id])).rows[0]

    const t0 = Date.now()
    const clicked = await clickSignOut(tab2)
    // DO NOT reload or interact with Tab 1 — wait for BroadcastChannel/storage auto-redirect or concealment
    let tab1Left = false
    try {
      await tab1.waitForFunction(
        () => window.location.pathname.startsWith('/login') || /signing out|signed out/i.test(document.body?.innerText || ''),
        { timeout: 10000 },
      )
      tab1Left = true
    } catch {
      tab1Left = false
    }
    const propMs = Date.now() - t0
    await tab2.waitForTimeout(500)
    const dbRevoked = (await pool.query(`SELECT "revokedAt" FROM "AuthSession" WHERE id = $1`, [sRow.id])).rows[0]
    await tab1.goBack().catch(() => {})
    await tab1.waitForTimeout(500)
    const backBlocked = tab1.url().includes('/login')
    record('A02-IMMEDIATE-CROSSTAB', 'Tab1 auto-locks/redirects without reload', `clicked=${clicked},tab1AutoLocked=${tab1Left},dbRevoked=${Boolean(dbRevoked?.revokedAt)},backBlocked=${backBlocked}`, clicked && tab1Left && Boolean(dbRevoked?.revokedAt) && backBlocked, propMs)
    await ctx2.close()

    // A03: Account-switch isolation (Student Rich -> logout -> Student Empty)
    const ctx3 = await browser.newContext({ viewport: { width: 1366, height: 768 } })
    const pA = await ctx3.newPage()
    const pB = await ctx3.newPage()
    await login(pA, CREDS.stuRich.email, CREDS.stuRich.password)
    await pB.goto(`${BASE_URL}/student`, { waitUntil: 'networkidle' })
    await pB.evaluate(() => fetch('/api/auth/logout', { method: 'POST' }))
    await login(pB, CREDS.stuEmpty.email, CREDS.stuEmpty.password)
    const emptyUser = (await pool.query(`SELECT id, institution_id, "firstName", "lastName" FROM "User" WHERE email = $1 LIMIT 1`, [CREDS.stuEmpty.email])).rows[0]
    const emptySess = (await pool.query(`SELECT id FROM "AuthSession" WHERE institution_id = $1 AND "userId" = $2 ORDER BY "issuedAt" DESC LIMIT 1`, [emptyUser.institution_id, emptyUser.id])).rows[0]
    const emptyExists = Boolean(emptySess?.id)
    const emptyStillValid = emptyExists
      ? (await pool.query(`SELECT "revokedAt" FROM "AuthSession" WHERE id = $1`, [emptySess.id])).rows[0]
      : null
    const emptyProfileOnB = await pB.evaluate(
      (name) => document.body.innerText.includes(name),
      emptyUser.firstName,
    )
    // Reload stale Student A tab — must NOT show Student Rich or revoke Student Empty!
    await pA.reload({ waitUntil: 'networkidle' })
    const noRichLeak = !(await pA.evaluate(() => document.body.innerText.includes('student.cse.rich')))
    record(
      'A03-ACCOUNT-SWITCH',
      'New session active, new profile shown, no stale leak',
      `emptyExists=${emptyExists},emptyActive=${Boolean(emptyStillValid && !emptyStillValid.revokedAt)},newNameShown=${emptyProfileOnB},noRichLeak=${noRichLeak}`,
      emptyExists && Boolean(emptyStillValid && !emptyStillValid.revokedAt) && emptyProfileOnB && noRichLeak,
    )
    await ctx3.close()

    // A04: Offline logout HTTP 503 + concealment + Retry recovery
    const ctx4 = await browser.newContext({ viewport: { width: 1366, height: 768 } })
    const p4 = await ctx4.newPage()
    await login(p4, CREDS.admin.email, CREDS.admin.password)
    const s4 = (await pool.query(`SELECT id FROM "AuthSession" WHERE institution_id = $1 AND "userId" = $2 ORDER BY "issuedAt" DESC LIMIT 1`, [adminRow.institution_id, adminRow.id])).rows[0]
    let failNext = true
    await p4.route('**/api/auth/logout', async (route) => {
      if (failNext) {
        failNext = false
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false }) })
      } else {
        await route.continue()
      }
    })
    await clickSignOut(p4)
    await p4.waitForTimeout(800)
    await p4.screenshot({ path: `${OUT_DIR}/13d8e1b4a1-offline-logout-503.png` })
    const retryBtn = p4.getByRole('button', { name: /retry/i }).first()
    const sawRetry = await retryBtn.isVisible().catch(() => false)
    if (sawRetry) {
      await retryBtn.click()
      await p4.waitForFunction(() => window.location.pathname.startsWith('/login'), { timeout: 10000 }).catch(() => {})
    }
    const afterRetryDb = (await pool.query(`SELECT "revokedAt" FROM "AuthSession" WHERE id = $1`, [s4.id])).rows[0]
    record('A04-OFFLINE-LOGOUT-503', '503 conceals UI, shows Retry, succeeds on retry', `sawRetry=${sawRetry},revoked=${Boolean(afterRetryDb?.revokedAt)}`, sawRetry && Boolean(afterRetryDb?.revokedAt))
    await ctx4.close()

    // A04b: Actual network disconnection during logout & recovery after reconnect
    const ctx4b = await browser.newContext({ viewport: { width: 1366, height: 768 } })
    const p4b = await ctx4b.newPage()
    await login(p4b, CREDS.admin.email, CREDS.admin.password)
    const s4b = (await pool.query(`SELECT id FROM "AuthSession" WHERE institution_id = $1 AND "userId" = $2 ORDER BY "issuedAt" DESC LIMIT 1`, [adminRow.institution_id, adminRow.id])).rows[0]
    await ctx4b.setOffline(true)
    await clickSignOut(p4b)
    await p4b.waitForTimeout(700)
    const retry4b = p4b.getByRole('button', { name: /retry sign out/i }).first()
    const sawOfflineRetry = await retry4b.isVisible().catch(() => false)
    await ctx4b.setOffline(false)
    await p4b.waitForTimeout(300)
    if (sawOfflineRetry) {
      await retry4b.click({ timeout: 10000 }).catch(() => {})
      await p4b.waitForFunction(() => window.location.pathname.startsWith('/login'), { timeout: 10000 }).catch(() => {})
    }
    const afterReconnectDb = (await pool.query(`SELECT "revokedAt" FROM "AuthSession" WHERE id = $1`, [s4b.id])).rows[0]
    record('A04b-DISCONNECT-LOGOUT', 'Offline disconnect locks UI & recovers on reconnect', `sawRetry=${sawOfflineRetry},revoked=${Boolean(afterReconnectDb?.revokedAt)}`, sawOfflineRetry && Boolean(afterReconnectDb?.revokedAt))
    await ctx4b.close()

    // A05: Persistent temporary browser profile close & reopen plaintext credential scan (BOOLEANS ONLY)
    const tempDir = mkdtempSync(resolve(tmpdir(), 'attainly-cred-check-'))
    const secretPw = CREDS.admin.password
    let retention = {}
    try {
      const pCtx1 = await chromium.launchPersistentContext(tempDir, {
        headless: true,
        args: ['--disable-save-password-bubble'],
      })
      const pp1 = pCtx1.pages()[0] || await pCtx1.newPage()
      await login(pp1, CREDS.admin.email, secretPw)
      await clickSignOut(pp1)
      await pp1.waitForTimeout(800)
      await pCtx1.close()

      // Reopen SAME persistent browser profile
      const pCtx2 = await chromium.launchPersistentContext(tempDir, {
        headless: true,
        args: ['--disable-save-password-bubble'],
      })
      const pp2 = pCtx2.pages()[0] || await pCtx2.newPage()
      await pp2.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' })
      const cookies = await pCtx2.cookies()
      const cookieContainsPw = cookies.some((c) => c.value.includes(secretPw))
      const pageScan = await pp2.evaluate(async (needle) => {
        const emailVal = document.querySelector('#email')?.value ?? ''
        const pwVal = document.querySelector('#password')?.value ?? ''
        const lsHas = Object.entries(localStorage).some(([k, v]) => k.includes(needle) || v.includes(needle))
        const ssHas = Object.entries(sessionStorage).some(([k, v]) => k.includes(needle) || v.includes(needle))
        const urlHas = window.location.href.includes(needle)
        const histHas = JSON.stringify(window.history.state ?? '').includes(needle)
        let cacheHas = false
        if ('caches' in window) {
          for (const cname of await caches.keys()) {
            const c = await caches.open(cname)
            for (const req of await c.keys()) {
              const res = await c.match(req)
              if (res && (await res.clone().text().catch(() => '')).includes(needle)) cacheHas = true
            }
          }
        }
        let indexedDbHasPw = false
        if ('indexedDB' in window && indexedDB.databases) {
          for (const info of await indexedDB.databases()) {
            if (!info.name) continue
            try {
              const db = await new Promise((res, rej) => {
                const req = indexedDB.open(info.name)
                req.onsuccess = () => res(req.result)
                req.onerror = () => rej(req.error)
              })
              const stores = Array.from(db.objectStoreNames)
              for (const sName of stores) {
                const vals = await new Promise((res) => {
                  const tx = db.transaction(sName, 'readonly')
                  const req = tx.objectStore(sName).getAll()
                  req.onsuccess = () => res(req.result || [])
                  req.onerror = () => res([])
                })
                if (JSON.stringify(vals).includes(needle)) indexedDbHasPw = true
              }
              db.close()
            } catch {
              // ignore inaccessible browser-internal DB
            }
          }
        }
        return {
          emailEmptyAfterReopen: emailVal === '',
          passwordEmptyAfterReopen: pwVal === '',
          emailHasPw: emailVal.includes(needle),
          localStorageHasPw: lsHas,
          sessionStorageHasPw: ssHas,
          cacheStorageHasPw: cacheHas,
          indexedDbHasPw,
          urlHasPw: urlHas,
          historyStateHasPw: histHas,
        }
      }, secretPw)
      retention = { ...pageScan, cookieContainsPw }
      const clean =
        pageScan.emailEmptyAfterReopen &&
        pageScan.passwordEmptyAfterReopen &&
        !pageScan.localStorageHasPw &&
        !pageScan.sessionStorageHasPw &&
        !pageScan.cacheStorageHasPw &&
        !pageScan.indexedDbHasPw &&
        !pageScan.urlHasPw &&
        !pageScan.historyStateHasPw &&
        !cookieContainsPw
      record('A05-PERSISTENT-PROFILE', 'Zero plaintext password after close+reopen', JSON.stringify(retention), String(clean), clean)
      await pCtx2.close()
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }

    writeFileSync(`${OUT_DIR}/Attainly-13D8E1B4A1-credential-retention.json`, JSON.stringify(retention, null, 2))
  } finally {
    await browser.close()
    await pool.end()
    const keys = Object.keys(results[0] || {})
    writeFileSync(
      `${OUT_DIR}/Attainly-13D8E1B4A1-closure.csv`,
      [keys.join(','), ...results.map((r) => keys.map((k) => csvCell(r[k])).join(','))].join('\n'),
    )
    if (failed > 0) process.exit(1)
  }
}

main().catch((err) => { console.error(err); process.exit(1) })
