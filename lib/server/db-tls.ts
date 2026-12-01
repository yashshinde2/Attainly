import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { ConnectionOptions } from 'node:tls'
import { fileURLToPath } from 'node:url'

// Public Supabase Root 2021 CA (no private keys); matches certificates/prod-ca-2021.crt.
// Used as fallback if serverless output file tracing relocates the working directory.
export const SUPABASE_ROOT_2021_CA_PEM = `-----BEGIN CERTIFICATE-----
MIIDxDCCAqygAwIBAgIUbLxMod62P2ktCiAkxnKJwtE9VPYwDQYJKoZIhvcNAQEL
BQAwazELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5l
dyBDYXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJh
c2UgUm9vdCAyMDIxIENBMB4XDTIxMDQyODEwNTY1M1oXDTMxMDQyNjEwNTY1M1ow
azELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5ldyBD
YXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJhc2Ug
Um9vdCAyMDIxIENBMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAqQXW
QyHOB+qR2GJobCq/CBmQ40G0oDmCC3mzVnn8sv4XNeWtE5XcEL0uVih7Jo4Dkx1Q
DmGHBH1zDfgs2qXiLb6xpw/CKQPypZW1JssOTMIfQppNQ87K75Ya0p25Y3ePS2t2
GtvHxNjUV6kjOZjEn2yWEcBdpOVCUYBVFBNMB4YBHkNRDa/+S4uywAoaTWnCJLUi
cvTlHmMw6xSQQn1UfRQHk50DMCEJ7Cy1RxrZJrkXXRP3LqQL2ijJ6F4yMfh+Gyb4
O4XajoVj/+R4GwywKYrrS8PrSNtwxr5StlQO8zIQUSMiq26wM8mgELFlS/32Uclt
NaQ1xBRizkzpZct9DwIDAQABo2AwXjALBgNVHQ8EBAMCAQYwHQYDVR0OBBYEFKjX
uXY32CztkhImng4yJNUtaUYsMB8GA1UdIwQYMBaAFKjXuXY32CztkhImng4yJNUt
aUYsMA8GA1UdEwEB/wQFMAMBAf8wDQYJKoZIhvcNAQELBQADggEBAB8spzNn+4VU
tVxbdMaX+39Z50sc7uATmus16jmmHjhIHz+l/9GlJ5KqAMOx26mPZgfzG7oneL2b
VW+WgYUkTT3XEPFWnTp2RJwQao8/tYPXWEJDc0WVQHrpmnWOFKU/d3MqBgBm5y+6
jB81TU/RG2rVerPDWP+1MMcNNy0491CTL5XQZ7JfDJJ9CCmXSdtTl4uUQnSuv/Qx
Cea13BX2ZgJc7Au30vihLhub52De4P/4gonKsNHYdbWjg7OWKwNv/zitGDVDB9Y2
CMTyZKG3XEu5Ghl1LEnI3QmEKsqaCLv12BnVjbkSeZsMnevJPs1Ye6TjjJwdik5P
o/bKiIz+Fq8=
-----END CERTIFICATE-----`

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
  const candidates = configuredPath
    ? [path.isAbsolute(configuredPath) ? configuredPath : path.resolve(process.cwd(), configuredPath)]
    : [
        path.resolve(process.cwd(), 'certificates', 'prod-ca-2021.crt'),
        path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'certificates', 'prod-ca-2021.crt'),
      ]

  const candidatePath = candidates.find((p) => existsSync(p))
  if (!candidatePath) {
    if (!configuredPath) {
      return SUPABASE_ROOT_2021_CA_PEM
    }
    throw new Error(`Database TLS CA certificate not found at ${candidates[0]}.`)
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
