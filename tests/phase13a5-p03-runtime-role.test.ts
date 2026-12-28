import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const REPO_ROOT = process.cwd()

const P03_READ_ONLY = ['Role', 'Permission', 'RolePermission']
const P03_APPEND_ONLY = [
  'VerificationAuditLog',
  'StudentLifecycleEvent',
  'FacultyLifecycleEvent',
  'ReportSnapshot',
  'Batch',
  'AccessGrantAuditLog',
  'AchievementEvidenceAuditLog',
]
const P03_SELECT_UPDATE = ['Institution']
const P03_NO_DELETE = [
  'Department',
  'User',
  'Document',
  'ExportJob',
  'ImportJob',
  'ImportJobRow',
  'DataCollectionRequest',
  'EventCategoryConfig',
  'AchievementCategoryConfig',
  'AcademicYear',
  'VerificationAssignment',
  'LifecycleTransitionBatch',
  'AdminReminderRule',
  'InstitutionConfig',
  'CustomFieldDefinition',
  'CustomFieldValue',
  'AuthSession',
  'AccessGrant',
  'AccessGrantCapability',
  'GitHubConnection',
  'GitHubProjectSource',
  'AchievementEvidence',
  'PublicVerification',
  'EventPublicMedia',
]
const P03_FULL_DML = [
  'Course',
  'FacultyProject',
  'GitHubOAuthTransaction',
  'GitHubContributionCache',
  'AchievementDraft',
  'StudentProfile',
  'StudentEducation',
  'Achievement',
  'StudentCertification',
  'StudentResearchPaper',
  'StudentPatent',
  'StudentProject',
  'StudentInternship',
  'StudentSkill',
  'StudentSemesterRecord',
  'CriterionTag',
  'FacultyProfile',
  'FacultyEducation',
  'FacultyExperience',
  'FacultyCertification',
  'FacultyResearchPaper',
  'FacultyPatent',
  'Event',
  'EventParticipation',
  'SavedReport',
  'InspectionCollection',
  'StudentPlacementOffer',
  'StudentGraduateOutcome',
  'FacultyDevelopmentProgram',
  'FacultyTeachingLoad',
  'CanonicalPublication',
  'PublicationContributor',
  'FacultyResearchGrant',
  'FacultyConsultancy',
  'FacultyContribution',
  'ReviewerAssignmentRule',
  'DataCollectionTemplate',
  'RateLimitBucket',
]

function extractPrismaModels(schemaText: string): string[] {
  return [...schemaText.matchAll(/^model\s+([A-Za-z0-9_]+)\s*\{/gm)].map((m) => m[1])
}

test('Phase 13A.5-P0.3: every Prisma model is assigned an explicit least-privilege tier without duplicates', () => {
  const schemaText = readFileSync(join(REPO_ROOT, 'prisma', 'schema.prisma'), 'utf8')
  const models = extractPrismaModels(schemaText)
  const tiers = [...P03_READ_ONLY, ...P03_APPEND_ONLY, ...P03_SELECT_UPDATE, ...P03_NO_DELETE, ...P03_FULL_DML]
  const uniqueTiers = new Set(tiers)

  assert.equal(tiers.length, uniqueTiers.size, 'Duplicate table found across P0.3 privilege tiers')
  assert.equal(models.length, 73, 'Expected 73 Prisma application models')
  for (const model of models) {
    assert.ok(uniqueTiers.has(model), `Prisma model "${model}" is missing from P0.3 least-privilege matrix`)
  }
  assert.equal(uniqueTiers.has('_prisma_migrations'), false, '_prisma_migrations must not be granted to runtime role')
})

test('Phase 13A.5-P0.3: runtime role SQL contains no secrets, no ALL PRIVILEGES, and no external-role policies', () => {
  const sql = readFileSync(join(REPO_ROOT, 'prisma', 'sql', 'phase-13a5-p03-runtime-role.sql'), 'utf8')

  assert.equal(/PASSWORD\s+'(?!<)[^']+'/i.test(sql), false, 'SQL must not contain hardcoded passwords')
  assert.equal(/\bGRANT\s+ALL(?:\s+PRIVILEGES)?\s+ON\s+TABLE/i.test(sql), false, 'Must not grant ALL PRIVILEGES on tables')
  assert.equal(/\bTO\s+(?:PUBLIC|anon|authenticated|service_role)\b/i.test(sql), false, 'Policies/grants must not target external roles')
  assert.equal(/\bBYPASSRLS\b/i.test(sql.replace(/\bNOBYPASSRLS\b/gi, '')), false, 'Must not grant BYPASSRLS')
  assert.match(sql, /REVOKE ALL PRIVILEGES ON TABLE public\."_prisma_migrations" FROM attainly_runtime/)
})
