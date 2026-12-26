import { describe, it, before } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Client } from 'pg'
import { prisma } from '../lib/server/db'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'
import {
  formatGitHubProjectVisibility,
  normalizeVisibilitySelection,
  parseGitHubProjectVisibility,
} from '../lib/github-visibility'
import {
  compareProjectField,
  detectTechnologies,
  extractFromReadme,
  normalizeGitHubRepoUrl,
} from '../lib/server/github/extractor'

const RUNTIME_URL =
  process.env.DATABASE_URL ??
  'postgresql://attainly_runtime:attainly_runtime_pw@127.0.0.1:55435/attainly_13d'
const ADMIN_URL =
  process.env.DIRECT_URL ??
  process.env.ATTAINLY_PG17_ADMIN_URL ??
  'postgresql://postgres:postgres@127.0.0.1:55435/attainly_13d'

describe('Sprint 7.0.4 — Visibility Enum, Extraction Engine, Tech Detection & Sync', () => {
  before(async () => {
    await assertSafeDisposablePgTargets(RUNTIME_URL, ADMIN_URL)
  })

  it('G01/G04: enforces PROFILE_VISIBLE / PRIVATE_REVIEW transitions on real PG17 and rejects PORTFOLIO_VISIBLE', async () => {
    assert.equal(parseGitHubProjectVisibility('PROFILE_VISIBLE'), 'PROFILE_VISIBLE')
    assert.equal(parseGitHubProjectVisibility('PRIVATE_REVIEW'), 'PRIVATE_REVIEW')
    assert.equal(formatGitHubProjectVisibility('PROFILE_VISIBLE'), 'Profile Visible')
    assert.throws(() => parseGitHubProjectVisibility('PORTFOLIO_VISIBLE'), /Invalid project visibility/i)

    assert.deepEqual(
      normalizeVisibilitySelection({
        visibilityState: 'PRIVATE_REVIEW',
        includeInResume: true,
        isFeatured: true,
      }),
      { visibilityState: 'PRIVATE_REVIEW', includeInResume: false, isFeatured: false },
    )

    const profile = await prisma.studentProfile.findFirst({
      select: { id: true, institutionId: true, userId: true },
    })
    assert.ok(profile)
    const src = await prisma.gitHubProjectSource.create({
      data: {
        institutionId: profile.institutionId,
        ownerUserId: profile.userId,
        githubOwnerId: BigInt(999704001),
        githubRepoId: BigInt(Date.now()),
        repoName: 'vis-transition-test',
        canonicalUrl: 'https://github.com/example/vis-transition-test',
        visibilityState: 'PRIVATE_REVIEW',
        includeInResume: false,
        ownershipVerifiedAt: new Date(),
      },
      select: { id: true },
    })
    try {
      // Real PG17 transition: PRIVATE_REVIEW -> PROFILE_VISIBLE
      await prisma.gitHubProjectSource.update({
        where: { institutionId_id: { institutionId: profile.institutionId, id: src.id } },
        data: { visibilityState: 'PROFILE_VISIBLE', includeInResume: true },
      })
      const visible = await prisma.gitHubProjectSource.findUnique({
        where: { institutionId_id: { institutionId: profile.institutionId, id: src.id } },
        select: { visibilityState: true, includeInResume: true },
      })
      assert.equal(visible?.visibilityState, 'PROFILE_VISIBLE')
      assert.equal(visible?.includeInResume, true)

      // Real PG17 transition: PROFILE_VISIBLE -> PRIVATE_REVIEW
      await prisma.gitHubProjectSource.update({
        where: { institutionId_id: { institutionId: profile.institutionId, id: src.id } },
        data: { visibilityState: 'PRIVATE_REVIEW', includeInResume: false, isFeatured: false },
      })

      // Invalid PORTFOLIO_VISIBLE MUST fail PG17 CHECK constraint
      await assert.rejects(
        () =>
          prisma.gitHubProjectSource.update({
            where: { institutionId_id: { institutionId: profile.institutionId, id: src.id } },
            data: { visibilityState: 'PORTFOLIO_VISIBLE' },
          }),
        /GitHubProjectSource_visibility_check|23514/i,
      )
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

  it('G03: exposes /faculty/projects in navigation and My Projects search intents', () => {
    const navSrc = readFileSync(resolve('lib/portal-navigation.ts'), 'utf8')
    const intentSrc = readFileSync(resolve('lib/search/intent-resolver.ts'), 'utf8')
    assert.match(navSrc, /\/faculty\/projects/)
    assert.match(intentSrc, /intent:faculty:projects/)
    assert.match(intentSrc, /intent:student:projects/)
  })

  it('C: extracts structured README sections, strips noise/HTML/scripts, and preserves Unicode', () => {
    const readme = `
<!-- secret comment -->
[![Build](https://img.shields.io/badge/build-passing-green)](https://example.com)
<script>alert("xss")</script>

## Overview
Attainly is an institutional analytics platform built for महाविद्यालयीन data accuracy and reporting.

## Problem Statement
Colleges struggle to reconcile manual spreadsheets across departments every academic year.

## Objectives
- Centralize verified student achievements
- Provide deterministic institutional reports

## Key Features
- **Role-based access** with tenant isolation
- Automated XLSX and PDF export pipelines

## Installation
\`\`\`bash
npm install && rm -rf /
\`\`\`

## License
MIT License
`
    const parsed = extractFromReadme(readme)
    assert.ok(parsed.description?.includes('महाविद्यालयीन'))
    assert.ok(!parsed.description?.includes('alert("xss")'))
    assert.ok(!parsed.description?.includes('MIT License'))
    assert.ok(parsed.problemStatement?.includes('manual spreadsheets'))
    assert.equal(parsed.objectives.length, 2)
    assert.equal(parsed.features.length, 2)
    assert.equal(parsed.features[0], 'Role-based access with tenant isolation')

    // Missing / badge-only README returns nulls safely
    const badgeOnly = extractFromReadme('![Logo](https://example.com/logo.png)\n---\n')
    assert.equal(badgeOnly.description, null)
    assert.deepEqual(badgeOnly.features, [])
  })

  it('D: detects and deduplicates technologies across manifests while rejecting XXE and malformed JSON', () => {
    const techs = detectTechnologies(
      { TypeScript: 12000, Python: 8000 },
      {
        'package.json': JSON.stringify({
          dependencies: { next: '16.0.0', react: '19.0.0', reactjs: '19.0.0', pg: '8.0.0', prisma: '7.0.0' },
        }),
        'requirements.txt': 'fastapi==0.115.0\nopencv-python>=4.9\ntorch\n# comment\n',
        'pubspec.yaml': 'dependencies:\n  flutter:\n    sdk: flutter\n',
        Dockerfile: 'FROM node:22\n',
      },
    )
    const names = techs.map((t) => t.name)
    assert.ok(names.includes('TypeScript'))
    assert.ok(names.includes('Python'))
    assert.ok(names.includes('Next.js'))
    assert.equal(names.filter((n) => n === 'React').length, 1) // deduplicated!
    assert.ok(names.includes('PostgreSQL'))
    assert.ok(names.includes('Prisma'))
    assert.ok(names.includes('FastAPI'))
    assert.ok(names.includes('OpenCV'))
    assert.ok(names.includes('PyTorch'))
    assert.ok(names.includes('Flutter'))
    assert.ok(names.includes('Docker'))

    // XXE in pom.xml must be ignored cleanly
    const xxeTechs = detectTechnologies(
      {},
      { 'pom.xml': '<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><spring-boot/>' },
    )
    assert.deepEqual(xxeTechs, [])

    // Malformed JSON must not throw
    const badJson = detectTechnologies({}, { 'package.json': '{not valid json' })
    assert.deepEqual(badJson, [])
  })

  it('H/I: performs 3-way field comparison without overwriting manual edits and normalizes GitHub URLs', () => {
    assert.equal(compareProjectField('Old', 'Old', 'New').decision, 'GITHUB_UPDATED')
    assert.equal(compareProjectField('Manual', 'Old', 'Old').decision, 'USER_MODIFIED_PRESERVE')
    assert.equal(compareProjectField('Manual', 'Old', 'New').decision, 'CONFLICT_REVIEW')
    assert.equal(compareProjectField('Keep me', 'Old', null).decision, 'UNCHANGED')

    assert.equal(
      normalizeGitHubRepoUrl('https://www.github.com/YashShinde2/Attainly.git'),
      'https://github.com/yashshinde2/attainly',
    )
    assert.equal(normalizeGitHubRepoUrl('javascript:alert(1)'), null)
    assert.equal(normalizeGitHubRepoUrl('https://evil.example.com/a/b'), null)
  })
})
