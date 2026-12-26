import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { Client } from 'pg'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'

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

import { prisma } from '../lib/server/db'
import { filterProjectsForResume } from '../lib/server/github/service'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'

let institutionId = ''
let studentUserId = ''
let studentProfileId = ''
let facultyProfileId = ''
const cleanupSourceIds: string[] = []
const cleanupStudentProjectIds: string[] = []
const cleanupFacultyProjectIds: string[] = []

before(async () => {
  await assertSafeDisposablePgTargets(RUNTIME_URL, ADMIN_URL)
  const sp = await prisma.studentProfile.findFirst({
    select: { id: true, institutionId: true, userId: true },
  })
  assert.ok(sp, 'Expected at least one StudentProfile in isolated PG17')
  institutionId = sp.institutionId
  studentProfileId = sp.id
  studentUserId = sp.userId

  const fp = await prisma.facultyProfile.findFirst({
    where: { institutionId },
    select: { id: true },
  })
  assert.ok(fp, 'Expected at least one FacultyProfile in isolated PG17')
  facultyProfileId = fp.id
})

after(async () => {
  await prisma.$disconnect()
  const admin = new Client({ connectionString: ADMIN_URL })
  await admin.connect()
  try {
    if (cleanupSourceIds.length > 0) {
      await admin.query(
        `DELETE FROM "GitHubProjectSource" WHERE institution_id = $1 AND id = ANY($2::text[])`,
        [institutionId, cleanupSourceIds],
      )
    }
    if (cleanupStudentProjectIds.length > 0) {
      await admin.query(
        `DELETE FROM "StudentProject" WHERE institution_id = $1 AND id = ANY($2::text[])`,
        [institutionId, cleanupStudentProjectIds],
      )
    }
    if (cleanupFacultyProjectIds.length > 0) {
      await admin.query(
        `DELETE FROM "FacultyProject" WHERE institution_id = $1 AND id = ANY($2::text[])`,
        [institutionId, cleanupFacultyProjectIds],
      )
    }
  } finally {
    await admin.end()
  }
})

describe('Sprint 7.0.2 — Behavioral FK Deletion & Resume Visibility', () => {
  it('B01: deleting linked StudentProject sets only studentProjectId=NULL and preserves institution_id under attainly_runtime', async () => {
    const repoId = BigInt(90000000 + Math.floor(Math.random() * 100000))
    const ownerId = BigInt(80000000 + Math.floor(Math.random() * 100000))

    const proj = await prisma.studentProject.create({
      data: {
        institutionId,
        studentProfileId,
        title: 'Sprint 7.0.2 FK Delete Test (Student)',
      },
      select: { id: true },
    })
    cleanupStudentProjectIds.push(proj.id)

    const src = await prisma.gitHubProjectSource.create({
      data: {
        institutionId,
        ownerUserId: studentUserId,
        githubOwnerId: ownerId,
        githubRepoId: repoId,
        repoName: 'fk-delete-student',
        canonicalUrl: 'https://github.com/test/fk-delete-student',
        studentProjectId: proj.id,
        visibilityState: 'PRIVATE_REVIEW',
        includeInResume: false,
        ownershipVerifiedAt: new Date(),
      },
      select: { id: true },
    })
    cleanupSourceIds.push(src.id)

    // Real DELETE under restricted attainly_runtime
    await prisma.studentProject.delete({
      where: { institutionId_id: { institutionId, id: proj.id } },
    })

    const afterSrc = await prisma.gitHubProjectSource.findUnique({
      where: { institutionId_id: { institutionId, id: src.id } },
      select: { institutionId: true, studentProjectId: true, facultyProjectId: true },
    })
    assert.ok(afterSrc, 'Source provenance record must survive project deletion')
    assert.equal(afterSrc.institutionId, institutionId, 'institution_id must remain intact')
    assert.equal(afterSrc.studentProjectId, null, 'studentProjectId must be nulled by column-specific FK')
    assert.equal(afterSrc.facultyProjectId, null)
  })

  it('B01: deleting linked FacultyProject sets only facultyProjectId=NULL and preserves institution_id under attainly_runtime', async () => {
    const repoId = BigInt(91000000 + Math.floor(Math.random() * 100000))
    const ownerId = BigInt(81000000 + Math.floor(Math.random() * 100000))

    const proj = await prisma.facultyProject.create({
      data: {
        institutionId,
        facultyProfileId,
        title: 'Sprint 7.0.2 FK Delete Test (Faculty)',
      },
      select: { id: true },
    })
    cleanupFacultyProjectIds.push(proj.id)

    const src = await prisma.gitHubProjectSource.create({
      data: {
        institutionId,
        ownerUserId: studentUserId,
        githubOwnerId: ownerId,
        githubRepoId: repoId,
        repoName: 'fk-delete-faculty',
        canonicalUrl: 'https://github.com/test/fk-delete-faculty',
        facultyProjectId: proj.id,
        visibilityState: 'PRIVATE_REVIEW',
        includeInResume: false,
        ownershipVerifiedAt: new Date(),
      },
      select: { id: true },
    })
    cleanupSourceIds.push(src.id)

    await prisma.facultyProject.delete({
      where: { institutionId_id: { institutionId, id: proj.id } },
    })

    const afterSrc = await prisma.gitHubProjectSource.findUnique({
      where: { institutionId_id: { institutionId, id: src.id } },
      select: { institutionId: true, studentProjectId: true, facultyProjectId: true },
    })
    assert.ok(afterSrc)
    assert.equal(afterSrc.institutionId, institutionId)
    assert.equal(afterSrc.facultyProjectId, null)
    assert.equal(afterSrc.studentProjectId, null)
  })

  it('B02: filterProjectsForResume hides PRIVATE_REVIEW imported project and preserves manual project', async () => {
    const repoId = BigInt(92000000 + Math.floor(Math.random() * 100000))
    const ownerId = BigInt(82000000 + Math.floor(Math.random() * 100000))

    const privateProj = await prisma.studentProject.create({
      data: { institutionId, studentProfileId, title: 'Private GitHub Draft' },
      select: { id: true, title: true },
    })
    const manualProj = await prisma.studentProject.create({
      data: { institutionId, studentProfileId, title: 'Legacy Manual Project' },
      select: { id: true, title: true },
    })
    cleanupStudentProjectIds.push(privateProj.id, manualProj.id)

    const src = await prisma.gitHubProjectSource.create({
      data: {
        institutionId,
        ownerUserId: studentUserId,
        githubOwnerId: ownerId,
        githubRepoId: repoId,
        repoName: 'private-draft-repo',
        canonicalUrl: 'https://github.com/test/private-draft-repo',
        studentProjectId: privateProj.id,
        visibilityState: 'PRIVATE_REVIEW',
        includeInResume: false,
        ownershipVerifiedAt: new Date(),
      },
      select: { id: true },
    })
    cleanupSourceIds.push(src.id)

    const principal: AuthenticatedPrincipal = {
      userId: studentUserId,
      institutionId,
      roleId: 'role-student',
      permissions: ['student_profile:read_own'],
    }

    const prevFlag = process.env.ATTAINLY_GITHUB_ENABLED
    try {
      process.env.ATTAINLY_GITHUB_ENABLED = 'true'
      const filtered = await filterProjectsForResume(principal, 'STUDENT', [privateProj, manualProj])
      assert.deepEqual(
        filtered.map((p) => p.id),
        [manualProj.id],
      )
    } finally {
      if (prevFlag === undefined) delete process.env.ATTAINLY_GITHUB_ENABLED
      else process.env.ATTAINLY_GITHUB_ENABLED = prevFlag
    }
  })
})
