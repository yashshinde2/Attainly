import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const REPO_ROOT = process.cwd()

const P01_HARDENED_TABLES = new Set([
  'AcademicYear',
  'AccessGrant',
  'AccessGrantAuditLog',
  'AccessGrantCapability',
  'Achievement',
  'AchievementCategoryConfig',
  'AdminReminderRule',
  'AuthSession',
  'Batch',
  'CanonicalPublication',
  'Course',
  'CriterionTag',
  'CustomFieldDefinition',
  'CustomFieldValue',
  'DataCollectionRequest',
  'DataCollectionTemplate',
  'Department',
  'Document',
  'Event',
  'EventCategoryConfig',
  'EventParticipation',
  'ExportJob',
  'FacultyCertification',
  'FacultyConsultancy',
  'FacultyContribution',
  'FacultyDevelopmentProgram',
  'FacultyEducation',
  'FacultyExperience',
  'FacultyLifecycleEvent',
  'FacultyPatent',
  'FacultyProfile',
  'FacultyProject',
  'FacultyResearchGrant',
  'FacultyResearchPaper',
  'FacultyTeachingLoad',
  'GitHubConnection',
  'GitHubContributionCache',
  'GitHubOAuthTransaction',
  'GitHubProjectSource',
  'ImportJob',
  'ImportJobRow',
  'InspectionCollection',
  'Institution',
  'InstitutionConfig',
  'LifecycleTransitionBatch',
  'Permission',
  'PublicationContributor',
  'RateLimitBucket',
  'ReportSnapshot',
  'ReviewerAssignmentRule',
  'Role',
  'RolePermission',
  'SavedReport',
  'StudentCertification',
  'StudentEducation',
  'StudentGraduateOutcome',
  'StudentInternship',
  'StudentLifecycleEvent',
  'StudentPatent',
  'StudentPlacementOffer',
  'StudentProfile',
  'StudentProject',
  'StudentResearchPaper',
  'StudentSemesterRecord',
  'StudentSkill',
  'User',
  'VerificationAssignment',
  'VerificationAuditLog',
  'AchievementEvidence',
  'AchievementDraft',
  'AchievementEvidenceAuditLog',
  'PublicVerification',
  'EventPublicMedia',
  '_prisma_migrations',
])

function extractPrismaTableNames(schemaText: string): string[] {
  const models: string[] = []
  const modelRegex = /^model\s+([A-Za-z0-9_]+)\s*\{([\s\S]*?)^\}/gm
  for (const match of schemaText.matchAll(modelRegex)) {
    const modelName = match[1]
    const body = match[2]
    const mapMatch = body.match(/@@map\(\s*"([^"]+)"\s*\)/)
    models.push(mapMatch ? mapMatch[1] : modelName)
  }
  return models
}

function getMigrationDirs(): string[] {
  const migrationsRoot = join(REPO_ROOT, 'prisma', 'migrations')
  return readdirSync(migrationsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
}

test('Phase 13A.5-P0.1: every Prisma model is covered by the 73-table RLS allowlist', () => {
  const schemaText = readFileSync(join(REPO_ROOT, 'prisma', 'schema.prisma'), 'utf8')
  const tables = extractPrismaTableNames(schemaText)

  assert.equal(tables.length, 73, 'Expected 73 Prisma application models')
  for (const table of tables) {
    assert.ok(
      P01_HARDENED_TABLES.has(table),
      `Prisma table "${table}" is missing from P01_HARDENED_TABLES; add RLS + external role revocation before deploying`,
    )
  }
  assert.ok(P01_HARDENED_TABLES.has('_prisma_migrations'))
})

test('Phase 13A.5-P0.1: SQL migrations never grant privileges to external/public roles or disable RLS', () => {
  const migrationsRoot = join(REPO_ROOT, 'prisma', 'migrations')
  const dirs = getMigrationDirs()

  assert.ok(dirs.length >= 3, 'Expected existing Prisma migrations')

  const forbiddenGrant =
    /\bGRANT\b[\s\S]*?\bTO\b\s+(?:"?(?:anon|authenticated|service_role|public)"?(?:\s*,\s*"?(?:anon|authenticated|service_role|public)"?)*)\b/i
  const forbiddenDisableRls = /\bDISABLE\s+ROW\s+LEVEL\s+SECURITY\b/i

  for (const dir of dirs) {
    const sqlPath = join(migrationsRoot, dir, 'migration.sql')
    const sql = readFileSync(sqlPath, 'utf8')
    assert.equal(
      forbiddenGrant.test(sql),
      false,
      `Migration ${dir}/migration.sql must not grant privileges to anon, authenticated, service_role, or PUBLIC`,
    )
    assert.equal(
      forbiddenDisableRls.test(sql),
      false,
      `Migration ${dir}/migration.sql must not disable Row Level Security`,
    )

    if (dir > '20261129020000_phase12g_security_and_attribution') {
      const createdTables = [...sql.matchAll(/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?"?([A-Za-z0-9_]+)"?/gi)].map(
        (m) => m[1],
      )
      for (const table of createdTables) {
        assert.ok(
          new RegExp(`ALTER\\s+TABLE\\s+(?:public\\.)?"?${table}"?\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i').test(
            sql,
          ),
          `Future table "${table}" in ${dir}/migration.sql must enable ROW LEVEL SECURITY`,
        )
        assert.ok(
          new RegExp(`REVOKE\\s+ALL(?:\\s+PRIVILEGES)?\\s+ON\\s+(?:TABLE\\s+)?(?:public\\.)?"?${table}"?\\s+FROM\\s+`, 'i').test(
            sql,
          ),
          `Future table "${table}" in ${dir}/migration.sql must explicitly revoke external/PUBLIC privileges`,
        )
      }
    }
  }
})
