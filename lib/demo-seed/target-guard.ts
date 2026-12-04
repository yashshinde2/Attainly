import { createHash } from 'node:crypto'
import type { PrismaClient } from '@/generated/prisma/client'
import { DEFAULT_DEMO_SEED_CONFIG } from './config'

export interface ResolvedSeedTarget {
  connectionString: string
  host: string
  port: string
  database: string
  projectRef?: string
  approvedSystemIdentifier?: string
  targetFingerprint: string
  isLive: boolean
  dryRun: boolean
}

function extractSupabaseProjectRefFromConnection(parsed: URL): string | null {
  const hostMatch = parsed.hostname.match(/^db\.([a-z0-9-]+)\.supabase\.co$/i)
  if (hostMatch?.[1]) return hostMatch[1]
  if (/\.pooler\.supabase\.com$/i.test(parsed.hostname)) {
    const user = decodeURIComponent(parsed.username)
    const dotIdx = user.indexOf('.')
    if (dotIdx > 0 && dotIdx < user.length - 1) {
      return user.slice(dotIdx + 1)
    }
  }
  return null
}

function extractSupabaseProjectRefFromUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null
  try {
    const u = new URL(rawUrl)
    const m = u.hostname.match(/^([a-z0-9-]+)\.supabase\.co$/i)
    return m?.[1] ?? null
  } catch {
    return null
  }
}

export function computeTargetFingerprint(
  host: string,
  port: string,
  database: string,
  projectRef?: string,
  systemIdentifier?: string,
): string {
  const effectivePort = port || '5432'
  return createHash('sha256')
    .update(`${host.toLowerCase()}:${effectivePort}/${database}/${projectRef ?? ''}/${systemIdentifier ?? ''}`)
    .digest('hex')
    .slice(0, 24)
}

function isRuntimeUsername(username: string): boolean {
  const normalized = decodeURIComponent(username).toLowerCase()
  return normalized === 'attainly_runtime' || normalized.startsWith('attainly_runtime.')
}

export function resolveSeedOrCleanupTarget(
  args: string[],
  mode: 'seed' | 'cleanup',
): ResolvedSeedTarget {
  const dryRun = args.includes('--dry-run')
  const isLive =
    args.includes('--target-live') ||
    (mode === 'seed' && process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED === 'true') ||
    (mode === 'cleanup' && process.env.ATTAINLY_ALLOW_LIVE_DEMO_CLEANUP === 'true')

  if (isLive) {
    const confirmFlag = `--confirm-institution=${DEFAULT_DEMO_SEED_CONFIG.institution.slug}`
    const requiredLiveEnv =
      mode === 'seed' ? 'ATTAINLY_ALLOW_LIVE_DEMO_SEED' : 'ATTAINLY_ALLOW_LIVE_DEMO_CLEANUP'
    if (
      !args.includes('--target-live') ||
      !args.includes(confirmFlag) ||
      process.env[requiredLiveEnv] !== 'true' ||
      (mode === 'seed' && process.env.ATTAINLY_ALLOW_DEMO_SEED !== 'true')
    ) {
      throw new Error(
        `Live ${mode} blocked: requires --target-live, ${confirmFlag}, ${requiredLiveEnv}=true${
          mode === 'seed' ? ', and ATTAINLY_ALLOW_DEMO_SEED=true' : ''
        }.`,
      )
    }

    const url = process.env.DIRECT_URL
    if (!url) {
      throw new Error(`Live ${mode} blocked: DIRECT_URL maintenance connection is required (never DATABASE_URL).`)
    }
    const parsed = new URL(url)
    const dbName = parsed.pathname.replace(/^\/+/, '')
    if (process.env.ATTAINLY_CONFIRM_DB_HOST !== parsed.hostname) {
      throw new Error(`Live ${mode} blocked: ATTAINLY_CONFIRM_DB_HOST must match ${parsed.hostname}.`)
    }
    if (process.env.ATTAINLY_CONFIRM_DB_NAME !== dbName) {
      throw new Error(`Live ${mode} blocked: ATTAINLY_CONFIRM_DB_NAME must match ${dbName}.`)
    }
    if (isRuntimeUsername(parsed.username)) {
      throw new Error(`Live ${mode} blocked: attainly_runtime is least-privilege runtime-only; use maintenance role.`)
    }
    const projectRef = process.env.ATTAINLY_CONFIRM_SUPABASE_PROJECT_REF
    if (!projectRef) {
      throw new Error(`Live ${mode} blocked: ATTAINLY_CONFIRM_SUPABASE_PROJECT_REF is required.`)
    }
    const approvedProjectRef = process.env.ATTAINLY_APPROVED_SUPABASE_PROJECT_REF
    if (approvedProjectRef && approvedProjectRef.toLowerCase() !== projectRef.toLowerCase()) {
      throw new Error(
        `Live ${mode} blocked: Supabase project reference "${projectRef}" does not match approved project "${approvedProjectRef}".`,
      )
    }
    const connectionProjectRef = extractSupabaseProjectRefFromConnection(parsed)
    if (connectionProjectRef && connectionProjectRef.toLowerCase() !== projectRef.toLowerCase()) {
      throw new Error(
        `Live ${mode} blocked: Supabase project reference mismatch (confirmed "${projectRef}" !== connection identity "${connectionProjectRef}").`,
      )
    }
    const envSupabaseRef =
      extractSupabaseProjectRefFromUrl(process.env.NEXT_PUBLIC_SUPABASE_URL) ??
      extractSupabaseProjectRefFromUrl(process.env.SUPABASE_URL)
    if (envSupabaseRef && envSupabaseRef.toLowerCase() !== projectRef.toLowerCase()) {
      throw new Error(
        `Live ${mode} blocked: Supabase project reference "${projectRef}" does not match SUPABASE_URL project "${envSupabaseRef}".`,
      )
    }
    const approvedSystemId = process.env.ATTAINLY_APPROVED_DB_SYSTEM_IDENTIFIER
    if (!approvedSystemId) {
      throw new Error(
        `Live ${mode} blocked: ATTAINLY_APPROVED_DB_SYSTEM_IDENTIFIER is required for independent database identity verification.`,
      )
    }
    const targetFingerprint = computeTargetFingerprint(
      parsed.hostname,
      parsed.port,
      dbName,
      projectRef,
      approvedSystemId,
    )
    const approvedFingerprint = process.env.ATTAINLY_APPROVED_TARGET_FINGERPRINT
    if (approvedFingerprint && approvedFingerprint !== targetFingerprint) {
      throw new Error(
        `Live ${mode} blocked: target fingerprint mismatch (computed "${targetFingerprint}" !== approved "${approvedFingerprint}").`,
      )
    }
    return {
      connectionString: url,
      host: parsed.hostname,
      port: parsed.port || '5432',
      database: dbName,
      projectRef,
      approvedSystemIdentifier: approvedSystemId,
      targetFingerprint,
      isLive: true,
      dryRun,
    }
  }

  const localUrl = process.env.ATTAINLY_PG17_TEST_URL
  if (!localUrl) {
    throw new Error('ATTAINLY_PG17_TEST_URL is required (no silent fallback to DATABASE_URL).')
  }
  const parsed = new URL(localUrl)
  if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname)) {
    throw new Error(
      `Non-live ${mode} blocked: ATTAINLY_PG17_TEST_URL must point to localhost/127.0.0.1 (got ${parsed.hostname}).`,
    )
  }
  const dbName = parsed.pathname.replace(/^\/+/, '')
  return {
    connectionString: localUrl,
    host: parsed.hostname,
    port: parsed.port || '5432',
    database: dbName,
    targetFingerprint: computeTargetFingerprint(parsed.hostname, parsed.port, dbName),
    isLive: false,
    dryRun,
  }
}

export async function verifyConnectedMaintenanceTarget(
  prisma: PrismaClient,
  target: ResolvedSeedTarget,
): Promise<void> {
  if (typeof (prisma as unknown as { $queryRawUnsafe?: unknown }).$queryRawUnsafe !== 'function') return
  const rows = await prisma.$queryRawUnsafe<Array<{ usr: string; db: string }>>(
    `SELECT current_user AS usr, current_database() AS db`,
  )
  const actualUser = rows[0]?.usr ?? ''
  const actualDb = rows[0]?.db ?? ''
  if (target.isLive && isRuntimeUsername(actualUser)) {
    throw new Error(`Live operation blocked: connected role "${actualUser}" is runtime-only.`)
  }
  if (actualDb && actualDb !== target.database) {
    throw new Error(`Target mismatch: connected database "${actualDb}" !== expected "${target.database}".`)
  }
  // Verify PG cluster system_identifier against independently approved identity in live mode
  let sid: string | undefined
  try {
    const sysRows = await prisma.$queryRawUnsafe<Array<{ sid: string }>>(
      `SELECT system_identifier::text AS sid FROM pg_control_system()`,
    )
    sid = sysRows[0]?.sid
  } catch (err) {
    if (target.isLive) {
      throw new Error(
        `Live operation blocked: unable to verify pg_control_system() system_identifier (${err instanceof Error ? err.message : String(err)}).`,
      )
    }
  }
  if (target.isLive) {
    if (!sid || !target.approvedSystemIdentifier || sid !== target.approvedSystemIdentifier) {
      throw new Error(
        `Target mismatch: connected cluster system_identifier "${sid ?? 'unknown'}" !== approved "${target.approvedSystemIdentifier ?? 'unset'}".`,
      )
    }
  }
  if (sid) {
    target.targetFingerprint = computeTargetFingerprint(
      target.host,
      target.port,
      target.database,
      target.projectRef,
      sid,
    )
  }
}
