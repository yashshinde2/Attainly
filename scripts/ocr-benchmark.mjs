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
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const CERT_DIR = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ROOT, 'cert')
const PUBLIC_OCR_DIR = path.join(ROOT, 'public', 'ocr', 'v1')
const OUT_JSON = path.join(ROOT, '.tmp-ocr-benchmark-summary.json')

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
  import { extractCertificationFromFile } from '/__bench/engine.js'
  window.__runOcr = async (enhanceScan = false) => {
    const input = document.getElementById('file-input')
    const file = input.files?.[0]
    if (!file) throw new Error('No file selected')
    const t0 = performance.now()
    const out = await extractCertificationFromFile({ file, language: 'eng', enhanceScan })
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
    return {
      method: out.document.method,
      confidence: typeof out.document.confidence === 'number' ? Math.round(out.document.confidence) : null,
      totalPages: out.document.totalPages,
      processedPages: out.document.processedPages,
      durationMs: Math.round(performance.now() - t0),
      warningCount: out.fields.warnings.length,
      fields: {
        name: summarize(f.name),
        issuer: summarize(f.issuer),
        credentialId: summarize(f.credentialId),
        credentialUrl: summarize(f.credentialUrl),
        issuedAt: summarize(f.issuedAt),
        expiresAt: summarize(f.expiresAt),
        duration: summarize(f.duration),
        skillsEarned: summarize(f.skillsEarned),
      },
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

    for (let i = 0; i < files.length; i += 1) {
      const filePath = files[i]
      const certId = `CERT-${String(i + 1).padStart(3, '0')}`
      const ext = path.extname(filePath).toLowerCase()
      const sizeKB = Math.round(fs.statSync(filePath).size / 1024)
      try {
        await page.setInputFiles('#file-input', filePath)
        const meta = await page.evaluate(() => window.__runOcr(false))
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
  const fieldNames = ['name', 'issuer', 'credentialId', 'credentialUrl', 'issuedAt', 'expiresAt', 'duration', 'skillsEarned']
  const fieldStats = Object.fromEntries(fieldNames.map((f) => [f, { present: 0, extracted: 0, needsReview: 0 }]))
  let emptyCount = 0
  let totalMs = 0

  for (const r of ok) {
    methods[r.method] = (methods[r.method] || 0) + 1
    totalMs += r.durationMs || 0
    let anyField = false
    for (const f of fieldNames) {
      const info = r.fields?.[f]
      if (info?.present) {
        anyField = true
        fieldStats[f].present += 1
        if (info.state === 'extracted') fieldStats[f].extracted += 1
        else if (info.state === 'needs-review') fieldStats[f].needsReview += 1
      }
    }
    if (!anyField) emptyCount += 1
  }

  const summary = {
    totalFiles: files.length,
    processedOk: ok.length,
    errors: results.length - ok.length,
    emptyExtractions: emptyCount,
    totalWallMs: Date.now() - startedAll,
    meanDurationMs: ok.length > 0 ? Math.round(totalMs / ok.length) : 0,
    methods,
    fieldStats,
  }

  fs.writeFileSync(OUT_JSON, JSON.stringify({ summary, results }, null, 2))
  console.log(JSON.stringify(summary, null, 2))
}

main().catch((err) => {
  console.error('BENCHMARK_FAILED', err)
  process.exit(1)
})
