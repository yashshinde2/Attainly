import { config as loadDotenv } from 'dotenv'
import { validateServerEnv } from '../lib/server/env'

loadDotenv({ path: '.env.local' })
loadDotenv({ path: '.env' })

const result = validateServerEnv()
console.log(
  JSON.stringify(
    {
      ok: result.ok,
      environment: result.environment,
      missing: result.missing,
      warnings: result.warnings,
    },
    null,
    2,
  ),
)

if (!result.ok) {
  process.exit(1)
}
