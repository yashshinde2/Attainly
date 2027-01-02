/**
 * Single-command cross-platform startup for Attainly + local AI service.
 *
 * Usage:
 *   pnpm dev:ai     (Next.js dev server + lazy FastAPI)
 *   pnpm demo:ai    (Isolated .next-demo/ production build + lazy FastAPI)
 *
 * - Generates ephemeral local service tokens in memory (never printed or committed).
 * - Uses centralized cross-platform resolver (scripts/lib/platform.mjs).
 * - Never passes DATABASE_URL, DIRECT_URL, NEXTAUTH_SECRET, Blob, or CRON secrets to Python.
 * - Gracefully terminates launcher-owned child process trees on Windows and Linux.
 */

import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import {
  IS_WINDOWS,
  buildAiChildEnv,
  isLocalhostDbUrl,
  isPortOpen,
  killProcessTree,
  readEnvFileVar,
  resolveAiPaths,
  resolveLocalPgDataDir,
  resolvePgCtl,
  waitForPort,
} from './lib/platform.mjs'

const require = createRequire(import.meta.url)
const ROOT = process.cwd()
const IS_DEMO = process.argv.includes('--demo')
const FORCE_REBUILD = process.argv.includes('--rebuild')
const MODE_TAG = IS_DEMO ? '[demo:ai]' : '[dev:ai]'
const AI_PORT = Number(process.env.ATTAINLY_AI_PORT || 8010)
const AI_HOST = '127.0.0.1'
const AI_BASE_URL = `http://${AI_HOST}:${AI_PORT}`
const PG_PORT = Number(process.env.ATTAINLY_LOCAL_PG_PORT || 55435)
const PG_HOST = '127.0.0.1'

const paths = resolveAiPaths(ROOT)

async function ensureLocalPostgres() {
  if (await isPortOpen(PG_PORT, PG_HOST)) {
    console.log(`${MODE_TAG} Local PostgreSQL 17 already listening on ${PG_HOST}:${PG_PORT}.`)
    return
  }
  const pgCtl = resolvePgCtl()
  const pgDataDir = resolveLocalPgDataDir()
  if (!fs.existsSync(pgDataDir)) {
    console.warn(`${MODE_TAG} Local PostgreSQL is not listening on ${PG_HOST}:${PG_PORT}.`)
    console.warn(`${MODE_TAG} Run \`pnpm doctor\` or configure ATTAINLY_LOCAL_PG_DATA before signing in.`)
    return
  }
  console.log(`${MODE_TAG} Starting local PostgreSQL on ${PG_HOST}:${PG_PORT}...`)
  const logFile = path.join(path.dirname(pgDataDir), 'postgres-dev-ai.log')
  const proc = spawn(pgCtl, ['-D', pgDataDir, '-l', logFile, 'start'], {
    stdio: 'ignore',
    shell: false,
    detached: true,
    windowsHide: true,
  })
  proc.on('error', (err) => {
    console.warn(`${MODE_TAG} Could not launch pg_ctl: ${err.message}`)
  })
  proc.unref()
  const ready = await waitForPort(PG_PORT, PG_HOST, 15000)
  if (ready) {
    console.log(`${MODE_TAG} Local PostgreSQL is ready on ${PG_HOST}:${PG_PORT}.`)
  } else {
    console.warn(`${MODE_TAG} Local PostgreSQL did not open ${PG_HOST}:${PG_PORT} in time. Check ${logFile}`)
  }
}

function assertLocalDemoDatabase() {
  const dbUrl = readEnvFileVar(ROOT, 'DATABASE_URL')
  const check = isLocalhostDbUrl(dbUrl)
  if (!check.ok) {
    console.error(`${MODE_TAG} Refusing to start demo mode (${check.reason} DATABASE_URL host).`)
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

  if (!fs.existsSync(paths.pythonBin)) {
    console.error(`${MODE_TAG} Python venv not found at: ${paths.pythonBin}`)
    console.error(`${MODE_TAG} Run \`pnpm setup:local\` or \`pnpm dev\` for browser-only OCR.`)
    process.exit(1)
  }
  if (!fs.existsSync(paths.ocrModelDir)) {
    console.warn(`${MODE_TAG} Optional OCR model directory not found at: ${paths.ocrModelDir}`)
    console.warn(`${MODE_TAG} Standard browser OCR and assistant features remain available.`)
  }

  let nextCliPath
  try {
    nextCliPath = require.resolve('next/dist/bin/next', { paths: [ROOT] })
  } catch {
    console.error(`${MODE_TAG} Could not resolve next/dist/bin/next. Run \`pnpm install\` first.`)
    process.exit(1)
  }

  if (await isPortOpen(AI_PORT, AI_HOST)) {
    console.error(`${MODE_TAG} Port ${AI_PORT} is already in use. Stop the existing process or set ATTAINLY_AI_PORT.`)
    process.exit(1)
  }

  // Ephemeral local service tokens passed only via child env (never logged)
  const token = crypto.randomBytes(24).toString('hex')
  console.log(`${MODE_TAG} Starting local AI service on ${AI_BASE_URL} (models load lazily on demand)...`)

  let aiProc = null
  let nextProc = null
  let shuttingDown = false

  const shutdown = (reason, exitCode = 0) => {
    if (shuttingDown) return
    shuttingDown = true
    console.log(`\n${MODE_TAG} ${reason}, stopping launcher-owned AI service and Next.js...`)
    killProcessTree(aiProc)
    killProcessTree(nextProc)
    setTimeout(() => process.exit(exitCode), 800)
  }

  process.on('SIGINT', () => shutdown('Received SIGINT', 0))
  process.on('SIGTERM', () => shutdown('Received SIGTERM', 0))

  const aiEnv = buildAiChildEnv({
    ATTAINLY_AI_SERVICE_TOKEN: token,
    ATTAINLY_AI_WORKSPACE: paths.aiRoot,
    ATTAINLY_AI_MODEL_DIR: paths.ocrModelDir,
    ATTAINLY_LLM_MODEL_DIR: paths.llmModelDir,
    ATTAINLY_LLAMA_RUNTIME_DIR: paths.llamaRuntimeDir,
    ATTAINLY_LLAMA_SERVER_BIN: paths.llamaServerBin,
    ATTAINLY_AI_CPU_THREADS: process.env.ATTAINLY_AI_CPU_THREADS || '4',
    ATTAINLY_ASSISTANT_ENABLED: process.env.ATTAINLY_ASSISTANT_ENABLED || 'true',
    ATTAINLY_LLM_PROVIDER: process.env.ATTAINLY_LLM_PROVIDER || 'llamacpp',
    ATTAINLY_LLM_MODEL: process.env.ATTAINLY_LLM_MODEL || 'qwen35-4b',
    ATTAINLY_LLM_BASE_URL: process.env.ATTAINLY_LLM_BASE_URL || 'http://127.0.0.1:8020',
    ATTAINLY_LLM_THREADS: process.env.ATTAINLY_LLM_THREADS || '6',
    ATTAINLY_LLM_CONTEXT_SIZE: process.env.ATTAINLY_LLM_CONTEXT_SIZE || '4096',
    ATTAINLY_LLM_REASONING: process.env.ATTAINLY_LLM_REASONING || 'off',
    ATTAINLY_LLM_IDLE_TIMEOUT: process.env.ATTAINLY_LLM_IDLE_TIMEOUT || '120',
    ATTAINLY_LLM_API_KEY: crypto.randomBytes(24).toString('hex'),
    HF_HUB_OFFLINE: '1',
    TRANSFORMERS_OFFLINE: '1',
  })

  aiProc = spawn(
    paths.pythonBin,
    ['-m', 'uvicorn', 'app.main:app', '--host', AI_HOST, '--port', String(AI_PORT)],
    {
      cwd: paths.aiServiceDir,
      stdio: 'inherit',
      shell: false,
      detached: !IS_WINDOWS,
      env: aiEnv,
    },
  )

  aiProc.on('error', (err) => {
    console.error(`${MODE_TAG} Failed to start AI service: ${err.message}`)
    shutdown('AI service failed', 1)
  })
  aiProc.on('exit', (code) => {
    if (!shuttingDown && code && code !== 0) {
      console.error(`${MODE_TAG} AI service exited with code ${code}. Standard browser OCR remains available.`)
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
    console.log(`${MODE_TAG} Starting optimized Next.js production server on http://127.0.0.1:${process.env.PORT || 3000}...`)
    nextArgs = [nextCliPath, 'start', '-H', '127.0.0.1', '-p', String(process.env.PORT || 3000)]
  } else {
    console.log(`${MODE_TAG} Starting Next.js dev server with local Advanced Scan enabled...`)
  }

  nextProc = spawn(process.execPath, nextArgs, {
    cwd: ROOT,
    stdio: 'inherit',
    shell: false,
    detached: !IS_WINDOWS,
    env: nextEnv,
  })

  nextProc.on('error', (err) => {
    console.error(`${MODE_TAG} Failed to start Next.js: ${err.message}`)
    shutdown('Next.js failed', 1)
  })
  nextProc.on('exit', (code) => {
    if (!shuttingDown) {
      shutdown('Next.js exited', code ?? 0)
    }
  })
}

main().catch((err) => {
  console.error(`${MODE_TAG} Failed to start:`, err)
  process.exit(1)
})
