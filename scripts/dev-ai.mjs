/**
 * Single-command local dev startup for Attainly + local PaddleOCR-VL-1.8 service.
 *
 * Usage:
 *   pnpm dev:ai
 *
 * - Generates an ephemeral secure local service token in memory (never printed or committed).
 * - Starts FastAPI on http://127.0.0.1:8010 using D:\Attainly-AI\.venv and local model weights.
 * - Starts Next.js dev server directly via Node (`process.execPath` + `next/dist/bin/next`)
 *   to avoid Windows `spawn EINVAL` on `.cmd` shims.
 * - Gracefully stops both child processes on Ctrl+C or startup error.
 */

import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const ROOT = process.cwd()
const IS_DEMO = process.argv.includes('--demo')
const FORCE_REBUILD = process.argv.includes('--rebuild')
const MODE_TAG = IS_DEMO ? '[demo:ai]' : '[dev:ai]'
const AI_PORT = Number(process.env.ATTAINLY_AI_PORT || 8010)
const AI_HOST = '127.0.0.1'
const AI_BASE_URL = `http://${AI_HOST}:${AI_PORT}`
const AI_PYTHON = process.env.ATTAINLY_AI_PYTHON || 'D:\\Attainly-AI\\.venv\\Scripts\\python.exe'
const AI_MODEL_DIR = process.env.ATTAINLY_AI_MODEL_DIR || 'D:\\Attainly-AI\\models\\paddleocr-vl-1.8'
const AI_SERVICE_DIR = path.join(ROOT, 'ai-service')
const PG_PORT = Number(process.env.ATTAINLY_LOCAL_PG_PORT || 55435)
const PG_HOST = '127.0.0.1'
const PG_CTL = process.env.ATTAINLY_PG_CTL || 'C:\\Program Files\\PostgreSQL\\17\\bin\\pg_ctl.exe'
const PG_DATA_DIR =
  process.env.ATTAINLY_LOCAL_PG_DATA ||
  'C:\\Users\\shind\\.gemini\\antigravity\\brain\\3b66edbd-4519-4e5a-a2d0-593f76adc0e7\\scratch\\pg17-isolated-55435'

function isPortOpen(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host })
    socket.setTimeout(500)
    socket.on('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.on('timeout', () => {
      socket.destroy()
      resolve(false)
    })
    socket.on('error', () => {
      resolve(false)
    })
  })
}

async function waitForPort(port, host = '127.0.0.1', timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await isPortOpen(port, host)) return true
    await new Promise((r) => setTimeout(r, 300))
  }
  return false
}

async function ensureLocalPostgres() {
  if (await isPortOpen(PG_PORT, PG_HOST)) {
    console.log(`[dev:ai] Local PostgreSQL 17 already listening on ${PG_HOST}:${PG_PORT}.`)
    return
  }
  if (!fs.existsSync(PG_CTL) || !fs.existsSync(PG_DATA_DIR)) {
    console.warn(`[dev:ai] Local PostgreSQL 17 is not listening on ${PG_HOST}:${PG_PORT} and could not be auto-started.`)
    console.warn('[dev:ai] Start your local database before signing in.')
    return
  }
  console.log(`[dev:ai] Starting local PostgreSQL 17 on ${PG_HOST}:${PG_PORT}...`)
  const logFile = path.join(path.dirname(PG_DATA_DIR), 'postgres-dev-ai.log')
  const proc = spawn(PG_CTL, ['-D', PG_DATA_DIR, '-l', logFile, 'start'], {
    stdio: 'ignore',
    shell: false,
    detached: true,
    windowsHide: true,
  })
  proc.on('error', (err) => {
    console.warn(`[dev:ai] Could not launch pg_ctl: ${err.message}`)
  })
  proc.unref()
  const ready = await waitForPort(PG_PORT, PG_HOST, 15000)
  if (ready) {
    console.log(`[dev:ai] Local PostgreSQL 17 is ready on ${PG_HOST}:${PG_PORT}.`)
  } else {
    console.warn(`[dev:ai] Local PostgreSQL 17 did not open ${PG_HOST}:${PG_PORT} in time. Check ${logFile}`)
  }
}

function assertLocalDemoDatabase() {
  const envFile = path.join(ROOT, '.env.local')
  let dbUrl = process.env.DATABASE_URL || ''
  if (!dbUrl && fs.existsSync(envFile)) {
    const line = fs
      .readFileSync(envFile, 'utf8')
      .split(/\r?\n/)
      .find((l) => l.startsWith('DATABASE_URL='))
    if (line) {
      dbUrl = line.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '')
    }
  }
  if (!dbUrl) {
    console.error(`${MODE_TAG} No DATABASE_URL found. Refusing to start demo mode.`)
    process.exit(1)
  }
  let host = ''
  try {
    host = new URL(dbUrl).hostname
  } catch {
    console.error(`${MODE_TAG} Invalid DATABASE_URL. Refusing to start demo mode.`)
    process.exit(1)
  }
  if (host !== '127.0.0.1' && host !== 'localhost') {
    console.error(`${MODE_TAG} Refusing to start demo mode against non-local database host.`)
    process.exit(1)
  }
}

function runNextBuild(nextCliPath, env) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [nextCliPath, 'build', '--webpack'], {
      cwd: ROOT,
      stdio: 'inherit',
      shell: false,
      env,
    })
    p.on('error', reject)
    p.on('exit', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`next build exited with code ${code}`))
    })
  })
}

async function main() {
  await ensureLocalPostgres()
  if (IS_DEMO) {
    assertLocalDemoDatabase()
  }

  if (!fs.existsSync(AI_PYTHON)) {
    console.error(`[dev:ai] Python venv not found at: ${AI_PYTHON}`)
    console.error('[dev:ai] Run normal `pnpm dev` to use browser-only OCR.')
    process.exit(1)
  }
  if (!fs.existsSync(AI_MODEL_DIR)) {
    console.error(`[dev:ai] Model directory not found at: ${AI_MODEL_DIR}`)
    process.exit(1)
  }

  let nextCliPath
  try {
    nextCliPath = require.resolve('next/dist/bin/next', { paths: [ROOT] })
  } catch {
    console.error('[dev:ai] Could not resolve next/dist/bin/next. Ensure dependencies are installed.')
    process.exit(1)
  }

  const aiPortInUse = await isPortOpen(AI_PORT, AI_HOST)
  if (aiPortInUse) {
    console.error(`[dev:ai] Port ${AI_PORT} is already in use. Stop the existing process or set ATTAINLY_AI_PORT.`)
    process.exit(1)
  }

  // Generate an ephemeral local token passed only via child env (never logged)
  const token = crypto.randomBytes(24).toString('hex')
  console.log(`[dev:ai] Starting local AI service on ${AI_BASE_URL} (model loads lazily on first Advanced Scan)...`)

  let aiProc = null
  let nextProc = null
  let shuttingDown = false

  const killTree = (proc) => {
    if (!proc || proc.killed || !proc.pid) return
    try {
      if (process.platform === 'win32') {
        spawn('taskkill', ['/PID', String(proc.pid), '/T', '/F'], {
          stdio: 'ignore',
          shell: false,
          windowsHide: true,
        })
      } else {
        proc.kill('SIGTERM')
      }
    } catch {
      /* ignore */
    }
  }

  const shutdown = (reason, exitCode = 0) => {
    if (shuttingDown) return
    shuttingDown = true
    console.log(`\n${MODE_TAG} ${reason}, stopping AI service and Next.js...`)
    killTree(aiProc)
    killTree(nextProc)
    setTimeout(() => process.exit(exitCode), 800)
  }

  process.on('SIGINT', () => shutdown('Received SIGINT', 0))
  process.on('SIGTERM', () => shutdown('Received SIGTERM', 0))

  // Strict allowlist for Python AI process: NEVER pass DATABASE_URL, DIRECT_URL,
  // NEXTAUTH_SECRET, BLOB_READ_WRITE_TOKEN, or CRON_SECRET to Python or llama-server!
  const allowlistedEnvKeys = [
    'PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP',
    'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'COMSPEC', 'NUMBER_OF_PROCESSORS',
    'PROCESSOR_ARCHITECTURE', 'SYSTEMDRIVE',
  ]
  const aiEnv = {}
  for (const k of allowlistedEnvKeys) {
    if (process.env[k] !== undefined) aiEnv[k] = process.env[k]
  }
  Object.assign(aiEnv, {
    ATTAINLY_AI_SERVICE_TOKEN: token,
    ATTAINLY_AI_MODEL_DIR: AI_MODEL_DIR,
    ATTAINLY_AI_CPU_THREADS: process.env.ATTAINLY_AI_CPU_THREADS || '4',
    ATTAINLY_ASSISTANT_ENABLED: process.env.ATTAINLY_ASSISTANT_ENABLED || 'true',
    ATTAINLY_LLM_PROVIDER: process.env.ATTAINLY_LLM_PROVIDER || 'llamacpp',
    ATTAINLY_LLM_MODEL: process.env.ATTAINLY_LLM_MODEL || 'qwen35-4b',
    ATTAINLY_LLM_BASE_URL: process.env.ATTAINLY_LLM_BASE_URL || 'http://127.0.0.1:8020',
    ATTAINLY_LLM_MODEL_DIR: process.env.ATTAINLY_LLM_MODEL_DIR || 'D:\\Attainly-AI\\assistant\\models',
    ATTAINLY_LLM_THREADS: process.env.ATTAINLY_LLM_THREADS || '6',
    ATTAINLY_LLM_CONTEXT_SIZE: process.env.ATTAINLY_LLM_CONTEXT_SIZE || '4096',
    ATTAINLY_LLM_REASONING: process.env.ATTAINLY_LLM_REASONING || 'off',
    ATTAINLY_LLM_IDLE_TIMEOUT: process.env.ATTAINLY_LLM_IDLE_TIMEOUT || '120',
    ATTAINLY_LLM_API_KEY: crypto.randomBytes(24).toString('hex'),
    HF_HUB_OFFLINE: '1',
    TRANSFORMERS_OFFLINE: '1',
  })

  aiProc = spawn(
    AI_PYTHON,
    ['-m', 'uvicorn', 'app.main:app', '--host', AI_HOST, '--port', String(AI_PORT)],
    {
      cwd: AI_SERVICE_DIR,
      stdio: 'inherit',
      shell: false,
      env: aiEnv,
    },
  )

  aiProc.on('error', (err) => {
    console.error(`[dev:ai] Failed to start AI service: ${err.message}`)
    shutdown('AI service failed', 1)
  })
  aiProc.on('exit', (code) => {
    if (!shuttingDown && code && code !== 0) {
      console.error(`[dev:ai] AI service exited with code ${code}. Standard browser OCR remains available.`)
    }
  })

  const nextEnv = {
    ...process.env,
    ATTAINLY_AI_ENABLED: 'true',
    ATTAINLY_AI_BASE_URL: AI_BASE_URL,
    ATTAINLY_AI_SERVICE_TOKEN: token,
    ATTAINLY_ASSISTANT_ENABLED: process.env.ATTAINLY_ASSISTANT_ENABLED || 'true',
    ATTAINLY_ASSISTANT_DATA_MODE: process.env.ATTAINLY_ASSISTANT_DATA_MODE || 'real_local',
    NEXT_PUBLIC_ADVANCED_SCAN_ENABLED: 'true',
    NEXT_PUBLIC_ASSISTANT_ENABLED: process.env.NEXT_PUBLIC_ASSISTANT_ENABLED || 'true',
    NEXT_PUBLIC_ASSISTANT_DATA_MODE: process.env.NEXT_PUBLIC_ASSISTANT_DATA_MODE || process.env.ATTAINLY_ASSISTANT_DATA_MODE || 'real_local',
    ...(IS_DEMO ? { NEXT_DIST_DIR: '.next-demo', NODE_ENV: 'production' } : {}),
  }

  let nextArgs = [nextCliPath, 'dev', '--webpack']
  if (IS_DEMO) {
    const demoBuildId = path.join(ROOT, '.next-demo', 'BUILD_ID')
    if (FORCE_REBUILD || !fs.existsSync(demoBuildId)) {
      console.log(`${MODE_TAG} Building isolated production demo bundle (.next-demo)...`)
      await runNextBuild(nextCliPath, nextEnv)
    } else {
      console.log(`${MODE_TAG} Reusing existing isolated demo build (.next-demo). Pass --rebuild to refresh.`)
    }
    console.log(`${MODE_TAG} Starting optimized Next.js production server on http://127.0.0.1:3000...`)
    nextArgs = [nextCliPath, 'start', '-H', '127.0.0.1', '-p', String(process.env.PORT || 3000)]
  } else {
    console.log('[dev:ai] Starting Next.js dev server with local Advanced Scan enabled...')
  }

  nextProc = spawn(
    process.execPath,
    nextArgs,
    {
      cwd: ROOT,
      stdio: 'inherit',
      shell: false,
      env: nextEnv,
    },
  )

  nextProc.on('error', (err) => {
    console.error(`[dev:ai] Failed to start Next.js: ${err.message}`)
    shutdown('Next.js failed', 1)
  })
  nextProc.on('exit', (code) => {
    if (!shuttingDown) {
      shutdown('Next.js exited', code ?? 0)
    }
  })
}

main().catch((err) => {
  console.error('[dev:ai] Failed to start:', err)
  process.exit(1)
})
