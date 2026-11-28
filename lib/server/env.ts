export interface EnvValidationResult {
  ok: boolean
  environment: string
  missing: string[]
  warnings: string[]
}

export function validateServerEnv(): EnvValidationResult {
  const environment = process.env.ATTAINLY_ENV ?? process.env.NODE_ENV ?? 'development'
  const isProdLike = environment === 'production' || environment === 'staging'
  const missing: string[] = []
  const warnings: string[] = []

  if (!process.env.DATABASE_URL && !process.env.POSTGRES_PRISMA_URL) {
    missing.push('DATABASE_URL (or POSTGRES_PRISMA_URL)')
  }
  if (!process.env.NEXTAUTH_SECRET && !process.env.AUTH_SECRET) {
    missing.push('NEXTAUTH_SECRET (or AUTH_SECRET)')
  }

  if (isProdLike) {
    if (!process.env.NEXTAUTH_URL) {
      missing.push('NEXTAUTH_URL')
    } else if (!process.env.NEXTAUTH_URL.startsWith('https://')) {
      warnings.push('NEXTAUTH_URL should use https:// in staging/production.')
    }
    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      missing.push('BLOB_READ_WRITE_TOKEN')
    }
    if (!process.env.CRON_SECRET) {
      warnings.push('CRON_SECRET is not set; scheduled worker endpoints should be protected.')
    }
  } else {
    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      warnings.push('BLOB_READ_WRITE_TOKEN unset; using local tmp blob storage (dev/test only).')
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
