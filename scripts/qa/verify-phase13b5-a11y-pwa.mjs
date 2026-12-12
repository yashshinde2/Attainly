import { createRequire } from 'node:module'
import { mkdir, mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

import * as path from 'node:path'
const require = createRequire(path.join(process.cwd(), 'package.json'))
const { chromium } = require('playwright')

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:3137'

async function checkRoute(page, route, vp, zoomWorker) {
  await page.setViewportSize({ width: vp.w, height: vp.h })
  await page.emulateMedia({ colorScheme: vp.name === 'mobile' ? 'dark' : 'light' })
  const res = await page.goto(`${BASE_URL}${route}`, { waitUntil: 'networkidle' })
  assert.ok(res && res.status() < 400, `${route} returned ${res?.status()}`)
  await zoomWorker.evaluate(async ({ url, factor }) => {
    const [tab] = await chrome.tabs.query({ url })
    await chrome.tabs.setZoom(tab.id, factor)
    if (await chrome.tabs.getZoom(tab.id) !== factor) throw new Error('Tab zoom was not applied')
  }, { url: page.url(), factor: vp.zoom ? 2 : 1 })
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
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
  if (process.env.QA_SCREENSHOTS) {
    await mkdir(process.env.QA_SCREENSHOTS, { recursive: true })
    const filename = route.slice(1).replaceAll('/', '-') + '-' + vp.name + '.png'
    await page.screenshot({ path: path.join(process.env.QA_SCREENSHOTS, filename) })
  }
  return { route, vp: vp.name, ...metrics }
}

async function main() {
  const extension = await mkdtemp(path.join(tmpdir(), 'attainly-zoom-'))
  await writeFile(path.join(extension, 'manifest.json'), JSON.stringify({
    manifest_version: 3, name: 'Local QA zoom', version: '1.0', permissions: ['tabs'],
    background: { service_worker: 'worker.js' },
  }))
  await writeFile(path.join(extension, 'worker.js'), 'chrome.runtime.onInstalled.addListener(() => {})')
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true, viewport: { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  })
  const zoomWorker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
  const page = context.pages()[0] ?? await context.newPage()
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
  results.push(await checkRoute(page, '/login', { name: 'desktop', w: 1280, h: 800 }, zoomWorker))
  await page.keyboard.press('Tab')
  const activeTag = await page.evaluate(() => document.activeElement?.tagName ?? '')
  assert.ok(!['BODY', 'HTML', ''].includes(activeTag), 'Keyboard Tab should move focus')

  const roles = [
    ['admin', 'admin', process.env.QA_ADMIN_PASSWORD, ['/admin', '/admin/students', '/admin/reports']],
    ['faculty', 'faculty.cse.rich', process.env.QA_FACULTY_PASSWORD, ['/faculty', '/faculty/research']],
    ['student', 'student.cse.rich', process.env.QA_STUDENT_PASSWORD, ['/student', '/student/resume']],
  ]
  for (const [role, account, password, routes] of roles) {
    assert.ok(password, 'Supply fixture account passwords')
    await context.clearCookies()
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' })
    assert.equal(new URL(page.url()).origin, process.env.QA_FIXTURE_ORIGIN || 'http://127.0.0.1:3137')
    await page.getByLabel(/email/i).first().fill(account + '@dypsem.attainly.demo')
    await page.locator('input[type="password"]').fill(password)
    await Promise.all([
      page.waitForURL((url) => url.pathname.startsWith('/' + role)),
      page.click('button[type="submit"]'),
    ])
    for (const route of routes) {
      for (const vp of [{ name: 'desktop', w: 1280, h: 800 }, { name: 'mobile', w: 360, h: 800 }, { name: 'zoom', w: 1280, h: 800, zoom: true }]) {
        results.push(await checkRoute(page, route, vp, zoomWorker))
      }
    }
  }
  for (const row of results) {
    assert.ok(row.hasMain && row.overflowPx <= 1 && row.unlabeledButtons === 0, JSON.stringify(row))
  }
  assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`)
  console.log(JSON.stringify({ ok: true, manifestName: manifest.name, pageErrors: pageErrors.length, results }, null, 2))
  await context.close()
  await unlink(path.join(extension, 'manifest.json'))
  await unlink(path.join(extension, 'worker.js'))
  await rmdir(extension)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
