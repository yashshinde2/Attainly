/**
 * Centralized cross-platform path and process resolver for Attainly local tooling.
 * Supported targets: Windows x64, Linux x86_64.
 * Uses Node.js path utilities, os.homedir(), and process.platform — zero hardcoded
 * Linux/Windows assumptions. Respects existing ATTAINLY_* env var overrides.
 */

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

export const IS_WINDOWS = process.platform === 'win32'
export const IS_LINUX = process.platform === 'linux'
export const PLATFORM = process.platform
export const ARCH = process.arch

export function isSupportedPlatform() {
  return (IS_WINDOWS && ARCH === 'x64') || (IS_LINUX && ARCH === 'x64')
}

export function resolveAiWorkspace(override = process.env.ATTAINLY_AI_WORKSPACE) {
  if (override && override.trim()) return path.resolve(override.trim())
  if (IS_WINDOWS && fs.existsSync('D:\\Attainly-AI')) {
    return 'D:\\Attainly-AI'
  }
  return path.join(os.homedir(), 'Attainly-AI')
}

export function resolveAiPaths(repoRoot = process.cwd()) {
  const aiRoot = resolveAiWorkspace()
  const venvDir = process.env.ATTAINLY_AI_VENV
    ? path.resolve(process.env.ATTAINLY_AI_VENV)
    : path.join(aiRoot, '.venv')
  const pythonBin = process.env.ATTAINLY_AI_PYTHON
    ? path.resolve(process.env.ATTAINLY_AI_PYTHON)
    : IS_WINDOWS
      ? path.join(venvDir, 'Scripts', 'python.exe')
      : path.join(venvDir, 'bin', 'python')
  const sharedModelsRoot = process.env.ATTAINLY_SHARED_MODELS_DIR
    ? path.resolve(process.env.ATTAINLY_SHARED_MODELS_DIR)
    : null
  const ocrModelDir = process.env.ATTAINLY_AI_MODEL_DIR
    ? path.resolve(process.env.ATTAINLY_AI_MODEL_DIR)
    : sharedModelsRoot
      ? path.join(sharedModelsRoot, 'paddleocr-vl-1.8')
      : path.join(aiRoot, 'models', 'paddleocr-vl-1.8')
  const llmModelDir = process.env.ATTAINLY_LLM_MODEL_DIR
    ? path.resolve(process.env.ATTAINLY_LLM_MODEL_DIR)
    : sharedModelsRoot
      ? path.join(sharedModelsRoot, 'assistant', 'models')
      : path.join(aiRoot, 'assistant', 'models')
  const llamaRuntimeDir = process.env.ATTAINLY_LLAMA_RUNTIME_DIR
    ? path.resolve(process.env.ATTAINLY_LLAMA_RUNTIME_DIR)
    : path.join(aiRoot, 'assistant', 'runtime', 'b13837')
  const llamaServerBin = process.env.ATTAINLY_LLAMA_SERVER_BIN
    ? path.resolve(process.env.ATTAINLY_LLAMA_SERVER_BIN)
    : path.join(llamaRuntimeDir, IS_WINDOWS ? 'llama-server.exe' : 'llama-server')
  const aiServiceDir = path.join(repoRoot, 'ai-service')
  const modelManifestPath = path.join(aiServiceDir, 'models.manifest.json')

  return {
    repoRoot,
    aiRoot,
    venvDir,
    pythonBin,
    ocrModelDir,
    llmModelDir,
    llamaRuntimeDir,
    llamaServerBin,
    aiServiceDir,
    modelManifestPath,
  }
}

export function resolvePgCtl() {
  if (process.env.ATTAINLY_PG_CTL) return process.env.ATTAINLY_PG_CTL
  if (IS_WINDOWS) {
    const candidates = [
      'C:\\Program Files\\PostgreSQL\\17\\bin\\pg_ctl.exe',
      'C:\\Program Files\\PostgreSQL\\16\\bin\\pg_ctl.exe',
    ]
    for (const c of candidates) {
      if (fs.existsSync(c)) return c
    }
    return 'pg_ctl.exe'
  }
  const linuxCandidates = [
    '/usr/lib/postgresql/17/bin/pg_ctl',
    '/usr/lib/postgresql/16/bin/pg_ctl',
  ]
  for (const c of linuxCandidates) {
    if (fs.existsSync(c)) return c
  }
  return 'pg_ctl'
}

export function resolveLocalPgDataDir() {
  if (process.env.ATTAINLY_LOCAL_PG_DATA) {
    return path.resolve(process.env.ATTAINLY_LOCAL_PG_DATA)
  }
  return path.join(os.homedir(), '.attainly', 'pg17-isolated-55435')
}

export function readEnvFileVar(repoRoot, key) {
  if (process.env[key]) return process.env[key]
  for (const name of ['.env.local', '.env.development.local', '.env']) {
    const file = path.join(repoRoot, name)
    if (!fs.existsSync(file)) continue
    try {
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
      for (const line of lines) {
        if (line.startsWith(`${key}=`)) {
          return line
            .slice(key.length + 1)
            .trim()
            .replace(/^["']|["']$/g, '')
        }
      }
    } catch {
      /* ignore unreadable env file */
    }
  }
  return ''
}

export function isLocalhostDbUrl(rawUrl) {
  if (!rawUrl || !rawUrl.trim()) return { ok: false, host: '', reason: 'missing' }
  try {
    const parsed = new URL(rawUrl.trim())
    const ok = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost'
    return { ok, host: parsed.hostname, port: parsed.port || '5432', reason: ok ? 'local' : 'remote' }
  } catch {
    return { ok: false, host: '', reason: 'invalid' }
  }
}

export function isPortOpen(port, host = '127.0.0.1', timeoutMs = 500) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host })
    socket.setTimeout(timeoutMs)
    socket.on('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.on('timeout', () => {
      socket.destroy()
      resolve(false)
    })
    socket.on('error', () => resolve(false))
  })
}

export async function waitForPort(port, host = '127.0.0.1', timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await isPortOpen(port, host)) return true
    await new Promise((r) => setTimeout(r, 300))
  }
  return false
}

export function killProcessTree(proc) {
  if (!proc || proc.killed || !proc.pid) return
  try {
    if (IS_WINDOWS) {
      spawn('taskkill', ['/PID', String(proc.pid), '/T', '/F'], {
        stdio: 'ignore',
        shell: false,
        windowsHide: true,
      })
    } else {
      try {
        process.kill(-proc.pid, 'SIGTERM')
      } catch {
        proc.kill('SIGTERM')
      }
      setTimeout(() => {
        try {
          if (proc.exitCode === null) {
            try {
              process.kill(-proc.pid, 'SIGKILL')
            } catch {
              proc.kill('SIGKILL')
            }
          }
        } catch {
          /* already exited */
        }
      }, 2000).unref?.()
    }
  } catch {
    /* ignore */
  }
}

export function buildAiChildEnv(extra = {}) {
  // Explicit allowlist — NEVER pass DATABASE_URL, DIRECT_URL, NEXTAUTH_SECRET,
  // BLOB_READ_WRITE_TOKEN, or CRON_SECRET to Python or llama-server.
  const allowlist = [
    'PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR',
    'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'COMSPEC', 'NUMBER_OF_PROCESSORS',
    'PROCESSOR_ARCHITECTURE', 'SYSTEMDRIVE', 'LD_LIBRARY_PATH', 'LANG', 'LC_ALL',
  ]
  const env = {}
  for (const key of allowlist) {
    if (process.env[key] !== undefined) env[key] = process.env[key]
  }
  return { ...env, ...extra }
}
