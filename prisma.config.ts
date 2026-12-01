import { config as loadDotenv } from 'dotenv'
import { defineConfig, env } from 'prisma/config'

loadDotenv({ path: '.env.local' })
loadDotenv({ path: '.env.development.local' })
loadDotenv({ path: '.env' })

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: process.env.DIRECT_URL || env('DATABASE_URL'),
  },
})
