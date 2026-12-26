import { describe, it, before, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { inflateSync } from 'node:zlib'
import React from 'react'
import { Client } from 'pg'
import { prisma } from '../lib/server/db'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'
import { filterProjectsForResume } from '../lib/server/github/service'
import {
  hasSprint708SyncColumns,
  unlinkGitHubProjectSourceService,
} from '../lib/server/github/sync-service'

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

describe('Sprint 7.1.0 — F01 Pre-Migration Check, F02 Post-Unlink Privacy & F06 Faculty PDF Privacy', () => {
  before(async () => {
    await assertSafeDisposablePgTargets(RUNTIME_URL, ADMIN_URL)
  })

  it('F01: verifies all 6 Sprint 7.0.8 columns via hasSprint708SyncColumns()', async () => {
    assert.equal(await hasSprint708SyncColumns(), true)
  })

  it('F02/F06: keeps unlinked private FacultyProject excluded from Academic CV PDF even with GitHub disabled', async () => {
    const profile = await prisma.facultyProfile.findFirst({
      select: { id: true, institutionId: true, userId: true },
    })
    assert.ok(profile, 'Need at least one faculty profile in isolated PG17 fixture')
    const principal: AuthenticatedPrincipal = {
      userId: profile.userId,
      institutionId: profile.institutionId,
      roleId: 'role_faculty',
      permissions: ['faculty_profile:edit_own'],
    }

    const admin = new Client({ connectionString: ADMIN_URL })
    await admin.connect()
    const baseRepo = BigInt(Date.now()) * BigInt(100)
    const projIds: string[] = []
    const srcIds: string[] = []

    const mkProj = async (title: string, description: string, techStack: string[]) => {
      const p = await prisma.facultyProject.create({
        data: {
          institutionId: profile.institutionId,
          facultyProfileId: profile.id,
          title,
          description,
          techStack,
        },
        select: { id: true, title: true, description: true, techStack: true, repositoryUrl: true },
      })
      projIds.push(p.id)
      return p
    }
    const mkSrc = async (
      facultyProjectId: string,
      idx: number,
      visibilityState: 'PRIVATE_REVIEW' | 'PROFILE_VISIBLE',
      includeInResume: boolean,
    ) => {
      const s = await prisma.gitHubProjectSource.create({
        data: {
          institutionId: profile.institutionId,
          ownerUserId: profile.userId,
          githubOwnerId: BigInt(999710001),
          githubRepoId: baseRepo + BigInt(idx),
          repoName: `fac-accept-${idx}`,
          canonicalUrl: `https://github.com/example/fac-accept-${idx}`,
          facultyProjectId,
          visibilityState,
          includeInResume,
          ownershipVerifiedAt: new Date(),
        },
        select: { id: true },
      })
      srcIds.push(s.id)
      return s.id
    }

    try {
      const pVisible = await mkProj('FacultySolarGridVisible', 'Included research software', ['TypeScript', 'PostgreSQL'])
      await mkSrc(pVisible.id, 1, 'PROFILE_VISIBLE', true)

      const pPrivate = await mkProj('FAC_PRIVATE_HIDDEN_710', 'Never expose', ['Rust'])
      await mkSrc(pPrivate.id, 2, 'PRIVATE_REVIEW', false)

      const pExcluded = await mkProj('FAC_EXCLUDED_CV_710', 'Profile only', ['Go'])
      await mkSrc(pExcluded.id, 3, 'PROFILE_VISIBLE', false)

      const pManual = await mkProj('FacultyManualLabTool', 'Legacy manual faculty project', ['Python'])

      const pUnlinkedPrivate = await mkProj('FAC_UNLINKED_PRIVATE_710', 'Must stay hidden after unlink', ['C++'])
      const unlinkSrcId = await mkSrc(pUnlinkedPrivate.id, 5, 'PRIVATE_REVIEW', false)

      // Execute REAL unlink service — must preserve privacy AND keep local FacultyProject row!
      const unlinkRes = await unlinkGitHubProjectSourceService(principal, unlinkSrcId)
      assert.equal(unlinkRes.ok, true)

      // Verify local project survives unlink
      const localCheck = await prisma.facultyProject.findUnique({
        where: { institutionId_id: { institutionId: profile.institutionId, id: pUnlinkedPrivate.id } },
        select: { id: true },
      })
      assert.equal(localCheck?.id, pUnlinkedPrivate.id)

      // Simulate global GitHub shutdown — privacy MUST STILL HOLD!
      process.env.ATTAINLY_GITHUB_ENABLED = 'false'
      const allRaw = [pVisible, pPrivate, pExcluded, pManual, pUnlinkedPrivate]
      const filtered = await filterProjectsForResume(principal, 'FACULTY', allRaw)

      const filteredIds = filtered.map((p) => p.id)
      assert.ok(filteredIds.includes(pVisible.id))
      assert.ok(filteredIds.includes(pManual.id))
      assert.ok(!filteredIds.includes(pPrivate.id))
      assert.ok(!filteredIds.includes(pExcluded.id))
      assert.ok(!filteredIds.includes(pUnlinkedPrivate.id), 'Unlinked private project leaked onto CV!')

      // Render REAL FacultyAcademicCvDocument PDF and inspect actual extracted text
      const { renderToBuffer } = await import('@react-pdf/renderer')
      const { FacultyAcademicCvDocument } = await import('../components/faculty/academic-cv-document')
      const pdfBuffer = await renderToBuffer(
        React.createElement(FacultyAcademicCvDocument, {
          facultyName: 'Dr. Meera Deshmukh',
          email: 'meera@example.edu',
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
          projects: filtered,
        }) as Parameters<typeof renderToBuffer>[0],
      )
      assert.equal(pdfBuffer.subarray(0, 5).toString('ascii'), '%PDF-')
      const text = extractPdfText(pdfBuffer)
      assert.ok(text.includes('FacultySolarGridVisible'), 'Included GitHub faculty project missing from PDF')
      assert.ok(text.includes('FacultyManualLabTool'), 'Manual faculty project missing from PDF')
      assert.ok(!text.includes('FAC_PRIVATE_HIDDEN_710'), 'PRIVATE_REVIEW leaked into Faculty PDF!')
      assert.ok(!text.includes('FAC_EXCLUDED_CV_710'), 'Excluded project leaked into Faculty PDF!')
      assert.ok(!text.includes('FAC_UNLINKED_PRIVATE_710'), 'Unlinked private project leaked into Faculty PDF!')
    } finally {
      if (srcIds.length > 0) {
        await admin.query('DELETE FROM "GitHubProjectSource" WHERE "id" = ANY($1::text[])', [srcIds])
      }
      if (projIds.length > 0) {
        await admin.query('DELETE FROM "FacultyProject" WHERE "id" = ANY($1::text[])', [projIds])
      }
      await admin.end()
    }
  })
})
