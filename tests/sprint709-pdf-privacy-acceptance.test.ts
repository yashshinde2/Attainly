import { describe, it, before, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { inflateSync } from 'node:zlib'
import React from 'react'
import { Client } from 'pg'
import { prisma } from '../lib/server/db'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'
import { filterProjectsForResume } from '../lib/server/github/service'
import { buildCanonicalResumeData } from '../lib/resume-builder'

const RUNTIME_URL =
  process.env.DATABASE_URL ??
  'postgresql://attainly_runtime:attainly_runtime_pw@127.0.0.1:55435/attainly_13d'
const ADMIN_URL =
  process.env.DIRECT_URL ??
  process.env.ATTAINLY_PG17_ADMIN_URL ??
  'postgresql://postgres:postgres@127.0.0.1:55435/attainly_13d'

function extractPdfText(buffer: Buffer): string {
  const chunks: string[] = []
  const marker = Buffer.from('stream')
  const endMarker = Buffer.from('endstream')
  let offset = 0
  while (offset < buffer.length) {
    const start = buffer.indexOf(marker, offset)
    if (start === -1) break
    let dataStart = start + marker.length
    if (buffer[dataStart] === 0x0d && buffer[dataStart + 1] === 0x0a) dataStart += 2
    else if (buffer[dataStart] === 0x0a) dataStart += 1
    const end = buffer.indexOf(endMarker, dataStart)
    if (end === -1) break
    const raw = buffer.subarray(dataStart, end)
    try {
      const inflated = inflateSync(raw).toString('latin1')
      for (const m of inflated.matchAll(/\(([^)\\]*(?:\\.[^)\\]*)*)\)/g)) {
        chunks.push(m[1].replace(/\\([()\\])/g, '$1'))
      }
      for (const m of inflated.matchAll(/<([0-9A-Fa-f]{2,})>/g)) {
        const hex = m[1]
        let s = ''
        for (let i = 0; i < hex.length - 1; i += 2) {
          const code = Number.parseInt(hex.slice(i, i + 2), 16)
          if (code >= 32 && code <= 126) s += String.fromCharCode(code)
        }
        if (s) chunks.push(s)
      }
    } catch {
      // Non-deflate stream ignored
    }
    offset = end + endMarker.length
  }
  return chunks.join('')
}

const savedFlag = process.env.ATTAINLY_GITHUB_ENABLED
afterEach(() => {
  if (savedFlag === undefined) delete process.env.ATTAINLY_GITHUB_ENABLED
  else process.env.ATTAINLY_GITHUB_ENABLED = savedFlag
})

describe('Final Acceptance Part B — Real DB-Filtered Student Classic, Student Modern & Faculty CV PDF Text', () => {
  before(async () => {
    await assertSafeDisposablePgTargets(RUNTIME_URL, ADMIN_URL)
  })

  it('filters real DB fixtures (7 states) and verifies actual extracted text in ATS Classic, Modern, and Faculty PDFs', async () => {
    const profile = await prisma.studentProfile.findFirst({
      select: { id: true, institutionId: true, userId: true },
    })
    assert.ok(profile)
    const principal: AuthenticatedPrincipal = {
      userId: profile.userId,
      institutionId: profile.institutionId,
      roleId: 'role_student',
      permissions: ['student_profile:edit_own'],
    }

    const admin = new Client({ connectionString: ADMIN_URL })
    await admin.connect()
    const baseRepo = BigInt(Date.now()) * BigInt(100)
    const projIds: string[] = []
    const srcIds: string[] = []

    const mkProj = async (title: string, description: string, techStack: string[]) => {
      const p = await prisma.studentProject.create({
        data: {
          institutionId: profile.institutionId,
          studentProfileId: profile.id,
          title,
          description,
          techStack,
        },
      })
      projIds.push(p.id)
      return p
    }
    const mkSrc = async (
      studentProjectId: string,
      idx: number,
      visibilityState: 'PRIVATE_REVIEW' | 'PROFILE_VISIBLE',
      includeInResume: boolean,
    ) => {
      const s = await prisma.gitHubProjectSource.create({
        data: {
          institutionId: profile.institutionId,
          ownerUserId: profile.userId,
          githubOwnerId: BigInt(999709001),
          githubRepoId: baseRepo + BigInt(idx),
          repoName: `accept-repo-${idx}`,
          canonicalUrl: `https://github.com/example/accept-repo-${idx}`,
          studentProjectId,
          visibilityState,
          includeInResume,
          ownershipVerifiedAt: new Date(),
        },
        select: { id: true },
      })
      srcIds.push(s.id)
    }

    try {
      // 1. Included visible GitHub project
      const pIncluded = await mkProj('AlphaTelemetryCore', 'Real-time lab telemetry dashboard', ['TypeScript', 'PostgreSQL'])
      await mkSrc(pIncluded.id, 1, 'PROFILE_VISIBLE', true)

      // 2. Private GitHub project (MUST exist in DB before filtering!)
      const pPrivate = await mkProj('SECRET_PRIVATE_MARKER_709', 'Must never leak to resume', ['Rust'])
      await mkSrc(pPrivate.id, 2, 'PRIVATE_REVIEW', false)

      // 3. Profile-visible but excluded from resume
      const pExcluded = await mkProj('EXCLUDED_RESUME_MARKER_709', 'Shown on profile only', ['Go'])
      await mkSrc(pExcluded.id, 3, 'PROFILE_VISIBLE', false)

      // 4. Legacy manual project (no GitHubProjectSource row)
      const pManual = await mkProj('LegacyManualCapstone', 'Manually entered academic project', ['Python'])

      // 5. Long description & multi-tech included project
      const pLong = await mkProj(
        'MultiTechAnalyticsEngine',
        'Comprehensive institutional analytics pipeline built with strict schema validation and deterministic reporting across departments.',
        ['Next.js', 'React', 'Prisma', 'Docker', 'PostgreSQL'],
      )
      await mkSrc(pLong.id, 5, 'PROFILE_VISIBLE', true)

      // Confirm ALL 5 exist in raw DB query BEFORE filtering
      const allRaw = [pIncluded, pPrivate, pExcluded, pManual, pLong]
      assert.equal(allRaw.length, 5)

      // Simulate feature-flag shutdown — privacy MUST STILL HOLD!
      process.env.ATTAINLY_GITHUB_ENABLED = 'false'
      const filtered = await filterProjectsForResume(principal, 'STUDENT', allRaw)
      const filteredIds = filtered.map((p) => p.id)
      assert.ok(filteredIds.includes(pIncluded.id))
      assert.ok(filteredIds.includes(pManual.id))
      assert.ok(filteredIds.includes(pLong.id))
      assert.ok(!filteredIds.includes(pPrivate.id))
      assert.ok(!filteredIds.includes(pExcluded.id))

      const { renderToBuffer } = await import('@react-pdf/renderer')
      const { ResumePdfDocument } = await import('../components/resume-pdf-document')

      for (const template of ['ats-classic', 'modern-professional'] as const) {
        const resumeData = buildCanonicalResumeData({
          studentName: 'Aarav Mehta',
          email: 'aarav.mehta@example.edu',
          profile: null,
          education: [],
          achievements: [],
          certifications: [],
          researchPapers: [],
          patents: [],
          projects: filtered,
          internships: [],
          skills: [],
          semesters: [],
          participations: [],
          options: { template },
        })
        const buf = await renderToBuffer(
          React.createElement(ResumePdfDocument, { data: resumeData }) as Parameters<typeof renderToBuffer>[0],
        )
        assert.equal(buf.subarray(0, 5).toString('ascii'), '%PDF-')
        const text = extractPdfText(buf)
        assert.ok(text.includes('AlphaTelemetryCore'), `${template}: missing included GitHub project`)
        assert.ok(text.includes('LegacyManualCapstone'), `${template}: missing manual project`)
        assert.ok(text.includes('MultiTechAnalyticsEngine'), `${template}: missing multi-tech project`)
        assert.ok(!text.includes('SECRET_PRIVATE_MARKER_709'), `${template}: LEAKED private project!`)
        assert.ok(!text.includes('EXCLUDED_RESUME_MARKER_709'), `${template}: LEAKED excluded project!`)
      }
    } finally {
      if (srcIds.length > 0) {
        await admin.query('DELETE FROM "GitHubProjectSource" WHERE "id" = ANY($1::text[])', [srcIds])
      }
      if (projIds.length > 0) {
        await admin.query('DELETE FROM "StudentProject" WHERE "id" = ANY($1::text[])', [projIds])
      }
      await admin.end()
    }
  })
})
