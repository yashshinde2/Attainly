import 'dotenv/config'
import { Pool } from 'pg'
import { resolvePgConnectionConfig } from '../lib/server/db-tls'

async function main() {
  const connectionString = process.env.DIRECT_URL ?? process.env.ATTAINLY_PG17_ADMIN_URL ?? process.env.DATABASE_URL
  if (!connectionString) {
    throw new Error('DIRECT_URL, ATTAINLY_PG17_ADMIN_URL, or DATABASE_URL is required.')
  }

  const resolved = resolvePgConnectionConfig(connectionString)
  const pool = new Pool({ ...resolved, max: 1 })
  try {
    const checks = [
      {
        name: 'User(institution_id, LOWER(BTRIM(email)))',
        sql: `SELECT COUNT(*)::int AS groups FROM (
          SELECT institution_id, LOWER(BTRIM(email)) AS k FROM "User" GROUP BY 1, 2 HAVING COUNT(*) > 1
        ) t`,
      },
      {
        name: 'StudentProfile(institution_id, UPPER(BTRIM(enrollmentNumber)))',
        sql: `SELECT COUNT(*)::int AS groups FROM (
          SELECT institution_id, UPPER(BTRIM("enrollmentNumber")) AS k FROM "StudentProfile"
          WHERE "enrollmentNumber" IS NOT NULL AND BTRIM("enrollmentNumber") <> ''
          GROUP BY 1, 2 HAVING COUNT(*) > 1
        ) t`,
      },
      {
        name: 'FacultyProfile(institution_id, UPPER(BTRIM(employeeId)))',
        sql: `SELECT COUNT(*)::int AS groups FROM (
          SELECT institution_id, UPPER(BTRIM("employeeId")) AS k FROM "FacultyProfile"
          WHERE "employeeId" IS NOT NULL AND BTRIM("employeeId") <> ''
          GROUP BY 1, 2 HAVING COUNT(*) > 1
        ) t`,
      },
      {
        name: 'FacultyTeachingLoad(subjectCode)',
        sql: `SELECT COUNT(*)::int AS groups FROM (
          SELECT institution_id, "facultyProfileId", "academicYear", semester, UPPER(BTRIM("subjectCode")) AS k
          FROM "FacultyTeachingLoad"
          WHERE "subjectCode" IS NOT NULL AND BTRIM("subjectCode") <> ''
          GROUP BY 1, 2, 3, 4, 5 HAVING COUNT(*) > 1
        ) t`,
      },
      {
        name: 'FacultyTeachingLoad(subjectName)',
        sql: `SELECT COUNT(*)::int AS groups FROM (
          SELECT institution_id, "facultyProfileId", "academicYear", semester, LOWER(BTRIM("subjectName")) AS k
          FROM "FacultyTeachingLoad"
          GROUP BY 1, 2, 3, 4, 5 HAVING COUNT(*) > 1
        ) t`,
      },
    ]

    let hasCollision = false
    for (const check of checks) {
      const res = await pool.query<{ groups: number }>(check.sql)
      const groups = res.rows[0]?.groups ?? 0
      console.log(`${check.name}: ${groups} collision group(s)`)
      if (groups > 0) hasCollision = true
    }

    if (hasCollision) {
      process.exitCode = 1
    }
  } finally {
    await pool.end()
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
