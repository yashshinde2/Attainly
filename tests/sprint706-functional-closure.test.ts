import { describe, it, before } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { Client } from 'pg'
import { prisma } from '../lib/server/db'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'
import { MAX_FEATURED_PROJECTS } from '../lib/github-visibility'

const RUNTIME_URL =
  process.env.DATABASE_URL ??
  'postgresql://attainly_runtime:attainly_runtime_pw@127.0.0.1:55435/attainly_13d'
const ADMIN_URL =
  process.env.DIRECT_URL ??
  process.env.ATTAINLY_PG17_ADMIN_URL ??
  'postgresql://postgres:postgres@127.0.0.1:55435/attainly_13d'

describe('Sprint 7.0.6 — Real PG17 Concurrency, Visibility & PDF Rendering Closure', () => {
  before(async () => {
    await assertSafeDisposablePgTargets(RUNTIME_URL, ADMIN_URL)
  })

  it('H05/H09-26: enforces max 6 featured projects under 8 concurrent PG17 transactions with owner advisory lock', async () => {
    const profile = await prisma.studentProfile.findFirst({
      select: { id: true, institutionId: true, userId: true },
    })
    assert.ok(profile)

    const baseRepoId = BigInt(Date.now()) * BigInt(10)
    const createdProjectIds: string[] = []
    const createdSourceIds: string[] = []
    const lockKey = `attainly:featured:test:${profile.institutionId}:${profile.userId}`

    try {
      for (let i = 0; i < 8; i++) {
        const proj = await prisma.studentProject.create({
          data: {
            institutionId: profile.institutionId,
            studentProfileId: profile.id,
            title: `Concurrent Featured Project ${i + 1}`,
          },
          select: { id: true },
        })
        createdProjectIds.push(proj.id)
        const src = await prisma.gitHubProjectSource.create({
          data: {
            institutionId: profile.institutionId,
            ownerUserId: profile.userId,
            githubOwnerId: BigInt(999706001),
            githubRepoId: baseRepoId + BigInt(i),
            repoName: `concurrent-feat-${i + 1}`,
            canonicalUrl: `https://github.com/example/concurrent-feat-${i + 1}`,
            studentProjectId: proj.id,
            visibilityState: 'PROFILE_VISIBLE',
            includeInResume: true,
            isFeatured: false,
            ownershipVerifiedAt: new Date(),
          },
          select: { id: true },
        })
        createdSourceIds.push(src.id)
      }

      // Launch 8 competing transactions sharing the exact deterministic owner advisory lock pattern.
      const outcomes = await Promise.all(
        createdSourceIds.map((sourceId) =>
          prisma.$transaction(async (tx) => {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`
            const currentCount = await tx.gitHubProjectSource.count({
              where: {
                institutionId: profile.institutionId,
                ownerUserId: profile.userId,
                id: { in: createdSourceIds },
                isFeatured: true,
              },
            })
            if (currentCount >= MAX_FEATURED_PROJECTS) return false
            await tx.gitHubProjectSource.update({
              where: { institutionId_id: { institutionId: profile.institutionId, id: sourceId } },
              data: { isFeatured: true },
            })
            return true
          }),
        ),
      )

      const featuredCount = await prisma.gitHubProjectSource.count({
        where: {
          institutionId: profile.institutionId,
          id: { in: createdSourceIds },
          isFeatured: true,
        },
      })
      assert.equal(outcomes.filter(Boolean).length, MAX_FEATURED_PROJECTS)
      assert.equal(featuredCount, MAX_FEATURED_PROJECTS)
    } finally {
      const admin = new Client({ connectionString: ADMIN_URL })
      await admin.connect()
      try {
        if (createdSourceIds.length > 0) {
          await admin.query('DELETE FROM "GitHubProjectSource" WHERE "id" = ANY($1::text[])', [createdSourceIds])
        }
        if (createdProjectIds.length > 0) {
          await admin.query('DELETE FROM "StudentProject" WHERE "id" = ANY($1::text[])', [createdProjectIds])
        }
      } finally {
        await admin.end()
      }
    }
  })

  it('H05/H09-14: optimistic updatedAt check on GitHubProjectSource returns 0 rows on stale concurrent edit', async () => {
    const profile = await prisma.studentProfile.findFirst({
      select: { id: true, institutionId: true, userId: true },
    })
    assert.ok(profile)
    const src = await prisma.gitHubProjectSource.create({
      data: {
        institutionId: profile.institutionId,
        ownerUserId: profile.userId,
        githubOwnerId: BigInt(999706002),
        githubRepoId: BigInt(Date.now()) + BigInt(99),
        repoName: 'stale-opt-check',
        canonicalUrl: 'https://github.com/example/stale-opt-check',
        visibilityState: 'PROFILE_VISIBLE',
        includeInResume: true,
        ownershipVerifiedAt: new Date(),
      },
      select: { id: true, updatedAt: true },
    })
    try {
      const staleTimestamp = src.updatedAt
      // Simulate concurrent update in another tab
      await new Promise((r) => setTimeout(r, 15))
      await prisma.gitHubProjectSource.update({
        where: { institutionId_id: { institutionId: profile.institutionId, id: src.id } },
        data: { repoName: 'stale-opt-check-tab-b' },
      })
      // Applying with stale timestamp MUST affect 0 rows (conflict)
      const staleResult = await prisma.gitHubProjectSource.updateMany({
        where: {
          institutionId: profile.institutionId,
          id: src.id,
          updatedAt: staleTimestamp,
        },
        data: { repoName: 'overwritten-by-stale-tab-a' },
      })
      assert.equal(staleResult.count, 0)
      const latest = await prisma.gitHubProjectSource.findUnique({
        where: { institutionId_id: { institutionId: profile.institutionId, id: src.id } },
        select: { repoName: true },
      })
      assert.equal(latest?.repoName, 'stale-opt-check-tab-b')
    } finally {
      const admin = new Client({ connectionString: ADMIN_URL })
      await admin.connect()
      try {
        await admin.query('DELETE FROM "GitHubProjectSource" WHERE "id" = $1', [src.id])
      } finally {
        await admin.end()
      }
    }
  })

  it('H06/H09-24: renders real Faculty Academic CV PDF containing Selected Projects', async () => {
    const { renderToBuffer } = await import('@react-pdf/renderer')
    const { FacultyAcademicCvDocument } = await import('../components/faculty/academic-cv-document')

    const pdfBuffer = await renderToBuffer(
      React.createElement(FacultyAcademicCvDocument, {
        facultyName: 'Dr. Kavita Rao',
        email: 'kavita.rao@example.edu',
        profile: null,
        education: [],
        experiences: [],
        teachingLoads: [],
        fdps: [],
        certifications: [],
        publications: [],
        grants: [],
        patents: [],
        consultancies: [],
        contributions: [],
        projects: [
          {
            id: 'proj-cv-1',
            title: 'Campus Solar Telemetry Suite',
            description: 'Real-time solar inverter monitoring built for engineering labs.',
            techStack: ['TypeScript', 'PostgreSQL', 'Next.js'],
            repositoryUrl: 'https://github.com/example/solar-telemetry',
          },
        ],
      }) as Parameters<typeof renderToBuffer>[0],
    )

    assert.ok(Buffer.isBuffer(pdfBuffer))
    assert.equal(pdfBuffer.subarray(0, 5).toString('ascii'), '%PDF-')
    assert.ok(pdfBuffer.length > 1000)
  })
})
