/**
 * Portable AI model verification and installation CLI for Attainly.
 *
 * Usage:
 *   pnpm models:verify [--json] [--fast]
 *   pnpm models:install [--only qwen35-4b|paddleocr-vl-1.8] [--import-from <dir>]
 *
 * - Reads ai-service/models.manifest.json (tracked, non-secret).
 * - Never loads model weights into RAM.
 * - Never commits or modifies existing valid models.
 * - Works offline when models already exist locally.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { resolveAiPaths } from './lib/platform.mjs'

const ROOT = process.cwd()
const args = process.argv.slice(2)
const MODE = args[0] === 'install' ? 'install' : 'verify'
const JSON_OUT = args.includes('--json')
const FAST = args.includes('--fast')
const onlyIdx = args.indexOf('--only')
const ONLY_ID = onlyIdx >= 0 ? args[onlyIdx + 1] : null
const importIdx = args.indexOf('--import-from')
const IMPORT_FROM = importIdx >= 0 ? args[importIdx + 1] : null

const paths = resolveAiPaths(ROOT)

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = fs.createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
    stream.on('error', reject)
  })
}

function modelDirFor(entry) {
  if (entry.id === 'qwen35-4b') return paths.llmModelDir
  if (entry.id === 'paddleocr-vl-1.8') return paths.ocrModelDir
  return path.join(paths.aiRoot, entry.relativeDir)
}

async function verifyModel(entry, fast = false) {
  const dir = modelDirFor(entry)
  const dirExists = fs.existsSync(dir)
  if (!dirExists) {
    return {
      id: entry.id,
      displayName: entry.displayName,
      status: 'MISSING',
      dir,
      reason: 'Model directory not found.',
      sizeBytes: null,
      sha256Verified: false,
    }
  }

  const missingFiles = (entry.requiredFiles || []).filter(
    (f) => !fs.existsSync(path.join(dir, f)),
  )
  if (missingFiles.length > 0) {
    return {
      id: entry.id,
      displayName: entry.displayName,
      status: 'INCOMPLETE',
      dir,
      missingFiles,
      reason: `Missing required file(s): ${missingFiles.join(', ')}`,
      sha256Verified: false,
    }
  }

  if (entry.filename) {
    const target = path.join(dir, entry.filename)
    const stat = fs.statSync(target)
    if (entry.sizeBytes && stat.size !== entry.sizeBytes) {
      return {
        id: entry.id,
        displayName: entry.displayName,
        status: 'INVALID_SIZE',
        dir,
        actualSizeBytes: stat.size,
        expectedSizeBytes: entry.sizeBytes,
        reason: `Size mismatch (got ${stat.size}, expected ${entry.sizeBytes}).`,
        sha256Verified: false,
      }
    }
    if (entry.sha256 && !fast) {
      const digest = await sha256File(target)
      if (digest !== entry.sha256) {
        return {
          id: entry.id,
          displayName: entry.displayName,
          status: 'INVALID_CHECKSUM',
          dir,
          reason: 'SHA-256 checksum mismatch.',
          sha256Verified: false,
        }
      }
      return {
        id: entry.id,
        displayName: entry.displayName,
        status: 'VERIFIED',
        dir,
        sizeBytes: stat.size,
        sha256Verified: true,
      }
    }
    return {
      id: entry.id,
      displayName: entry.displayName,
      status: 'PRESENT',
      dir,
      sizeBytes: stat.size,
      sha256Verified: false,
    }
  }

  // Snapshot directory model (e.g. PaddleOCR-VL-1.8)
  const files = fs.readdirSync(dir)
  const hasWeights = files.some((f) => f.endsWith('.safetensors') || f.endsWith('.bin'))
  if (!hasWeights) {
    return {
      id: entry.id,
      displayName: entry.displayName,
      status: 'INCOMPLETE',
      dir,
      reason: 'No .safetensors or .bin weight file found.',
      sha256Verified: false,
    }
  }
  return {
    id: entry.id,
    displayName: entry.displayName,
    status: 'PRESENT',
    dir,
    fileCount: files.length,
    sha256Verified: false,
  }
}

async function run() {
  if (!fs.existsSync(paths.modelManifestPath)) {
    console.error(`Model manifest missing: ${paths.modelManifestPath}`)
    process.exit(1)
  }
  const manifest = JSON.parse(fs.readFileSync(paths.modelManifestPath, 'utf8'))
  const selected = ONLY_ID
    ? manifest.models.filter((m) => m.id === ONLY_ID)
    : manifest.models

  if (selected.length === 0) {
    console.error(`Unknown model id: ${ONLY_ID}`)
    process.exit(1)
  }

  const results = []
  for (const entry of selected) {
    if (MODE === 'install' && IMPORT_FROM) {
      const targetDir = modelDirFor(entry)
      const current = await verifyModel(entry, true)
      if (current.status === 'VERIFIED' || current.status === 'PRESENT') {
        results.push({ ...current, action: 'REUSED_EXISTING' })
        continue
      }
      const src = path.resolve(IMPORT_FROM)
      if (fs.existsSync(src)) {
        fs.mkdirSync(targetDir, { recursive: true })
        fs.cpSync(src, targetDir, { recursive: true, force: false })
        const after = await verifyModel(entry, FAST)
        results.push({ ...after, action: 'IMPORTED' })
        continue
      }
    }

    const res = await verifyModel(entry, FAST)
    if (MODE === 'install' && res.status === 'MISSING') {
      if (!fs.existsSync(paths.pythonBin)) {
        results.push({ ...res, action: 'SKIPPED_NO_PYTHON' })
        continue
      }
      const targetDir = modelDirFor(entry)
      fs.mkdirSync(targetDir, { recursive: true })
      const pyCode = entry.filename
        ? [
            'from huggingface_hub import hf_hub_download',
            `hf_hub_download(repo_id=${JSON.stringify(entry.repository)}, filename=${JSON.stringify(entry.filename)}, revision=${JSON.stringify(entry.revision)}, local_dir=${JSON.stringify(targetDir)})`,
          ].join('; ')
        : [
            'from huggingface_hub import snapshot_download',
            `snapshot_download(repo_id=${JSON.stringify(entry.repository)}, revision=${JSON.stringify(entry.revision)}, local_dir=${JSON.stringify(targetDir)})`,
          ].join('; ')
      const dl = spawnSync(paths.pythonBin, ['-c', pyCode], { stdio: 'inherit', shell: false })
      if (dl.status !== 0) {
        results.push({ ...res, action: 'DOWNLOAD_FAILED' })
        continue
      }
      const after = await verifyModel(entry, FAST)
      results.push({ ...after, action: 'DOWNLOADED' })
      continue
    }

    results.push(res)
  }

  if (JSON_OUT) {
    console.log(JSON.stringify({ mode: MODE, aiRoot: paths.aiRoot, results }, null, 2))
  } else {
    console.log(`Attainly Models (${MODE}) — AI Workspace: ${paths.aiRoot}`)
    for (const r of results) {
      const sizeStr = r.sizeBytes ? ` (${(r.sizeBytes / 1024 ** 3).toFixed(2)} GiB)` : ''
      const shaStr = r.sha256Verified ? ' [SHA-256 OK]' : ''
      console.log(`- ${r.id}: ${r.status}${sizeStr}${shaStr}${r.action ? ` [${r.action}]` : ''}`)
      if (r.reason) console.log(`    ${r.reason}`)
    }
  }
}

run().catch((err) => {
  console.error('models CLI failed:', err.message)
  process.exit(1)
})
