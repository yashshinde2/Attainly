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
import {
  resolveSeedOrCleanupTarget,
  verifyConnectedMaintenanceTarget,
} from '../lib/demo-seed/target-guard'

async function main() {
  const args = process.argv.slice(2)
  const target = resolveSeedOrCleanupTarget(args, 'seed')
  const pgConfig = resolvePgConnectionConfig(target.connectionString)
  const pool = new Pool({
    connectionString: pgConfig.connectionString,
    ...(pgConfig.ssl ? { ssl: pgConfig.ssl } : {}),
    max: 5,
  })
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
  try {
    await verifyConnectedMaintenanceTarget(prisma, target)
    const res = await generateDypsemDemoDataset(prisma, DEFAULT_DEMO_SEED_CONFIG, {
      dryRun: target.dryRun,
      includeControlTenant: !target.isLive,
      targetFingerprint: target.targetFingerprint,
      targetHost: target.host,
      targetDatabase: target.database,
      ...(process.env.ATTAINLY_DEMO_MANIFEST_PATH ? { manifestPath: process.env.ATTAINLY_DEMO_MANIFEST_PATH } : {}),
    })
    if (target.dryRun) {
      console.log(JSON.stringify({ dryRun: true, target: { host: target.host, database: target.database }, counts: res.manifest.counts }, null, 2))
      return
    }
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
