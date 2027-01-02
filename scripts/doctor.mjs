/**
 * Attainly local development environment diagnostic CLI (`pnpm doctor`).
 *
 * - Never prints credentials, connection strings, or tokens.
 * - Never loads large AI models into RAM.
 * - Uses clear statuses: PASS, WARNING, FAIL, OPTIONAL, NOT RUNNING.
 * - Supports --json for automated checks.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import {
  ARCH,
  IS_WINDOWS,
  PLATFORM,
  isLocalhostDbUrl,
  isPortOpen,
  isSupportedPlatform,
  readEnvFileVar,
  resolveAiPaths,
} from './lib/platform.mjs'

const ROOT = process.cwd()
const JSON_OUT = process.argv.includes('--json')
const paths = resolveAiPaths(ROOT)

const checks = []
function add(name, status, detail, fix = null) {
  checks.push({ name, status, detail, ...(fix ? { fix } : {}) })
}

async function run() {
  // 1. OS & Architecture
  add(
    'Platform',
    isSupportedPlatform() ? 'PASS' : 'WARNING',
    `${PLATFORM} (${ARCH})`,
    isSupportedPlatform() ? null : 'Primary supported targets are Windows x64 and Linux x86_64.',
  )

  // 2. Node.js & pnpm
  const nodeMajor = Number(process.versions.node.split('.')[0])
  add('Node.js', nodeMajor >= 20 ? 'PASS' : 'FAIL', `v${process.versions.node}`, nodeMajor >= 20 ? null : 'Install Node.js 24.x (or 20+).')

  const pnpmVer = spawnSync('pnpm', ['--version'], { encoding: 'utf8', shell: IS_WINDOWS })
  add('pnpm', pnpmVer.status === 0 ? 'PASS' : 'FAIL', pnpmVer.status === 0 ? pnpmVer.stdout.trim() : 'Not found', pnpmVer.status === 0 ? null : 'Enable corepack or install pnpm 12.x.')

  // 3. RAM & disk
  const totalGb = (os.totalmem() / 1024 ** 3).toFixed(2)
  const freeGb = (os.freemem() / 1024 ** 3).toFixed(2)
  add('System RAM', os.freemem() / 1024 ** 3 >= 2.2 ? 'PASS' : 'WARNING', `${freeGb} GB free / ${totalGb} GB total`)

  // 4. Env file & localhost DB check (NEVER print secret values!)
  const hasEnvLocal = fs.existsSync(path.join(ROOT, '.env.local'))
  add('.env.local', hasEnvLocal ? 'PASS' : 'WARNING', hasEnvLocal ? 'Present' : 'Missing', hasEnvLocal ? null : 'Copy .env.example to .env.local and configure local PG17.')

  const dbCheck = isLocalhostDbUrl(readEnvFileVar(ROOT, 'DATABASE_URL'))
  add(
    'Local DATABASE_URL',
    dbCheck.ok ? 'PASS' : 'FAIL',
    dbCheck.ok ? `Isolated localhost (${dbCheck.host}:${dbCheck.port})` : `Unsafe or missing (${dbCheck.reason})`,
    dbCheck.ok ? null : 'Point local DATABASE_URL to 127.0.0.1:55435 (never production).',
  )

  // 5. Prisma client
  const prismaClientOk = fs.existsSync(path.join(ROOT, 'generated', 'prisma'))
  add('Prisma Client', prismaClientOk ? 'PASS' : 'FAIL', prismaClientOk ? 'Generated' : 'Missing', prismaClientOk ? null : 'Run `pnpm exec prisma generate`.')

  // 6. Local PostgreSQL port
  const pgPort = Number(process.env.ATTAINLY_LOCAL_PG_PORT || 55435)
  const pgUp = await isPortOpen(pgPort, '127.0.0.1')
  add(`PostgreSQL (127.0.0.1:${pgPort})`, pgUp ? 'PASS' : 'NOT RUNNING', pgUp ? 'Listening' : 'Not listening', pgUp ? null : 'Start your isolated local PG17 instance or run `pnpm dev:ai`.')

  // 7. Python venv & core packages
  const pyExists = fs.existsSync(paths.pythonBin)
  add('AI Python venv', pyExists ? 'PASS' : 'OPTIONAL', pyExists ? paths.pythonBin : `Missing at ${paths.pythonBin}`, pyExists ? null : 'Run `pnpm setup:local`.')
  if (pyExists) {
    const pyCheck = spawnSync(
      paths.pythonBin,
      ['-c', 'import sys, fastapi, uvicorn, pydantic, httpx, psutil; print(sys.version.split()[0])'],
      { encoding: 'utf8', shell: false },
    )
    add('AI Core Python deps', pyCheck.status === 0 ? 'PASS' : 'WARNING', pyCheck.status === 0 ? `Python ${pyCheck.stdout.trim()} (fastapi/uvicorn/pydantic/httpx/psutil OK)` : 'Missing core packages', pyCheck.status === 0 ? null : 'Install ai-service/requirements-core.txt into the venv.')
  }

  // 8. llama.cpp binary
  const llamaExists = fs.existsSync(paths.llamaServerBin)
  let llamaExec = llamaExists
  if (llamaExists && !IS_WINDOWS) {
    try {
      fs.accessSync(paths.llamaServerBin, fs.constants.X_OK)
    } catch {
      llamaExec = false
    }
  }
  add(
    'llama.cpp runtime',
    llamaExists && llamaExec ? 'PASS' : 'OPTIONAL',
    llamaExists ? (llamaExec ? paths.llamaServerBin : 'Present but not executable (chmod +x needed)') : `Not installed (${paths.llamaServerBin})`,
    llamaExists && !llamaExec ? `chmod +x "${paths.llamaServerBin}"` : null,
  )

  // 9. Model presence (zero RAM load!)
  const qwenFile = path.join(paths.llmModelDir, 'Qwen3.5-4B-Q4_K_M.gguf')
  add('Qwen3.5 4B GGUF', fs.existsSync(qwenFile) ? 'PASS' : 'OPTIONAL', fs.existsSync(qwenFile) ? 'Installed (run `pnpm models:verify` for SHA-256)' : `Not found in ${paths.llmModelDir}`)
  const ocrCfg = path.join(paths.ocrModelDir, 'config.json')
  add('PaddleOCR-VL-1.8', fs.existsSync(ocrCfg) ? 'PASS' : 'OPTIONAL', fs.existsSync(ocrCfg) ? 'Installed' : `Not found in ${paths.ocrModelDir}`)

  // 10. Running services
  const nextUp = await isPortOpen(3000, '127.0.0.1')
  const aiUp = await isPortOpen(8010, '127.0.0.1')
  const llmUp = await isPortOpen(8020, '127.0.0.1')
  add('Next.js (:3000)', nextUp ? 'PASS' : 'NOT RUNNING', nextUp ? 'Listening' : 'Stopped')
  add('FastAPI (:8010)', aiUp ? 'PASS' : 'NOT RUNNING', aiUp ? 'Listening' : 'Stopped')
  add('llama-server (:8020)', llmUp ? 'PASS' : 'NOT RUNNING', llmUp ? 'Loaded in RAM' : 'Idle / unloaded (expected)')

  if (JSON_OUT) {
    console.log(JSON.stringify({ platform: PLATFORM, arch: ARCH, aiRoot: paths.aiRoot, checks }, null, 2))
    return
  }

  console.log(`\nAttainly Doctor — ${PLATFORM} (${ARCH}) | AI Workspace: ${paths.aiRoot}\n`)
  for (const c of checks) {
    console.log(`[${c.status.padEnd(11)}] ${c.name}: ${c.detail}`)
    if (c.fix) console.log(`              Fix: ${c.fix}`)
  }
  console.log('')
}

run().catch((err) => {
  console.error('doctor failed:', err.message)
  process.exit(1)
})
