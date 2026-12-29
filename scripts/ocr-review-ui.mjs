/**
 * Temporary Local Blind OCR Ground-Truth Review Interface (Sprint 9.2.2)
 *
 * Strictly local (127.0.0.1 only). Zero PostgreSQL, zero auth, zero Blob,
 * zero external network requests. NEVER deployed publicly.
 *
 * Usage:
 *   node scripts/ocr-review-ui.mjs [certDir]
 *
 * Annotations are saved locally to gitignored:
 *   ocr.ground-truth.local.json
 */

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const CERT_DIR = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ROOT, 'cert')
const PUBLIC_OCR_DIR = path.join(ROOT, 'public', 'ocr', 'v1')
const GT_PATH = path.join(ROOT, 'ocr.ground-truth.local.json')

const require = createRequire(path.join(ROOT, 'package.json'))
const pnpmDir = path.join(ROOT, 'node_modules', '.pnpm')
const esbuildPkg = fs.readdirSync(pnpmDir).find((d) => d.startsWith('esbuild@'))
if (!esbuildPkg) throw new Error('esbuild not found in node_modules/.pnpm')
const esbuild = require(path.join(pnpmDir, esbuildPkg, 'node_modules', 'esbuild'))

const MIME_BY_EXT = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.gz': 'application/gzip',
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

const files = collectFiles(CERT_DIR).map((filePath) => {
  const hex = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex').slice(0, 12)
  return { id: `DOC-${hex}`, filePath, ext: path.extname(filePath).toLowerCase() }
})

const fileById = new Map(files.map((f) => [f.id, f]))

function readGroundTruth() {
  if (!fs.existsSync(GT_PATH)) return {}
  try { return JSON.parse(fs.readFileSync(GT_PATH, 'utf8')) } catch { return {} }
}

const bundle = (await esbuild.build({
  entryPoints: [path.join(ROOT, 'lib', 'document-extraction', 'document-processor.ts')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  write: false,
  logLevel: 'silent',
  alias: { '@': ROOT },
})).outputFiles[0].contents

const HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Attainly Local Blind OCR Review</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 0; background: #f4f6fb; color: #16203a; }
  header { display: flex; justify-content: space-between; align-items: center; padding: 10px 16px; background: #16203a; color: #fff; font-size: 13px; }
  main { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; padding: 12px; height: calc(100vh - 50px); box-sizing: border-box; }
  .pane { background: #fff; border: 1px solid #d9e0ee; border-radius: 10px; padding: 12px; overflow: auto; }
  iframe, img { width: 100%; height: calc(100% - 10px); object-fit: contain; border: 0; }
  .row { border-bottom: 1px solid #edf0f7; padding: 8px 0; }
  .row label { display: flex; justify-content: space-between; font-weight: 600; font-size: 12px; margin-bottom: 4px; }
  input { width: 100%; box-sizing: border-box; padding: 6px 8px; border: 1px solid #c9d2e4; border-radius: 6px; font-size: 12px; }
  .btns { display: flex; gap: 6px; margin-top: 6px; flex-wrap: wrap; }
  button { padding: 6px 10px; border-radius: 6px; border: 1px solid #c9d2e4; background: #fff; cursor: pointer; font-size: 12px; }
  button.primary { background: #1f4ed8; color: #fff; border-color: #1f4ed8; }
  .pred { margin-top: 4px; font-size: 11px; color: #475569; background: #f1f5f9; padding: 4px 6px; border-radius: 4px; }
  .hidden { display: none; }
</style>
</head>
<body>
<header>
  <div><strong id="doc-id">Loading…</strong> &nbsp;<span id="progress"></span></div>
  <div style="display:flex;gap:8px;align-items:center;">
    <button id="prev-btn">← Prev</button>
    <button id="next-btn">Next →</button>
    <button id="reveal-btn">Reveal OCR Predictions</button>
    <button id="save-btn" class="primary">Save Local GT</button>
  </div>
</header>
<main>
  <div class="pane" id="preview-pane"></div>
  <div class="pane">
    <p style="font-size:11px;color:#475569;margin-top:0;">Enter independent expected values <strong>before</strong> clicking Reveal OCR Predictions. Leave a field untouched to keep it unannotated; click Absent when the field is genuinely not on the certificate.</p>
    <div id="fields"></div>
  </div>
</main>
<script type="module">
  import { extractCertificationFromFile } from '/__bench/engine.js'
  const FIELDS = ['name', 'issuer', 'credentialId', 'credentialUrl', 'issuedAt', 'expiresAt', 'duration', 'skillsEarned']
  const list = await fetch('/api/files').then((r) => r.json())
  const gt = await fetch('/api/gt').then((r) => r.json())
  let idx = 0
  let revealed = false

  function render() {
    const item = list[idx]
    if (!item) { document.getElementById('doc-id').textContent = 'No certificates found'; return }
    document.getElementById('doc-id').textContent = item.id
    document.getElementById('progress').textContent = '(' + (idx + 1) + ' / ' + list.length + ')'
    const preview = document.getElementById('preview-pane')
    preview.innerHTML = item.ext === '.pdf'
      ? '<iframe src="/api/file/' + item.id + '"></iframe>'
      : '<img src="/api/file/' + item.id + '" alt="Certificate preview" />'
    const docGt = gt[item.id] || {}
    const container = document.getElementById('fields')
    container.innerHTML = ''
    for (const f of FIELDS) {
      const row = document.createElement('div')
      row.className = 'row'
      const val = Object.prototype.hasOwnProperty.call(docGt, f) ? (docGt[f] ?? '') : ''
      const status = Object.prototype.hasOwnProperty.call(docGt, f) ? (docGt[f] === null ? 'ABSENT' : 'ANNOTATED') : 'UNANNOTATED'
      row.innerHTML = '<label><span>' + f + '</span><span style="color:#64748b;font-weight:400">' + status + '</span></label>' +
        '<input data-field="' + f + '" value="' + String(val).replace(/"/g, '&quot;') + '" placeholder="Expected value..." />' +
        '<div class="btns"><button type="button" data-absent="' + f + '">Mark Absent</button><button type="button" data-clear="' + f + '">Clear (Unannotated)</button></div>' +
        '<div class="pred hidden" id="pred-' + f + '"></div>'
      container.appendChild(row)
    }
    container.querySelectorAll('input').forEach((inp) => {
      inp.oninput = () => {
        gt[item.id] = gt[item.id] || {}
        gt[item.id][inp.dataset.field] = inp.value
      }
    })
    container.querySelectorAll('[data-absent]').forEach((btn) => {
      btn.onclick = () => {
        gt[item.id] = gt[item.id] || {}
        gt[item.id][btn.dataset.absent] = null
        render()
      }
    })
    container.querySelectorAll('[data-clear]').forEach((btn) => {
      btn.onclick = () => {
        if (gt[item.id]) delete gt[item.id][btn.dataset.clear]
        render()
      }
    })
    revealed = false
  }

  document.getElementById('prev-btn').onclick = () => { if (idx > 0) { idx--; render() } }
  document.getElementById('next-btn').onclick = () => { if (idx < list.length - 1) { idx++; render() } }
  document.getElementById('save-btn').onclick = async () => {
    await fetch('/api/gt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(gt) })
    alert('Saved locally to ocr.ground-truth.local.json')
  }
  document.getElementById('reveal-btn').onclick = async () => {
    const item = list[idx]
    if (!item) return
    const blob = await fetch('/api/file/' + item.id).then((r) => r.blob())
    const file = new File([blob], item.id + item.ext, { type: blob.type })
    const out = await extractCertificationFromFile({ file, language: 'eng' })
    for (const f of FIELDS) {
      const el = document.getElementById('pred-' + f)
      const cand = out.fields[f]
      const val = cand ? (Array.isArray(cand.value) ? cand.value.join(', ') : String(cand.value ?? '')) : ''
      el.textContent = cand ? 'OCR [' + cand.state + ' · ' + cand.source + ']: ' + (val || '(empty)') : 'OCR: (not detected)'
      el.classList.remove('hidden')
    }
    revealed = true
  }
  render()
</script>
</body></html>`

const server = http.createServer((req, res) => {
  const reqPath = (req.url || '/').split('?')[0]
  if (reqPath === '/' || reqPath === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(HTML)
    return
  }
  if (reqPath === '/__bench/engine.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' })
    res.end(bundle)
    return
  }
  if (reqPath === '/api/files') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(files.map(({ id, ext }) => ({ id, ext }))))
    return
  }
  if (reqPath === '/api/gt' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(readGroundTruth()))
    return
  }
  if (reqPath === '/api/gt' && req.method === 'POST') {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      fs.writeFileSync(GT_PATH, Buffer.concat(chunks).toString('utf8'))
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: true }))
    })
    return
  }
  if (reqPath.startsWith('/api/file/')) {
    const id = reqPath.slice('/api/file/'.length)
    const entry = fileById.get(id)
    if (!entry) { res.writeHead(404); res.end('Not found'); return }
    res.writeHead(200, { 'Content-Type': MIME_BY_EXT[entry.ext] || 'application/octet-stream' })
    fs.createReadStream(entry.filePath).pipe(res)
    return
  }
  if (reqPath.startsWith('/ocr/v1/')) {
    const safePath = path.resolve(PUBLIC_OCR_DIR, reqPath.slice('/ocr/v1/'.length))
    if (!safePath.startsWith(PUBLIC_OCR_DIR) || !fs.existsSync(safePath)) { res.writeHead(404); res.end('Not found'); return }
    const ext = path.extname(safePath).toLowerCase()
    res.writeHead(200, { 'Content-Type': MIME_BY_EXT[ext] || 'application/octet-stream' })
    fs.createReadStream(safePath).pipe(res)
    return
  }
  res.writeHead(404)
  res.end('Not found')
})

server.listen(0, '127.0.0.1', () => {
  console.log(`Attainly Local Blind OCR Review UI running at http://127.0.0.1:${server.address().port}`)
  console.log(`Loaded ${files.length} local certificates (strictly local, zero uploads). Press Ctrl+C to stop.`)
})
