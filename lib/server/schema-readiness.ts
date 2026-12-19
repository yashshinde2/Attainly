import 'server-only'
import { prisma } from '@/lib/server/db'

export const REQUIRED_APPLICATION_TABLES = [
  'Institution',
  'User',
  'Role',
  'Permission',
  'RolePermission',
  'Department',
  'Course',
  'StudentProfile',
  'FacultyProfile',
  'FacultyTeachingLoad',
  'Achievement',
  'Event',
  'EventParticipation',
  'Document',
  'AuthSession',
  'RateLimitBucket',
] as const

export const REQUIRED_APPLICATION_COLUMNS: Array<{ table: string; column: string }> = [
  { table: 'FacultyTeachingLoad', column: 'divisionCode' },
  { table: 'AuthSession', column: 'issuedAt' },
  { table: 'AuthSession', column: 'lastActivityAt' },
  { table: 'AuthSession', column: 'expiresAt' },
  { table: 'AuthSession', column: 'revokedAt' },
]

export interface SchemaReadinessResult {
  ready: boolean
  missingTables: string[]
  missingColumns: string[]
}

/**
 * Private read-only schema compatibility check verifying required tables and columns
 * before deployment or during maintenance diagnostics. Never exposes connection info.
 */
export async function checkApplicationSchemaReadiness(): Promise<SchemaReadinessResult> {
  const tables = await prisma.$queryRaw<Array<{ table_name: string }>>`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_type = 'BASE TABLE'
  `
  const tableSet = new Set(tables.map((t) => t.table_name))
  const missingTables = REQUIRED_APPLICATION_TABLES.filter((name) => !tableSet.has(name))

  const cols = await prisma.$queryRaw<Array<{ table_name: string; column_name: string }>>`
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
  `
  const colSet = new Set(cols.map((c) => `${c.table_name}.${c.column_name}`))
  const missingColumns = REQUIRED_APPLICATION_COLUMNS
    .filter(({ table, column }) => !colSet.has(`${table}.${column}`))
    .map(({ table, column }) => `${table}.${column}`)

  return {
    ready: missingTables.length === 0 && missingColumns.length === 0,
    missingTables,
    missingColumns,
  }
}
