import { config as loadDotenv } from 'dotenv'
loadDotenv({ path: '.env.local' })
loadDotenv({ path: '.env' })
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import { resolvePgConnectionConfig } from '../lib/server/db-tls'
import { DEFAULT_DEMO_SEED_CONFIG } from '../lib/demo-seed/config'
import { generateDypsemDemoDataset } from '../lib/demo-seed/generator'
import { validateDypsemDataset } from '../lib/demo-seed/validator'

function resolveSafeTargetUrl(args: string[]): string {
  const isLive = args.includes('--target-live') || process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED === 'true'
  const dryRun = args.includes('--dry-run')
  if (isLive) {
    const confirmFlag = `--confirm-institution=${DEFAULT_DEMO_SEED_CONFIG.institution.slug}`
    if (
      !args.includes('--target-live') ||
      !args.includes(confirmFlag) ||
      process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED !== 'true' ||
      process.env.ATTAINLY_ALLOW_DEMO_SEED !== 'true'
    ) {
      throw new Error(
        `Live seed blocked: requires --target-live, ${confirmFlag}, ATTAINLY_ALLOW_LIVE_DEMO_SEED=true, and ATTAINLY_ALLOW_DEMO_SEED=true.`,
      )
    }
    const targetUrl = process.env.DIRECT_URL || process.env.DATABASE_URL
    if (!targetUrl) throw new Error('DIRECT_URL or DATABASE_URL is required for --target-live.')
    const parsed = new URL(targetUrl)
    const confirmHost = process.env.ATTAINLY_CONFIRM_DB_HOST
    if (!confirmHost || confirmHost !== parsed.hostname) {
      throw new Error(`Live seed blocked: ATTAINLY_CONFIRM_DB_HOST must match target DB host (${parsed.hostname}).`)
    }
    if (decodeURIComponent(parsed.username) === 'attainly_runtime') {
      throw new Error('Live seed blocked: attainly_runtime is least-privilege runtime-only; supply an authorized maintenance connection.')
    }
    if (dryRun) {
      console.log(`[DRY-RUN] Verified live target flags for host=${parsed.hostname}; no writes executed.`)
      process.exit(0)
    }
    return targetUrl
  }

  // AUD-11: Default strictly to isolated local PG17 test URL; never fall back to DATABASE_URL
  const url = process.env.ATTAINLY_PG17_TEST_URL
  if (!url) {
    throw new Error('ATTAINLY_PG17_TEST_URL is required (no silent fallback to DATABASE_URL).')
  }
  return url
}

async function main() {
  const args = process.argv.slice(2)
  const url = resolveSafeTargetUrl(args)
  const pgConfig = resolvePgConnectionConfig(url)
  const pool = new Pool({
    connectionString: pgConfig.connectionString,
    ...(pgConfig.ssl ? { ssl: pgConfig.ssl } : {}),
    max: 5,
  })
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
  try {
    const res = await generateDypsemDemoDataset(prisma)
    const validation = await validateDypsemDataset(prisma)
    console.log(JSON.stringify({ durationMs: res.durationMs, counts: res.manifest.counts, validation }, null, 2))
    if (!validation.ok) process.exitCode = 1
  } finally {
    await prisma.$disconnect()
    await pool.end()
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
