/**
 * Idempotent cross-platform local setup CLI for Attainly (`pnpm setup:local`).
 *
 * Usage:
 *   pnpm setup:local [--check] [--with-ocr]
 *
 * - Never overwrites existing .env.local, never resets databases, never redownloads valid models.
 * - Rejects remote database hosts in local setup checks.
 */

import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import {
  ARCH,
  IS_WINDOWS,
  PLATFORM,
  isLocalhostDbUrl,
  readEnvFileVar,
  resolveAiPaths,
} from './lib/platform.mjs'

const ROOT = process.cwd()
const CHECK_ONLY = process.argv.includes('--check')
const WITH_OCR = process.argv.includes('--with-ocr')
const paths = resolveAiPaths(ROOT)

function findSystemPython() {
  const candidates = IS_WINDOWS ? ['python', 'py'] : ['python3', 'python']
  for (const bin of candidates) {
    const args = bin === 'py' ? ['-3', '--version'] : ['--version']
    const r = spawnSync(bin, args, { encoding: 'utf8', shell: false })
    if (r.status === 0) return bin
  }
  return null
}

function run() {
  console.log(`\nAttainly Local Setup — ${PLATFORM} (${ARCH})${CHECK_ONLY ? ' [check-only]' : ''}`)
  console.log(`Repo: ${ROOT}`)
  console.log(`AI Workspace: ${paths.aiRoot}\n`)

  // 1. Validate local DB config if present (never point setup at production!)
  const dbUrl = readEnvFileVar(ROOT, 'DATABASE_URL')
  if (dbUrl) {
    const dbCheck = isLocalhostDbUrl(dbUrl)
    if (!dbCheck.ok) {
      console.error(`[FAIL] DATABASE_URL points to a non-local host (${dbCheck.reason}). Refusing to proceed.`)
      process.exit(1)
    }
    console.log(`[PASS] Isolated localhost DATABASE_URL detected (${dbCheck.host}:${dbCheck.port}).`)
  } else {
    console.log('[WARN] No .env.local DATABASE_URL found. Copy .env.example to .env.local before signing in.')
  }

  // 2. node_modules
  if (!fs.existsSync(path.join(ROOT, 'node_modules'))) {
    if (CHECK_ONLY) {
      console.log('[INFO] Would run: pnpm install --frozen-lockfile')
    } else {
      console.log('[STEP] Installing Node dependencies...')
      const r = spawnSync('pnpm', ['install', '--frozen-lockfile'], { stdio: 'inherit', shell: IS_WINDOWS })
      if (r.status !== 0) process.exit(r.status || 1)
    }
  } else {
    console.log('[PASS] node_modules already present.')
  }

  // 3. Prisma generate
  if (!CHECK_ONLY && !fs.existsSync(path.join(ROOT, 'generated', 'prisma'))) {
    console.log('[STEP] Generating Prisma client...')
    const r = spawnSync('pnpm', ['exec', 'prisma', 'generate'], { stdio: 'inherit', shell: IS_WINDOWS })
    if (r.status !== 0) process.exit(r.status || 1)
  } else {
    console.log('[PASS] Prisma client check complete.')
  }

  // 4. AI workspace directories (idempotent, never deletes or overwrites)
  if (!CHECK_ONLY) {
    fs.mkdirSync(paths.ocrModelDir, { recursive: true })
    fs.mkdirSync(paths.llmModelDir, { recursive: true })
    fs.mkdirSync(paths.llamaRuntimeDir, { recursive: true })
  }

  // 5. Python venv & core AI dependencies
  if (!fs.existsSync(paths.pythonBin)) {
    const sysPy = findSystemPython()
    if (!sysPy) {
      console.log('[WARN] No system Python 3 found. Standard web app works; install Python 3.11+ for AI service.')
    } else if (CHECK_ONLY) {
      console.log(`[INFO] Would create Python venv at ${paths.venvDir} using ${sysPy}`)
    } else {
      console.log(`[STEP] Creating Python venv at ${paths.venvDir}...`)
      const venvArgs = sysPy === 'py' ? ['-3', '-m', 'venv', paths.venvDir] : ['-m', 'venv', paths.venvDir]
      const r = spawnSync(sysPy, venvArgs, { stdio: 'inherit', shell: false })
      if (r.status === 0) {
        const reqFile = path.join(paths.aiServiceDir, WITH_OCR ? 'requirements-ocr.txt' : 'requirements-core.txt')
        console.log(`[STEP] Installing ${path.basename(reqFile)}...`)
        spawnSync(paths.pythonBin, ['-m', 'pip', 'install', '-r', reqFile], { stdio: 'inherit', shell: false })
      }
    }
  } else {
    console.log(`[PASS] Python venv already exists at ${paths.pythonBin}.`)
  }

  console.log('\nNext steps:')
  console.log('  1. pnpm doctor:local')
  console.log('  2. pnpm models:verify')
  console.log('  3. pnpm dev:ai     (development)')
  console.log('  4. pnpm demo:ai    (optimized local demo)\n')
}

run()
