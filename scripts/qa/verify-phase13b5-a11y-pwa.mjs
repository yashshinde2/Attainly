import { createRequire } from 'node:module'
import assert from 'node:assert/strict'

import * as path from 'node:path'
const require = createRequire(path.join(process.cwd(), 'package.json'))
const { chromium } = require('playwright')

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:3137'

async function checkRoute(page, route, vp) {
  await page.setViewportSize({ width: vp.w, height: vp.h })
  const res = await page.goto(`${BASE_URL}${route}`, { waitUntil: 'networkidle' })
  assert.ok(res && res.status() < 400, `${route} returned ${res?.status()}`)
  const metrics = await page.evaluate(() => {
    const overflowPx = Math.max(0, document.documentElement.scrollWidth - window.innerWidth)
    const h1Count = document.querySelectorAll('h1').length
    const hasMain = Boolean(document.querySelector('main'))
    const unlabeledButtons = Array.from(document.querySelectorAll('button')).filter((b) => {
      const style = window.getComputedStyle(b)
      if (style.display === 'none' || style.visibility === 'hidden') return false
      const txt = (b.textContent || '').trim()
      const aria = (b.getAttribute('aria-label') || b.getAttribute('title') || '').trim()
      return !txt && !aria
    }).length
    return { overflowPx, h1Count, hasMain, unlabeledButtons }
  })
  return { route, vp: vp.name, ...metrics }
}

async function main() {
  const browser = await chromium.launch({ headless: true })
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const page = await context.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(e.message))

  // 1. Manifest & Service Worker
  const manifestRes = await page.request.get(`${BASE_URL}/manifest.webmanifest`)
  assert.equal(manifestRes.status(), 200)
  const manifest = await manifestRes.json()
  assert.equal(manifest.start_url, '/')
  const swRes = await page.request.get(`${BASE_URL}/sw.js`)
  assert.equal(swRes.status(), 200)

  // 2. Login page + keyboard Tab check
  const results = []
  results.push(await checkRoute(page, '/login', { name: 'desktop', w: 1280, h: 800 }))
  await page.keyboard.press('Tab')
  const activeTag = await page.evaluate(() => document.activeElement?.tagName ?? '')
  assert.ok(activeTag.length > 0, 'Keyboard Tab should move focus')

  await page.fill('input[type="email"], input[name="email"]', 'admin@dypsem.attainly.demo')
  await page.fill('input[type="password"], input[name="password"]', 'Dypsem#Admin$2026!9a')
  await Promise.all([
    page.waitForURL((u) => u.pathname.startsWith('/admin'), { timeout: 25000 }),
    page.click('button[type="submit"]'),
  ])
  await page.waitForLoadState('networkidle')

  for (const r of ['/admin', '/admin/students', '/admin/reports']) {
    results.push(await checkRoute(page, r, { name: 'desktop', w: 1280, h: 800 }))
    results.push(await checkRoute(page, r, { name: 'mobile', w: 390, h: 844 }))
  }

  // Switch to student
  await context.clearCookies()
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' })
  await page.fill('input[type="email"], input[name="email"]', 'student.cse.rich@dypsem.attainly.demo')
  await page.fill('input[type="password"], input[name="password"]', 'Dypsem#StuRich$2026!2d')
  await Promise.all([
    page.waitForURL((u) => u.pathname.startsWith('/student'), { timeout: 25000 }),
    page.click('button[type="submit"]'),
  ])
  await page.waitForLoadState('networkidle')
  for (const r of ['/student', '/student/resume']) {
    results.push(await checkRoute(page, r, { name: 'desktop', w: 1280, h: 800 }))
    results.push(await checkRoute(page, r, { name: 'mobile', w: 390, h: 844 }))
  }

  assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`)
  console.log(JSON.stringify({ ok: true, manifestName: manifest.name, pageErrors: pageErrors.length, results }, null, 2))
  await browser.close()
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
