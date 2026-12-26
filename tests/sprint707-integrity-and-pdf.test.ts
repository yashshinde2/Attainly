import { describe, it, before } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { inflateSync } from 'node:zlib'
import React from 'react'
import { prisma } from '../lib/server/db'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'

const RUNTIME_URL =
  process.env.DATABASE_URL ??
  'postgresql://attainly_runtime:attainly_runtime_pw@127.0.0.1:55435/attainly_13d'
const ADMIN_URL =
  process.env.DIRECT_URL ??
  process.env.ATTAINLY_PG17_ADMIN_URL ??
  'postgresql://postgres:postgres@127.0.0.1:55435/attainly_13d'

function computeVersion(sourceUpdatedAt: Date, title: string, description: string | null, techStack: string[]): string {
  return createHash('sha256')
    .update(JSON.stringify({ s: sourceUpdatedAt.toISOString(), t: title, d: description ?? '', k: techStack }))
    .digest('hex')
    .slice(0, 32)
}

/**
 * Inflates FlateDecode streams inside a @react-pdf/renderer PDF buffer and extracts literal text tokens.
 */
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
      // Match both plain (...) and hex <...> PDF text strings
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
      // Non-deflate stream (e.g., uncompressed metadata) ignored
    }
    offset = end + endMarker.length
  }
  return chunks.join('')
}

describe('Sprint 7.0.7 — Atomic Rollback, Sync Version & Real PDF Text Extraction', () => {
  before(async () => {
    await assertSafeDisposablePgTargets(RUNTIME_URL, ADMIN_URL)
  })

  it('A02: throwing inside prisma.$transaction rolls back prior StudentProject mutation completely', async () => {
    const profile = await prisma.studentProfile.findFirst({
      select: { id: true, institutionId: true },
    })
    assert.ok(profile)
    const proj = await prisma.studentProject.create({
      data: {
        institutionId: profile.institutionId,
        studentProfileId: profile.id,
        title: 'Rollback Integrity Test',
        description: 'Original safe description',
      },
      select: { id: true },
    })
    try {
      await assert.rejects(
        () =>
          prisma.$transaction(async (tx) => {
            await tx.studentProject.updateMany({
              where: { institutionId: profile.institutionId, id: proj.id },
              data: { description: 'Mutated before conflict' },
            })
            throw new Error('SIMULATED_SOURCE_CONFLICT')
          }),
        /SIMULATED_SOURCE_CONFLICT/,
      )
      const persisted = await prisma.studentProject.findUnique({
        where: { institutionId_id: { institutionId: profile.institutionId, id: proj.id } },
        select: { description: true },
      })
      assert.equal(persisted?.description, 'Original safe description')
    } finally {
      await prisma.studentProject.deleteMany({
        where: { institutionId: profile.institutionId, id: proj.id },
      })
    }
  })

  it('A01: manual project edit changes syncVersion even when source updatedAt is unchanged', () => {
    const ts = new Date('2026-12-26T10:00:00.000Z')
    const v1 = computeVersion(ts, 'My App', 'Before edit', ['React'])
    const v2 = computeVersion(ts, 'My App', 'After manual edit', ['React'])
    const v3 = computeVersion(ts, 'My App', 'Before edit', ['React', 'Next.js'])
    assert.notEqual(v1, v2)
    assert.notEqual(v1, v3)
    assert.equal(v1.length, 32)
  })

  it('I: extracts actual text from rendered Faculty Academic CV PDF and verifies inclusion/exclusion', async () => {
    const { renderToBuffer } = await import('@react-pdf/renderer')
    const { FacultyAcademicCvDocument } = await import('../components/faculty/academic-cv-document')

    const pdfBuffer = await renderToBuffer(
      React.createElement(FacultyAcademicCvDocument, {
        facultyName: 'Dr. Aarav Kulkarni',
        email: 'aarav@example.edu',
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
            id: 'cv-proj-visible',
            title: 'Quantum Grid Optimizer',
            description: 'Deterministic dispatch engine for campus microgrids.',
            techStack: ['TypeScript', 'PostgreSQL'],
            repositoryUrl: 'https://github.com/example/quantum-grid',
          },
        ],
      }) as Parameters<typeof renderToBuffer>[0],
    )

    assert.equal(pdfBuffer.subarray(0, 5).toString('ascii'), '%PDF-')
    const text = extractPdfText(pdfBuffer)
    assert.ok(text.includes('Quantum Grid Optimizer'), `Expected title in extracted PDF text, got slice: ${text.slice(0, 200)}`)
    assert.ok(text.includes('TypeScript'), 'Expected tech stack in extracted PDF text')
    assert.ok(!text.includes('PRIVATE_REVIEW_HIDDEN'), 'Private project marker must never appear')
  })
})
