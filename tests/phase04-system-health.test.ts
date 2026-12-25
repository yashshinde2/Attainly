import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { Client } from 'pg'

const RUNTIME_URL =
  process.env.DATABASE_URL ??
  'postgresql://attainly_runtime:ci_pg17_runtime_pw@127.0.0.1:55435/attainly_13d'
const ADMIN_URL =
  process.env.DIRECT_URL ??
  process.env.ATTAINLY_PG17_ADMIN_URL ??
  process.env.ADMIN_DATABASE_URL ??
  'postgresql://postgres:postgres@127.0.0.1:55435/attainly_13d'

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = RUNTIME_URL
}

import type { AuthenticatedPrincipal } from '../lib/server/authorization'
import {
  getAdminSystemHealth,
  redactOperationalErrorMessage,
  requeueFailedExportJob,
} from '../lib/server/services/system-health'
import { prisma } from '../lib/server/db'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'

let institutionId = ''
let adminPrincipal: AuthenticatedPrincipal
let studentPrincipal: AuthenticatedPrincipal
let syntheticExportJobId = ''
let exhaustedExportJobId = ''

before(async () => {
  await assertSafeDisposablePgTargets(RUNTIME_URL, ADMIN_URL)
  const admin = await prisma.user.findFirst({
    where: {
      isActive: true,
      role: {
        key: 'INSTITUTION_ADMIN',
        rolePermissions: { some: { permission: { key: 'user:manage' } } },
      },
    },
    select: {
      id: true,
      institutionId: true,
      roleId: true,
      role: {
        select: {
          rolePermissions: { select: { permission: { select: { key: true } } } },
        },
      },
    },
  })
  assert.ok(admin, 'Expected an active INSTITUTION_ADMIN with user:manage')
  institutionId = admin.institutionId

  adminPrincipal = {
    userId: admin.id,
    institutionId: admin.institutionId,
    roleId: admin.roleId,
    permissions: admin.role.rolePermissions.map((rp) => rp.permission.key),
  }

  studentPrincipal = {
    userId: 'synthetic-student-health-check',
    institutionId,
    roleId: admin.roleId,
    permissions: ['student_profile:read_own'],
  }

  const failedJob = await prisma.exportJob.create({
    data: {
      institutionId,
      requestedByUserId: admin.id,
      jobType: 'PHASE04_TEST_EXPORT',
      specificationJson: {},
      status: 'FAILED',
      attemptCount: 1,
      maxAttempts: 3,
      errorMessage:
        'Upload failed for user@example.edu at postgresql://secret:pw@db.internal:5432/prod token=abc123\n    at stackFrame (secret.ts:1:1)',
    },
    select: { id: true },
  })
  syntheticExportJobId = failedJob.id

  const exhaustedJob = await prisma.exportJob.create({
    data: {
      institutionId,
      requestedByUserId: admin.id,
      jobType: 'PHASE04_TEST_EXHAUSTED',
      specificationJson: {},
      status: 'FAILED',
      attemptCount: 3,
      maxAttempts: 3,
      errorMessage: 'Permanent failure after max attempts.',
    },
    select: { id: true },
  })
  exhaustedExportJobId = exhaustedJob.id
})

after(async () => {
  await prisma.$disconnect()
  const pg = new Client({ connectionString: ADMIN_URL })
  await pg.connect()
  try {
    const ids = [syntheticExportJobId, exhaustedExportJobId].filter(Boolean)
    if (ids.length > 0) {
      await pg.query(
        `DELETE FROM "ExportJob" WHERE institution_id = $1 AND id = ANY($2::text[])`,
        [institutionId, ids],
      )
    }
  } finally {
    await pg.end()
  }
})

describe('Phase 04 — Restricted System Health Center', () => {
  it('redacts credentials, URLs, emails, and stack traces from error summaries', () => {
    const raw =
      'Failed connecting postgresql://admin:supersecret@db.internal:5432/app for alice@college.edu secret=xyz99 https://blob.internal/file\n    at connect (db.ts:12:4)'
    const clean = redactOperationalErrorMessage(raw)
    assert.ok(!clean.includes('supersecret'))
    assert.ok(!clean.includes('db.internal'))
    assert.ok(!clean.includes('alice@college.edu'))
    assert.ok(!clean.includes('xyz99'))
    assert.ok(!clean.includes('blob.internal'))
    assert.ok(!clean.includes('at connect'))
    assert.ok(clean.includes('[redacted-db-url]'))
    assert.ok(clean.includes('[redacted-email]'))
  })

  it('rejects non-admin callers from health snapshot and job retry', async () => {
    await assert.rejects(() => getAdminSystemHealth(studentPrincipal))
    await assert.rejects(() =>
      requeueFailedExportJob({ principal: studentPrincipal, jobId: syntheticExportJobId }),
    )
  })

  it('returns connected DB health, queue counts, and redacted failure summary', async () => {
    const health = await getAdminSystemHealth(adminPrincipal)
    assert.equal(health.database.status, 'connected')
    assert.ok(health.database.latencyMs >= 0)
    assert.ok(health.exportQueue.failed >= 2)
    assert.ok(health.guidance.length >= 1)

    const failure = health.recentFailures.find((f) => f.id === syntheticExportJobId)
    assert.ok(failure, 'Expected synthetic failed export job in recentFailures')
    assert.equal(failure.canRetry, true)
    assert.ok(!failure.summary.includes('pw@db.internal'))
    assert.ok(!failure.summary.includes('user@example.edu'))
    assert.ok(!failure.summary.includes('abc123'))
  })

  it('retries eligible failed export job atomically and rejects exhausted/non-failed jobs', async () => {
    await assert.rejects(() =>
      requeueFailedExportJob({ principal: adminPrincipal, jobId: exhaustedExportJobId }),
    )

    const res = await requeueFailedExportJob({
      principal: adminPrincipal,
      jobId: syntheticExportJobId,
    })
    assert.equal(res.status, 'QUEUED')

    const reloaded = await prisma.exportJob.findUnique({
      where: { institutionId_id: { institutionId, id: syntheticExportJobId } },
      select: { status: true, errorMessage: true, leaseExpiresAt: true },
    })
    assert.equal(reloaded?.status, 'QUEUED')
    assert.equal(reloaded?.errorMessage, null)
    assert.equal(reloaded?.leaseExpiresAt, null)

    // Second retry refused because status is now QUEUED
    await assert.rejects(() =>
      requeueFailedExportJob({ principal: adminPrincipal, jobId: syntheticExportJobId }),
    )
  })
})
