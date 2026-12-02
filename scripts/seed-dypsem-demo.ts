import { config as loadDotenv } from 'dotenv'
loadDotenv({ path: '.env.local' })
loadDotenv({ path: '.env' })
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import { resolvePgConnectionConfig } from '../lib/server/db-tls'
import { generateDypsemDemoDataset } from '../lib/demo-seed/generator'
import { validateDypsemDataset } from '../lib/demo-seed/validator'

async function main() {
  const url = process.env.ATTAINLY_PG17_TEST_URL ?? process.env.DATABASE_URL
  if (!url) throw new Error('ATTAINLY_PG17_TEST_URL or DATABASE_URL is required.')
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
