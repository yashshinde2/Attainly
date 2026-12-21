export interface EnvValidationResult {
  ok: boolean
  environment: string
  missing: string[]
  warnings: string[]
}

/**
 * Resolves the active Vercel Private Blob read-write token from either the standard
 * BLOB_READ_WRITE_TOKEN or the project-scoped ATTAINLY_READ_WRITE_TOKEN env var.
 * Returns null if neither is configured or both are blank.
 */
export function resolveBlobReadWriteToken(): string | null {
  const standard = process.env.BLOB_READ_WRITE_TOKEN?.trim()
  if (standard) return standard
  const attainly = process.env.ATTAINLY_READ_WRITE_TOKEN?.trim()
  if (attainly) return attainly
  return null
}

export function validateServerEnv(): EnvValidationResult {
  const environment = process.env.ATTAINLY_ENV ?? process.env.NODE_ENV ?? 'development'
  const isProdLike = environment === 'production' || environment === 'staging'
  const missing: string[] = []
  const warnings: string[] = []

  if (!process.env.DATABASE_URL && !process.env.POSTGRES_PRISMA_URL) {
    missing.push('DATABASE_URL (or POSTGRES_PRISMA_URL)')
  }
  const authSecret = process.env.NEXTAUTH_SECRET ?? process.env.AUTH_SECRET
  if (!authSecret) {
    missing.push('NEXTAUTH_SECRET (or AUTH_SECRET)')
  } else if (isProdLike && authSecret.trim().length < 32) {
    missing.push('NEXTAUTH_SECRET (must be at least 32 characters in staging/production)')
  }

  if (isProdLike) {
    if (!process.env.NEXTAUTH_URL) {
      missing.push('NEXTAUTH_URL')
    } else if (!process.env.NEXTAUTH_URL.startsWith('https://')) {
      warnings.push('NEXTAUTH_URL should use https:// in staging/production.')
    }
    if (!resolveBlobReadWriteToken()) {
      missing.push('BLOB_READ_WRITE_TOKEN (or ATTAINLY_READ_WRITE_TOKEN)')
    }
    if (!process.env.CRON_SECRET?.trim()) {
      missing.push('CRON_SECRET')
    }
    const scanMode = process.env.ATTAINLY_SCAN_MODE?.trim().toLowerCase()
    if (!scanMode) {
      warnings.push('ATTAINLY_SCAN_MODE is unset; defaulting to "off" (uploads stored NOT_SCANNED, downloaded as attachment).')
    } else if (scanMode === 'clamav-http' && !process.env.ATTAINLY_CLAMAV_HTTP_URL?.trim()) {
      missing.push('ATTAINLY_CLAMAV_HTTP_URL (required when ATTAINLY_SCAN_MODE=clamav-http)')
    } else if (scanMode !== 'off' && scanMode !== 'clamav-http') {
      warnings.push(`ATTAINLY_SCAN_MODE="${scanMode}" is unrecognized; defaulting to "off".`)
    }
  } else {
    if (!resolveBlobReadWriteToken()) {
      warnings.push('BLOB_READ_WRITE_TOKEN / ATTAINLY_READ_WRITE_TOKEN unset; using local tmp blob storage (dev/test only).')
    }
  }

  return {
    ok: missing.length === 0,
    environment,
    missing,
    warnings,
  }
}

export function assertProductionSafeForDestructiveScript(scriptName: string): void {
  const envName = process.env.ATTAINLY_ENV ?? process.env.NODE_ENV ?? 'development'
  if (envName === 'production') {
    throw new Error(`${scriptName} is strictly blocked in production environments.`)
  }
}
