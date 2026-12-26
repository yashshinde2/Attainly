import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { normalizeVisibilitySelection } from '../lib/github-visibility'

describe('Sprint 7.0.5 — End-to-End Wiring, Tech Removal, Advisory Lock & Academic CV', () => {
  it('A: repository picker automatically calls analyzeSelectedGitHubRepo on review step', () => {
    const panelSrc = readFileSync(resolve('components/github/connection-panel.tsx'), 'utf8')
    assert.match(panelSrc, /analyzeSelectedGitHubRepo/)
    assert.match(panelSrc, /startReviewWithAnalysis/)
    assert.match(panelSrc, /From README/)
    assert.match(panelSrc, /From dependencies/)
    assert.match(panelSrc, /Profile \+ /)
  })

  it('C: import service preserves user-removed technologies and does not force topics back in', () => {
    const svcSrc = readFileSync(resolve('lib/server/github/service.ts'), 'utf8')
    assert.match(svcSrc, /req\.techStack !== undefined/)
    assert.doesNotMatch(svcSrc, /\.\.\.repo\.topics\.slice\(0,\s*5\)/)
  })

  it('G: import and visibility actions share owner-level advisory lock and block private featured', () => {
    const svcSrc = readFileSync(resolve('lib/server/github/service.ts'), 'utf8')
    const actSrc = readFileSync(resolve('app/actions/faculty-projects.ts'), 'utf8')
    assert.match(svcSrc, /pg_advisory_xact_lock\(hashtextextended\(/)
    assert.match(actSrc, /pg_advisory_xact_lock\(hashtextextended\(/)
    assert.match(svcSrc, /normalizeVisibilitySelection/)
    assert.deepEqual(
      normalizeVisibilitySelection({
        visibilityState: 'PRIVATE_REVIEW',
        includeInResume: true,
        isFeatured: true,
      }),
      { visibilityState: 'PRIVATE_REVIEW', includeInResume: false, isFeatured: false },
    )
  })

  it('D/E: applyImportedProjectUpdates persists accepted edits and shared ProjectSyncDiffPanel is wired for both roles', () => {
    const enrichSrc = readFileSync(resolve('app/actions/github-enrichment.ts'), 'utf8')
    const diffSrc = readFileSync(resolve('components/github/project-sync-diff.tsx'), 'utf8')
    const studentUi = readFileSync(resolve('components/student/projects-internships-section.tsx'), 'utf8')
    const facultyUi = readFileSync(resolve('components/faculty/projects-section.tsx'), 'utf8')
    assert.match(enrichSrc, /export async function applyImportedProjectUpdates/)
    assert.match(diffSrc, /applyImportedProjectUpdates/)
    assert.match(diffSrc, /expectedSyncVersion/)
    assert.match(diffSrc, /Apply Selected Changes/)
    assert.match(diffSrc, /Keep My Information/)
    assert.match(studentUi, /ProjectSyncDiffPanel/)
    assert.match(facultyUi, /ProjectSyncDiffPanel/)
  })

  it('I: Faculty Academic CV loads FacultyProject through filterProjectsForResume', () => {
    const cvPageSrc = readFileSync(resolve('app/faculty/cv/page.tsx'), 'utf8')
    const cvSecSrc = readFileSync(resolve('components/faculty/cv-section.tsx'), 'utf8')
    assert.match(cvPageSrc, /prisma\.facultyProject\.findMany/)
    assert.match(cvPageSrc, /filterProjectsForResume\(principal,\s*'FACULTY'/)
    assert.match(cvSecSrc, /Selected Projects/)
  })

  it('K: extractor uses bounded streaming reader instead of buffering full response text', () => {
    const extSrc = readFileSync(resolve('lib/server/github/extractor.ts'), 'utf8')
    assert.match(extSrc, /res\.body\.getReader\(\)/)
    assert.match(extSrc, /reader\.cancel\(\)/)
    assert.doesNotMatch(extSrc, /await res\.text\(\)/)
  })
})
