import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'

const require = createRequire(resolve('d:/Attainly/package.json'))
const { chromium } = require('playwright')
const { Pool, types } = require('pg')

// A01: Parse PostgreSQL TIMESTAMP WITHOUT TIME ZONE (OID 1114) strictly as UTC regardless of host OS TZ
types.setTypeParser(1114, (val) => new Date(`${val.replace(' ', 'T')}Z`))

const BASE_URL = process.env.ATTAINLY_VERIFY_BASE_URL || 'http://127.0.0.1:3108'
const DB_URL = process.env.ATTAINLY_PG17_ADMIN_URL || 'postgresql://postgres:postgres@127.0.0.1:55435/attainly_13d'
const OUT_DIR = process.env.ATTAINLY_VERIFY_OUT_DIR || 'C:/Users/shind/.gemini/antigravity/brain/3b66edbd-4519-4e5a-a2d0-593f76adc0e7'

const appHost = new URL(BASE_URL).hostname
const dbHost = new URL(DB_URL).hostname
if (!['127.0.0.1', 'localhost'].includes(appHost) || !['127.0.0.1', 'localhost'].includes(dbHost)) {
  throw new Error('Refusing non-local verification target')
}

const CREDS = {
  idle: { email: 'admin@dypsem.attainly.demo', password: process.env.LOCAL_DEMO_ADMIN_PW || 'Dypsem#Admin$2026!9a' },
  stay: { email: 'faculty.cse.rich@dypsem.attainly.demo', password: process.env.LOCAL_DEMO_FAC_PW || 'Dypsem#Fac$2026!7c' },
}

const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
const maskId = (id) => (id ? `***${String(id).slice(-6)}` : 'none')

async function login(page, email, pw) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' })
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(pw)
  await page.locator('button[type="submit"]').click()
  await page.waitForFunction(() => !window.location.pathname.startsWith('/login'), { timeout: 25000 })
  await page.waitForLoadState('networkidle')
}

async function runIdle(browser, pool) {
  const rows = []
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } })
  const page = await ctx.newPage()
  const tStart = Date.now()
  await login(page, CREDS.idle.email, CREDS.idle.password)
  const uRow = (await pool.query(`SELECT id, institution_id FROM "User" WHERE email = $1 LIMIT 1`, [CREDS.idle.email])).rows[0]
  const sRow = (await pool.query(`SELECT id, "issuedAt", "lastActivityAt", "expiresAt" FROM "AuthSession" WHERE institution_id = $1 AND "userId" = $2 ORDER BY "issuedAt" DESC LIMIT 1`, [uRow.institution_id, uRow.id])).rows[0]
  rows.push({ scenario: 'A01_IDLE_15MIN', event: 'LOGIN', utc: new Date().toISOString(), elapsedSec: 0, sessionSuffix: maskId(sRow.id), issuedAtUtc: sRow.issuedAt.toISOString(), lastActivityAtUtc: sRow.lastActivityAt.toISOString(), expiresAtUtc: sRow.expiresAt.toISOString(), note: 'untouched' })

  let warned = false
  let loggedOut = false
  while (Date.now() - tStart < 16.5 * 60 * 1000) {
    await new Promise((r) => setTimeout(r, 5000))
    const elapsedSec = Math.round((Date.now() - tStart) / 1000)
    if (!warned && await page.evaluate(() => Boolean(document.querySelector('[role="alertdialog"], [role="dialog"]'))).catch(() => false)) {
      warned = true
      await page.screenshot({ path: `${OUT_DIR}/13d8e1b4a-idle-warning.png` }).catch(() => {})
      rows.push({ scenario: 'A01_IDLE_15MIN', event: 'WARNING', utc: new Date().toISOString(), elapsedSec, sessionSuffix: maskId(sRow.id), issuedAtUtc: '', lastActivityAtUtc: '', expiresAtUtc: '', note: 'warning displayed' })
    }
    if (page.url().includes('/login')) {
      loggedOut = true
      await page.screenshot({ path: `${OUT_DIR}/13d8e1b4a-idle-logout.png` }).catch(() => {})
      const http = await page.evaluate(async () => (await fetch('/api/auth/session-activity', { method: 'POST' })).status).catch(() => -1)
      rows.push({ scenario: 'A01_IDLE_15MIN', event: 'AUTO_LOGOUT', utc: new Date().toISOString(), elapsedSec, sessionSuffix: maskId(sRow.id), issuedAtUtc: sRow.issuedAt.toISOString(), lastActivityAtUtc: sRow.lastActivityAt.toISOString(), expiresAtUtc: sRow.expiresAt.toISOString(), note: `http=${http}` })
      break
    }
  }
  await ctx.close()
  return { warned, loggedOut, rows }
}

async function runStay(browser, pool) {
  const rows = []
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } })
  const page = await ctx.newPage()
  const tStart = Date.now()
  await login(page, CREDS.stay.email, CREDS.stay.password)
  const uRow = (await pool.query(`SELECT id, institution_id FROM "User" WHERE email = $1 LIMIT 1`, [CREDS.stay.email])).rows[0]
  const sRow = (await pool.query(`SELECT id, "issuedAt", "lastActivityAt", "expiresAt" FROM "AuthSession" WHERE institution_id = $1 AND "userId" = $2 ORDER BY "issuedAt" DESC LIMIT 1`, [uRow.institution_id, uRow.id])).rows[0]
  let renewed = false
  while (Date.now() - tStart < 15.5 * 60 * 1000) {
    await new Promise((r) => setTimeout(r, 5000))
    const btn = page.getByRole('button', { name: /stay signed in/i }).first()
    if (await btn.isVisible().catch(() => false)) {
      await btn.click()
      await page.waitForTimeout(1500)
      const after = (await pool.query(`SELECT "issuedAt", "lastActivityAt", "expiresAt" FROM "AuthSession" WHERE id = $1`, [sRow.id])).rows[0]
      renewed = after.lastActivityAt.getTime() > sRow.lastActivityAt.getTime() && after.issuedAt.getTime() === sRow.issuedAt.getTime() && after.expiresAt.getTime() === sRow.expiresAt.getTime()
      rows.push({ scenario: 'A02_STAY_SIGNED_IN', event: 'RENEWED', utc: new Date().toISOString(), elapsedSec: Math.round((Date.now() - tStart) / 1000), sessionSuffix: maskId(sRow.id), issuedAtUtc: after.issuedAt.toISOString(), lastActivityAtUtc: after.lastActivityAt.toISOString(), expiresAtUtc: after.expiresAt.toISOString(), note: `renewed=${renewed}` })
      break
    }
    if (page.url().includes('/login')) break
  }
  await ctx.close()
  return { renewed, rows }
}

async function main() {
  const pool = new Pool({ connectionString: DB_URL, max: 3 })
  const browser = await chromium.launch()
  try {
    const [a01, a02] = await Promise.all([runIdle(browser, pool), runStay(browser, pool)])
    const all = [...a01.rows, ...a02.rows]
    const keys = Object.keys(all[0] || {})
    writeFileSync(`${OUT_DIR}/Attainly-13D8E1B4A-idle-utc.csv`, [keys.join(','), ...all.map((r) => keys.map((k) => csvCell(r[k])).join(','))].join('\n'))
    if (!a01.warned || !a01.loggedOut || !a02.renewed) process.exit(1)
  } finally {
    await browser.close()
    await pool.end()
  }
}

main().catch((err) => { console.error(err); process.exit(1) })
