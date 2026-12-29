/**
 * Standalone Local OCR Benchmark Harness (Sprint 9.2)
 *
 * Runs the EXACT production browser extraction modules (pdfjs-dist, Tesseract.js,
 * adaptive image enhancement, and deterministic field extractor) inside headless
 * Chromium with self-hosted assets from public/ocr/v1/.
 *
 * Guarantees:
 * - Zero login / authentication required
 * - Zero PostgreSQL / database required
 * - Zero document uploads / Blob storage
 * - Zero external network requests (strictly aborted)
 * - Strictly anonymized aggregate output (never prints text, names, IDs, or URLs)
 *
 * Usage:
 *   node scripts/ocr-benchmark.mjs [certDir]
 */

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const CERT_DIR = process.argv[2] && !process.argv[2].startsWith('--')
  ? path.resolve(process.argv[2])
  : path.join(ROOT, 'cert')
const ENHANCE_SCAN = process.argv.includes('--enhance')
const MODE_ARG_INDEX = process.argv.indexOf('--mode')
const BENCH_MODE = MODE_ARG_INDEX >= 0 && process.argv[MODE_ARG_INDEX + 1] === 'achievement'
  ? 'achievement'
  : 'certification'
const GT_ARG_INDEX = process.argv.indexOf('--ground-truth')
const GT_FILE = GT_ARG_INDEX >= 0 && process.argv[GT_ARG_INDEX + 1]
  ? path.resolve(process.argv[GT_ARG_INDEX + 1])
  : null
const PUBLIC_OCR_DIR = path.join(ROOT, 'public', 'ocr', 'v1')
const OUT_JSON = path.join(
  ROOT,
  `.tmp-ocr-bench-${BENCH_MODE}-${ENHANCE_SCAN ? 'enhanced' : 'standard'}.json`,
)

const DEFAULT_BENCH_CATEGORIES = [
  { code: 'HACKATHON', name: 'Hackathon', subcategories: ['Software Hackathon', 'Hardware Hackathon'], isActive: true, sortOrder: 10 },
  { code: 'TECHNICAL', name: 'Technical', subcategories: ['Coding Competition', 'Robotics', 'Workshop'], isActive: true, sortOrder: 20 },
  { code: 'RESEARCH', name: 'Research & Innovation', subcategories: ['Paper Presentation'], isActive: true, sortOrder: 30 },
  { code: 'ACADEMIC', name: 'Academic', subcategories: ['Quiz'], isActive: true, sortOrder: 40 },
  { code: 'SPORTS', name: 'Sports', subcategories: ['Cricket', 'Football'], isActive: true, sortOrder: 50 },
  { code: 'CULTURAL', name: 'Cultural', subcategories: ['Dance', 'Singing'], isActive: true, sortOrder: 60 },
  { code: 'ENTREPRENEURSHIP', name: 'Entrepreneurship', subcategories: ['Pitch Competition'], isActive: true, sortOrder: 70 },
  { code: 'SOCIAL_SERVICE', name: 'Social Service', subcategories: ['NSS'], isActive: true, sortOrder: 80 },
]

const require = createRequire(path.join(ROOT, 'package.json'))
const { chromium } = require('playwright')

// Locate esbuild already installed via pnpm (zero extra dependencies)
const pnpmDir = path.join(ROOT, 'node_modules', '.pnpm')
const esbuildPkg = fs.readdirSync(pnpmDir).find((d) => d.startsWith('esbuild@'))
if (!esbuildPkg) {
  throw new Error('esbuild not found in node_modules/.pnpm')
}
const esbuild = require(path.join(pnpmDir, esbuildPkg, 'node_modules', 'esbuild'))

const MIME_BY_EXT = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.gz': 'application/gzip',
  '.json': 'application/json; charset=utf-8',
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
}

function hashFileId(filePath) {
  const buf = fs.readFileSync(filePath)
  const hex = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12)
  return `DOC-${hex}`
}

function normalizeForField(field, value) {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  if (field === 'credentialId') return raw // Preserve exact capitalization & characters
  if (field === 'credentialUrl') return raw.replace(/[.,;)]+$/, '') // Preserve case-sensitive path/query
  if (field === 'issuedAt' || field === 'expiresAt') return raw
  return raw.toLowerCase().replace(/\s+/g, ' ')
}

function collectFiles(dir) {
  if (!fs.existsSync(dir)) return []
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...collectFiles(full))
    else if (/\.(pdf|jpe?g|png|webp)$/i.test(entry.name)) out.push(full)
  }
  return out.sort()
}

async function bundleEngine() {
  const result = await esbuild.build({
    entryPoints: [path.join(ROOT, 'lib', 'document-extraction', 'document-processor.ts')],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: ['es2022'],
    write: false,
    logLevel: 'silent',
    alias: {
      '@': ROOT,
    },
  })
  return result.outputFiles[0].contents
}

async function startServer(bundleBytes) {
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>Attainly Standalone OCR Benchmark</title></head>
<body>
<input id="file-input" type="file" accept=".pdf,image/jpeg,image/png,image/webp" />
<script type="module">
  import { extractCertificationFromFile, extractAchievementFromFile } from '/__bench/engine.js'
  const BENCH_MODE = ${JSON.stringify(BENCH_MODE)}
  const BENCH_CATEGORIES = ${JSON.stringify(DEFAULT_BENCH_CATEGORIES)}
  window.__runOcr = async (enhanceScan = false) => {
    const input = document.getElementById('file-input')
    const file = input.files?.[0]
    if (!file) throw new Error('No file selected')
    const t0 = performance.now()
    const out = BENCH_MODE === 'achievement'
      ? await extractAchievementFromFile({ file, language: 'eng', enhanceScan, categories: BENCH_CATEGORIES })
      : await extractCertificationFromFile({ file, language: 'eng', enhanceScan })
    const f = out.fields
    const summarize = (cand) => {
      if (!cand) return { present: false, state: 'missing' }
      const val = Array.isArray(cand.value) ? cand.value.join(', ') : String(cand.value ?? '')
      return {
        present: val.trim().length > 0,
        state: cand.state,
        source: cand.source,
        length: val.trim().length,
        hasRegion: Boolean(cand.region),
      }
    }
    const fields = BENCH_MODE === 'achievement'
      ? {
          title: summarize(f.title),
          categoryCode: summarize(f.categoryCode),
          subcategory: summarize(f.subcategory),
          organizer: summarize(f.organizer),
          awardedAt: summarize(f.awardedAt),
          status: summarize(f.status),
          participationLevel: summarize(f.participationLevel),
          teamType: summarize(f.teamType),
          teamName: summarize(f.teamName),
          result: summarize(f.result),
        }
      : {
          name: summarize(f.name),
          issuer: summarize(f.issuer),
          credentialId: summarize(f.credentialId),
          credentialUrl: summarize(f.credentialUrl),
          issuedAt: summarize(f.issuedAt),
          expiresAt: summarize(f.expiresAt),
          duration: summarize(f.duration),
          skillsEarned: summarize(f.skillsEarned),
        }
    return {
      method: out.document.method,
      confidence: typeof out.document.confidence === 'number' ? Math.round(out.document.confidence) : null,
      totalPages: out.document.totalPages,
      processedPages: out.document.processedPages,
      durationMs: Math.round(performance.now() - t0),
      jsHeapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null,
      warningCount: out.fields.warnings.length,
      rawValues: window.__includeValues ? Object.fromEntries(
        Object.keys(fields).map((k) => {
          const v = f[k]?.value
          return [k, Array.isArray(v) ? v.join(', ') : String(v ?? '')]
        })
      ) : undefined,
      fields,
    }
  }
  window.__benchReady = true
</script>
</body></html>`

  const server = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0]
    if (reqPath === '/' || reqPath === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(html)
      return
    }
    if (reqPath === '/__bench/engine.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' })
      res.end(bundleBytes)
      return
    }
    if (reqPath.startsWith('/ocr/v1/')) {
      const rel = reqPath.slice('/ocr/v1/'.length)
      const safePath = path.resolve(PUBLIC_OCR_DIR, rel)
      if (!safePath.startsWith(PUBLIC_OCR_DIR) || !fs.existsSync(safePath)) {
        res.writeHead(404)
        res.end('Not found')
        return
      }
      const ext = path.extname(safePath).toLowerCase()
      res.writeHead(200, { 'Content-Type': MIME_BY_EXT[ext] || 'application/octet-stream' })
      fs.createReadStream(safePath).pipe(res)
      return
    }
    res.writeHead(404)
    res.end('Not found')
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  return { server, url: `http://127.0.0.1:${addr.port}` }
}

async function main() {
  const files = collectFiles(CERT_DIR)
  if (files.length === 0) {
    console.log(`No supported certificates found in ${CERT_DIR}`)
    return
  }

  const bundleBytes = await bundleEngine()
  const { server, url } = await startServer(bundleBytes)
  const browser = await chromium.launch({ headless: true })

  const results = []
  const startedAll = Date.now()

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const page = await context.newPage()

    // Block ALL external network traffic
    await page.route('**/*', (route) => {
      const reqUrl = route.request().url()
      if (reqUrl.startsWith(url) || reqUrl.startsWith('blob:') || reqUrl.startsWith('data:')) {
        return route.continue()
      }
      return route.abort()
    })

    await page.goto(url, { waitUntil: 'networkidle' })
    await page.waitForFunction(() => window.__benchReady === true, { timeout: 15000 })
    if (GT_FILE) {
      await page.evaluate(() => { window.__includeValues = true })
    }

    for (let i = 0; i < files.length; i += 1) {
      const filePath = files[i]
      const certId = hashFileId(filePath)
      const ext = path.extname(filePath).toLowerCase()
      const sizeKB = Math.round(fs.statSync(filePath).size / 1024)
      try {
        await page.setInputFiles('#file-input', filePath)
        const meta = await page.evaluate((enh) => window.__runOcr(enh), ENHANCE_SCAN)
        results.push({ certId, ext, sizeKB, status: 'ok', ...meta })
      } catch (err) {
        results.push({
          certId,
          ext,
          sizeKB,
          status: 'error',
          error: err instanceof Error ? err.message.slice(0, 120) : 'error',
          durationMs: 0,
          fields: {},
        })
      }
    }
  } finally {
    await browser.close()
    await new Promise((resolve) => server.close(resolve))
  }

  const ok = results.filter((r) => r.status === 'ok')
  const methods = {}
  const fieldNames = BENCH_MODE === 'achievement'
    ? ['title', 'categoryCode', 'subcategory', 'organizer', 'awardedAt', 'status', 'participationLevel', 'teamType', 'teamName', 'result']
    : ['name', 'issuer', 'credentialId', 'credentialUrl', 'issuedAt', 'expiresAt', 'duration', 'skillsEarned']
  const fieldStats = Object.fromEntries(fieldNames.map((f) => [f, { present: 0, extracted: 0, needsReview: 0, sources: {} }]))
  let emptyCount = 0
  let totalMs = 0
  let maxHeapMB = 0

  for (const r of ok) {
    methods[r.method] = (methods[r.method] || 0) + 1
    totalMs += r.durationMs || 0
    if (typeof r.jsHeapMB === 'number' && r.jsHeapMB > maxHeapMB) maxHeapMB = r.jsHeapMB
    let anyField = false
    for (const f of fieldNames) {
      const info = r.fields?.[f]
      if (info?.present) {
        anyField = true
        fieldStats[f].present += 1
        if (info.state === 'extracted') fieldStats[f].extracted += 1
        else if (info.state === 'needs-review') fieldStats[f].needsReview += 1
        const srcKey = `${info.source || 'unknown'}:${info.state}`
        fieldStats[f].sources[srcKey] = (fieldStats[f].sources[srcKey] || 0) + 1
      }
    }
    if (!anyField) emptyCount += 1
  }

  let groundTruthReport = null
  if (GT_FILE && fs.existsSync(GT_FILE)) {
    const gt = JSON.parse(fs.readFileSync(GT_FILE, 'utf8'))
    const gtStats = Object.fromEntries(fieldNames.map((f) => [f, {
      correctAuto: 0,
      incorrectAuto: 0,
      correctReview: 0,
      incorrectReview: 0,
      fpAutoAbsent: 0,
      fpReviewAbsent: 0,
      missing: 0,
      absent: 0,
      unannotated: 0,
      processingFailed: 0,
      precision: null,
      recall: null,
      f1: null,
      exactMatchAccuracy: null,
      autoFillAccuracy: null,
    }]))
    let evaluatedDocs = 0
    for (const r of results) {
      const expected = gt[r.certId]
      if (!expected) continue
      evaluatedDocs += 1
      for (const f of fieldNames) {
        if (!Object.prototype.hasOwnProperty.call(expected, f)) {
          gtStats[f].unannotated += 1
          continue
        }
        const expVal = normalizeForField(f, expected[f])
        if (r.status !== 'ok') {
          if (expVal) gtStats[f].processingFailed += 1
          else gtStats[f].absent += 1
          continue
        }
        const predVal = normalizeForField(f, r.rawValues?.[f])
        const state = r.fields?.[f]?.state || 'missing'
        if (!expVal) {
          gtStats[f].absent += 1
          if (predVal) {
            if (state === 'extracted') gtStats[f].fpAutoAbsent += 1
            else gtStats[f].fpReviewAbsent += 1
          }
          continue
        }
        if (!predVal) {
          gtStats[f].missing += 1
          continue
        }
        const exact = predVal === expVal
        if (state === 'extracted') {
          if (exact) gtStats[f].correctAuto += 1
          else gtStats[f].incorrectAuto += 1
        } else {
          if (exact) gtStats[f].correctReview += 1
          else gtStats[f].incorrectReview += 1
        }
      }
    }
    for (const f of fieldNames) {
      const s = gtStats[f]
      const tp = s.correctAuto + s.correctReview
      // An incorrect prediction for a present single-value field counts as BOTH FP and FN for exact-match P/R
      const fp = s.incorrectAuto + s.incorrectReview + s.fpAutoAbsent + s.fpReviewAbsent
      const fn = s.missing + s.processingFailed + s.incorrectAuto + s.incorrectReview
      const totalExpected = tp + fn
      const autoTotal = s.correctAuto + s.incorrectAuto + s.fpAutoAbsent
      s.precision = tp + fp > 0 ? Number((tp / (tp + fp)).toFixed(4)) : null
      s.recall = tp + fn > 0 ? Number((tp / (tp + fn)).toFixed(4)) : null
      s.f1 = s.precision !== null && s.recall !== null && s.precision + s.recall > 0
        ? Number(((2 * s.precision * s.recall) / (s.precision + s.recall)).toFixed(4))
        : null
      s.exactMatchAccuracy = totalExpected > 0 ? Number((tp / totalExpected).toFixed(4)) : null
      s.autoFillAccuracy = autoTotal > 0 ? Number((s.correctAuto / autoTotal).toFixed(4)) : null
    }
    groundTruthReport = { evaluatedDocs, gtStats }
  }

  const summary = {
    benchMode: BENCH_MODE,
    mode: ENHANCE_SCAN ? 'enhanced' : 'standard',
    totalFiles: files.length,
    processedOk: ok.length,
    errors: results.length - ok.length,
    emptyExtractions: emptyCount,
    totalWallMs: Date.now() - startedAll,
    meanDurationMs: ok.length > 0 ? Math.round(totalMs / ok.length) : 0,
    maxJsHeapMB: maxHeapMB || null,
    methods,
    fieldStats,
    ...(groundTruthReport ? { groundTruthReport } : {}),
  }

  // Strip rawValues before persisting anything to disk
  const safeResults = results.map(({ rawValues: _ignored, ...rest }) => rest)
  fs.writeFileSync(OUT_JSON, JSON.stringify({ summary, results: safeResults }, null, 2))
  console.log(JSON.stringify(summary, null, 2))
}

main().catch((err) => {
  console.error('BENCHMARK_FAILED', err)
  process.exit(1)
})
