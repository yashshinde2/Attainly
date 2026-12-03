import { config as loadDotenv } from 'dotenv'
loadDotenv({ path: '.env.local' })
loadDotenv({ path: '.env' })
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import { resolvePgConnectionConfig } from '../lib/server/db-tls'
import { DEFAULT_DEMO_SEED_CONFIG } from '../lib/demo-seed/config'
import { cleanupDypsemDemoDataset } from '../lib/demo-seed/cleanup'

async function main() {
  const args = process.argv.slice(2)
  const dryRun = args.includes('--dry-run')
  const isLive = args.includes('--target-live')
  let url = process.env.ATTAINLY_PG17_TEST_URL
  if (isLive) {
    const confirmFlag = `--confirm-institution=${DEFAULT_DEMO_SEED_CONFIG.institution.slug}`
    if (!args.includes(confirmFlag) || process.env.ATTAINLY_ALLOW_LIVE_DEMO_CLEANUP !== 'true') {
      throw new Error(`Live cleanup blocked: requires ${confirmFlag} and ATTAINLY_ALLOW_LIVE_DEMO_CLEANUP=true.`)
    }
    url = process.env.DATABASE_URL
  }
  if (!url) throw new Error('ATTAINLY_PG17_TEST_URL is required (no silent fallback to DATABASE_URL).')

  const pgConfig = resolvePgConnectionConfig(url)
  const pool = new Pool({
    connectionString: pgConfig.connectionString,
    ...(pgConfig.ssl ? { ssl: pgConfig.ssl } : {}),
    max: 5,
  })
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
  try {
    const res = await cleanupDypsemDemoDataset(prisma, { dryRun })
    console.log(JSON.stringify(res))
  } finally {
    await prisma.$disconnect()
    await pool.end()
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
