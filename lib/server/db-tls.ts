import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { ConnectionOptions } from 'node:tls'

const SSL_QUERY_PARAMS = ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'sslcrl', 'uselibpqcompat']
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

export interface ResolvedPgTlsConfig {
  connectionString: string
  hostname: string
  port: number
  isLoopback: boolean
  ssl: ConnectionOptions | undefined
}

export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase())
}

export function resolveSupabaseCaPem(env: NodeJS.ProcessEnv = process.env): string {
  const inlinePem = env.DATABASE_SSL_CA_PEM?.trim()
  if (inlinePem) {
    if (/PRIVATE KEY/i.test(inlinePem)) {
      throw new Error('DATABASE_SSL_CA_PEM must contain only public CA certificate(s), never private keys.')
    }
    return inlinePem.replace(/\\n/g, '\n')
  }

  const configuredPath = env.DATABASE_SSL_CA_PATH?.trim()
  const candidatePath = configuredPath
    ? path.isAbsolute(configuredPath)
      ? configuredPath
      : path.resolve(process.cwd(), configuredPath)
    : path.resolve(process.cwd(), 'certificates', 'prod-ca-2021.crt')

  if (!existsSync(candidatePath)) {
    throw new Error(`Database TLS CA certificate not found at ${candidatePath}.`)
  }

  const pem = readFileSync(candidatePath, 'utf8')
  if (/PRIVATE KEY/i.test(pem)) {
    throw new Error(`Database TLS CA file ${candidatePath} must not contain private keys.`)
  }
  if (!pem.includes('-----BEGIN CERTIFICATE-----')) {
    throw new Error(`Database TLS CA file ${candidatePath} does not contain a valid PEM certificate.`)
  }
  return pem
}

/**
 * Resolves a fail-closed, certificate-and-hostname-verified PostgreSQL TLS config for node-postgres (`pg`).
 * Strips `sslmode` / `sslrootcert` query parameters for remote hosts so `pg-connection-string` cannot
 * overwrite the explicit `ssl: { ca, rejectUnauthorized: true }` object.
 */
export function resolvePgConnectionConfig(
  rawConnectionString: string,
  env: NodeJS.ProcessEnv = process.env,
): ResolvedPgTlsConfig {
  let parsed: URL
  try {
    parsed = new URL(rawConnectionString)
  } catch {
    throw new Error('Invalid PostgreSQL connection string.')
  }

  const hostname = parsed.hostname
  const port = parsed.port ? Number(parsed.port) : 5432
  const loopback = isLoopbackHost(hostname)
  const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase() ?? null

  if (loopback) {
    if (env.VERCEL === '1' || env.VERCEL_ENV === 'production') {
      throw new Error(`Loopback database host "${hostname}" is forbidden in Vercel production runtime.`)
    }
    return {
      connectionString: rawConnectionString,
      hostname,
      port,
      isLoopback: true,
      ssl: undefined,
    }
  }

  if (sslMode && sslMode !== 'verify-full') {
    throw new Error(
      `Unsupported or insecure PostgreSQL sslmode="${sslMode}" for remote host "${hostname}". Only sslmode=verify-full is permitted.`,
    )
  }

  const ca = resolveSupabaseCaPem(env)

  for (const param of SSL_QUERY_PARAMS) {
    parsed.searchParams.delete(param)
  }

  return {
    connectionString: parsed.toString(),
    hostname,
    port,
    isLoopback: false,
    ssl: {
      ca,
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2',
    },
  }
}
