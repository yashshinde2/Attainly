import { config as loadDotenv } from 'dotenv'
loadDotenv({ path: '.env.local' })
loadDotenv({ path: '.env' })
import { Pool } from 'pg'
import { resolvePgConnectionConfig } from '../lib/server/db-tls'
import {
  REQUIRED_APPLICATION_COLUMNS,
  REQUIRED_APPLICATION_TABLES,
} from '../lib/server/schema-readiness'

const REQUIRED_INDEXES = [
  'AuthSession_pkey',
  'AuthSession_institution_id_userId_revokedAt_idx',
  'AuthSession_expiresAt_idx',
]

const REQUIRED_FKS = ['AuthSession_institution_id_userId_fkey']

async function main() {
  const connUrl = process.env.DATABASE_URL ?? process.env.DIRECT_URL
  if (!connUrl) {
    console.error(JSON.stringify({ ready: false, error: 'Missing DATABASE_URL / DIRECT_URL' }))
    process.exit(1)
  }

  const pgConfig = resolvePgConnectionConfig(connUrl)
  const pool = new Pool({
    connectionString: pgConfig.connectionString,
    ...(pgConfig.ssl ? { ssl: pgConfig.ssl } : {}),
    max: 1,
  })

  try {
    const tables = await pool.query<{ table_name: string }>(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    `)
    const tableSet = new Set(tables.rows.map((r) => r.table_name))
    const missingTables = REQUIRED_APPLICATION_TABLES.filter((t) => !tableSet.has(t))

    const cols = await pool.query<{ table_name: string; column_name: string }>(`
      SELECT table_name, column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
    `)
    const colSet = new Set(cols.rows.map((r) => `${r.table_name}.${r.column_name}`))
    const missingColumns = REQUIRED_APPLICATION_COLUMNS
      .filter(({ table, column }) => !colSet.has(`${table}.${column}`))
      .map(({ table, column }) => `${table}.${column}`)

    const idxs = await pool.query<{ indexname: string }>(`
      SELECT indexname FROM pg_indexes WHERE schemaname = 'public'
    `)
    const idxSet = new Set(idxs.rows.map((r) => r.indexname))
    const missingIndexes = REQUIRED_INDEXES.filter((i) => !idxSet.has(i))

    const fks = await pool.query<{ conname: string }>(`
      SELECT conname FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace
    `)
    const fkSet = new Set(fks.rows.map((r) => r.conname))
    const missingForeignKeys = REQUIRED_FKS.filter((f) => !fkSet.has(f))

    const rtCheck = await pool.query<{ can_select: boolean; can_insert: boolean; can_update: boolean; can_delete: boolean }>(`
      SELECT
        has_table_privilege('attainly_runtime', 'public."AuthSession"', 'SELECT') AS can_select,
        has_table_privilege('attainly_runtime', 'public."AuthSession"', 'INSERT') AS can_insert,
        has_table_privilege('attainly_runtime', 'public."AuthSession"', 'UPDATE') AS can_update,
        has_table_privilege('attainly_runtime', 'public."AuthSession"', 'DELETE') AS can_delete
    `).catch(() => ({ rows: [] }))

    const rtPrivsOk =
      rtCheck.rows.length === 1 &&
      rtCheck.rows[0].can_select === true &&
      rtCheck.rows[0].can_insert === true &&
      rtCheck.rows[0].can_update === true &&
      rtCheck.rows[0].can_delete === false

    const ready =
      missingTables.length === 0 &&
      missingColumns.length === 0 &&
      missingIndexes.length === 0 &&
      missingForeignKeys.length === 0 &&
      (rtCheck.rows.length === 0 || rtPrivsOk)

    console.log(
      JSON.stringify(
        {
          ready,
          missingTables,
          missingColumns,
          missingIndexes,
          missingForeignKeys,
          runtimeAuthSessionPrivilegesOk: rtCheck.rows.length ? rtPrivsOk : 'role_not_checked',
        },
        null,
        2,
      ),
    )

    if (!ready) process.exitCode = 1
  } finally {
    await pool.end()
  }
}

main().catch((err) => {
  console.error(JSON.stringify({ ready: false, error: err?.code ?? 'CHECK_FAILED' }))
  process.exit(1)
})
