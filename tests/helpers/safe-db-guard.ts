import { Client } from 'pg'

const ALLOWED_LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])
const DISPOSABLE_DB_PATTERN = /(test|rehearsal|scratch|ci|_13d)/i

interface ParsedTarget {
  host: string
  port: string
  database: string
}

function parseSafeTarget(label: string, rawUrl: string): ParsedTarget {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    throw new Error(`[safe-db-guard] ${label} is not a valid PostgreSQL connection URL.`)
  }
  const host = url.hostname.toLowerCase()
  if (!ALLOWED_LOOPBACK_HOSTS.has(host)) {
    throw new Error(
      `[safe-db-guard] Refusing to mutate non-loopback host "${host}" from ${label}.`,
    )
  }
  const database = url.pathname.replace(/^\/+/, '').split('?')[0] ?? ''
  if (!database || !DISPOSABLE_DB_PATTERN.test(database)) {
    throw new Error(
      `[safe-db-guard] Refusing to mutate non-disposable database "${database || '(empty)'}" from ${label}.`,
    )
  }
  return {
    host: host === 'localhost' ? '127.0.0.1' : host,
    port: url.port || '5432',
    database,
  }
}

/**
 * Validates that runtime and admin PostgreSQL URLs target the exact same
 * isolated loopback server and disposable database, and verifies live
 * current_database() and inet_server_port() before any test mutation.
 * Never logs or exposes credentials.
 */
export async function assertSafeDisposablePgTargets(
  runtimeUrl: string,
  adminUrl: string,
): Promise<{ database: string; port: number }> {
  const runtimeTarget = parseSafeTarget('RUNTIME_URL', runtimeUrl)
  const adminTarget = parseSafeTarget('ADMIN_URL', adminUrl)

  if (
    runtimeTarget.host !== adminTarget.host ||
    runtimeTarget.port !== adminTarget.port ||
    runtimeTarget.database !== adminTarget.database
  ) {
    throw new Error(
      `[safe-db-guard] Runtime (${runtimeTarget.host}:${runtimeTarget.port}/${runtimeTarget.database}) and admin (${adminTarget.host}:${adminTarget.port}/${adminTarget.database}) targets do not match.`,
    )
  }

  const client = new Client({ connectionString: adminUrl })
  await client.connect()
  try {
    const res = await client.query<{ db: string; port: number | null }>(
      `SELECT current_database() AS db, inet_server_port() AS port`,
    )
    const liveDb = res.rows[0]?.db ?? ''
    const livePort = res.rows[0]?.port ?? 0
    if (liveDb !== runtimeTarget.database) {
      throw new Error(
        `[safe-db-guard] Connected database "${liveDb}" does not match expected disposable database "${runtimeTarget.database}".`,
      )
    }
    if (!DISPOSABLE_DB_PATTERN.test(liveDb)) {
      throw new Error(
        `[safe-db-guard] Live database "${liveDb}" is not recognized as disposable.`,
      )
    }
    return { database: liveDb, port: livePort }
  } finally {
    await client.end()
  }
}
