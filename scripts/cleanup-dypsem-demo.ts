import { config as loadDotenv } from 'dotenv'
loadDotenv({ path: '.env.local' })
loadDotenv({ path: '.env' })
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import { resolvePgConnectionConfig } from '../lib/server/db-tls'
import { cleanupDypsemDemoDataset } from '../lib/demo-seed/cleanup'
import {
  resolveSeedOrCleanupTarget,
  verifyConnectedMaintenanceTarget,
} from '../lib/demo-seed/target-guard'

async function main() {
  const args = process.argv.slice(2)
  const target = resolveSeedOrCleanupTarget(args, 'cleanup')
  const pgConfig = resolvePgConnectionConfig(target.connectionString)
  const pool = new Pool({
    connectionString: pgConfig.connectionString,
    ...(pgConfig.ssl ? { ssl: pgConfig.ssl } : {}),
    max: 5,
  })
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
  try {
    await verifyConnectedMaintenanceTarget(prisma, target)
    const res = await cleanupDypsemDemoDataset(prisma, {
      dryRun: target.dryRun,
      expectedTargetFingerprint: target.targetFingerprint,
    })
    console.log(JSON.stringify(res, null, 2))
  } finally {
    await prisma.$disconnect()
    await pool.end()
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
