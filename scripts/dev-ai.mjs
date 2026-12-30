/**
 * Single-command local dev startup for Attainly + local PaddleOCR-VL-1.8 service.
 *
 * Usage:
 *   pnpm dev:ai
 *
 * - Generates an ephemeral secure local service token in memory (never printed or committed).
 * - Starts FastAPI on http://127.0.0.1:8010 using D:\Attainly-AI\.venv and local model weights.
 * - Starts Next.js dev server with Advanced Scan enabled locally ONLY.
 * - Gracefully stops both child processes on Ctrl+C.
 */

import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

const ROOT = process.cwd()
const AI_PORT = Number(process.env.ATTAINLY_AI_PORT || 8010)
const AI_HOST = '127.0.0.1'
const AI_BASE_URL = `http://${AI_HOST}:${AI_PORT}`
const AI_PYTHON = process.env.ATTAINLY_AI_PYTHON || 'D:\\Attainly-AI\\.venv\\Scripts\\python.exe'
const AI_MODEL_DIR = process.env.ATTAINLY_AI_MODEL_DIR || 'D:\\Attainly-AI\\models\\paddleocr-vl-1.8'
const AI_SERVICE_DIR = path.join(ROOT, 'ai-service')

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

async function main() {
  if (!fs.existsSync(AI_PYTHON)) {
    console.error(`[dev:ai] Python venv not found at: ${AI_PYTHON}`)
    console.error('[dev:ai] Run normal `pnpm dev` to use browser-only OCR.')
    process.exit(1)
  }
  if (!fs.existsSync(AI_MODEL_DIR)) {
    console.error(`[dev:ai] Model directory not found at: ${AI_MODEL_DIR}`)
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

  const aiProc = spawn(
    AI_PYTHON,
    ['-m', 'uvicorn', 'app.main:app', '--host', AI_HOST, '--port', String(AI_PORT)],
    {
      cwd: AI_SERVICE_DIR,
      stdio: 'inherit',
      env: {
        ...process.env,
        ATTAINLY_AI_SERVICE_TOKEN: token,
        ATTAINLY_AI_MODEL_DIR: AI_MODEL_DIR,
        ATTAINLY_AI_CPU_THREADS: process.env.ATTAINLY_AI_CPU_THREADS || '4',
        HF_HUB_OFFLINE: '1',
        TRANSFORMERS_OFFLINE: '1',
      },
    },
  )

  console.log('[dev:ai] Starting Next.js dev server with local Advanced Scan enabled...')
  const nextCmd = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
  const nextProc = spawn(nextCmd, ['dev'], {
    cwd: ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      ATTAINLY_AI_ENABLED: 'true',
      ATTAINLY_AI_BASE_URL: AI_BASE_URL,
      ATTAINLY_AI_SERVICE_TOKEN: token,
      NEXT_PUBLIC_ADVANCED_SCAN_ENABLED: 'true',
    },
  })

  let shuttingDown = false
  const shutdown = (signal) => {
    if (shuttingDown) return
    shuttingDown = true
    console.log(`\n[dev:ai] Received ${signal}, stopping AI service and Next.js...`)
    try { aiProc.kill('SIGTERM') } catch { /* ignore */ }
    try { nextProc.kill('SIGTERM') } catch { /* ignore */ }
    setTimeout(() => process.exit(0), 1000)
  }

  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  nextProc.on('exit', (code) => {
    if (!shuttingDown) {
      shutdown('Next.js exit')
      process.exitCode = code ?? 0
    }
  })
  aiProc.on('exit', (code) => {
    if (!shuttingDown && code && code !== 0) {
      console.error(`[dev:ai] AI service exited with code ${code}. Standard browser OCR remains available.`)
    }
  })
}

main().catch((err) => {
  console.error('[dev:ai] Failed to start:', err)
  process.exit(1)
})
