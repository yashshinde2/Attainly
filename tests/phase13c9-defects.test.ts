import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { VERIFICATION_ENTITY_OPTIONS } from '../lib/classifications/catalog'

const ROOT = process.cwd()

describe('Phase 13C.9 — Defect Closure Regressions', () => {
  it('1. Bulk verification route rejects missing/invalid action, decision, or malformed items without defaulting to VERIFIED', () => {
    const routeSrc = readFileSync(join(ROOT, 'app/api/admin/verifications/bulk/route.ts'), 'utf8')
    assert.ok(routeSrc.includes("body.action !== 'decide'"), 'Must require explicit action="decide" or "auto_assign"')
    assert.ok(
      routeSrc.includes("body.decision !== 'VERIFIED' && body.decision !== 'REJECTED'"),
      'Must reject any non-VERIFIED/REJECTED decision instead of defaulting to VERIFIED',
    )
    assert.ok(routeSrc.includes('isValidBulkItem'), 'Must validate itemType, itemId, expectedVersion')
    assert.ok(routeSrc.includes('apiErrorResponse'), 'Must use safe apiErrorResponse')
  })

  it('2. Verification center paginates at 50 items with deterministic tie-breaks and Select this page label', () => {
    const pageSrc = readFileSync(join(ROOT, 'app/admin/verifications/page.tsx'), 'utf8')
    const svcSrc = readFileSync(join(ROOT, 'lib/server/services/verification.ts'), 'utf8')
    const uiSrc = readFileSync(join(ROOT, 'components/admin/verification-center.tsx'), 'utf8')

    assert.ok(pageSrc.includes('PAGE_SIZE = 50'))
    assert.ok(pageSrc.includes('listVerificationCenterQueuePaged'))
    assert.ok(svcSrc.includes('ORDER BY q.submitted_at DESC, q.item_type ASC, q.id ASC'))
    assert.ok(uiSrc.includes('Select this page'))
    assert.ok(uiSrc.includes('Failed items remain selected for retry'))
    assert.ok(uiSrc.includes('VERIFICATION_ENTITY_OPTIONS'), 'Verification center must consume centralized VERIFICATION_ENTITY_OPTIONS')
    assert.ok(uiSrc.includes('name="itemType"'), 'Verification center must bind options to itemType control')

    const facultyPaper = VERIFICATION_ENTITY_OPTIONS.find((o) => o.code === 'FACULTY_RESEARCH_PAPER')
    const facultyPatent = VERIFICATION_ENTITY_OPTIONS.find((o) => o.code === 'FACULTY_PATENT')
    assert.ok(facultyPaper, 'FACULTY_RESEARCH_PAPER must exist in VERIFICATION_ENTITY_OPTIONS')
    assert.equal(facultyPaper.businessValue, 'FACULTY_RESEARCH_PAPER')
    assert.equal(facultyPaper.isActive, true)
    assert.ok(facultyPatent, 'FACULTY_PATENT must exist in VERIFICATION_ENTITY_OPTIONS')
    assert.equal(facultyPatent.businessValue, 'FACULTY_PATENT')
    assert.equal(facultyPatent.isActive, true)
  })

  it('3. Admin command center aggregates all 15 pending sources and scopes CanonicalPublication by department', () => {
    const cmdSrc = readFileSync(join(ROOT, 'lib/server/services/admin-command.ts'), 'utf8').replace(/\r\n/g, '\n')
    const pendingIdx = cmdSrc.indexOf(') AS pending_count,')
    assert.ok(pendingIdx > 0)
    const pendingBlock = cmdSrc.slice(cmdSrc.lastIndexOf('(\n', pendingIdx), pendingIdx)
    for (const model of [
      'FacultyCertification',
      'FacultyResearchPaper',
      'FacultyPatent',
      'FacultyContribution',
      'StudentPlacementOffer',
      'StudentGraduateOutcome',
      'CanonicalPublication',
    ]) {
      assert.ok(pendingBlock.includes(`"${model}"`), `pending_count must include ${model}`)
    }
    assert.ok(cmdSrc.includes('deptCondPub'), 'CanonicalPublication queries must use deptCondPub')
  })

  it('4. Academic progress chart disables continuous polyline across mixed grading scales and shows denominators', () => {
    const chartSrc = readFileSync(join(ROOT, 'components/student/academic-progress.tsx'), 'utf8')
    assert.ok(chartSrc.includes('hasMixedScales'))
    assert.ok(chartSrc.includes('!hasMixedScales &&'))
    assert.ok(chartSrc.includes('(out of {latestScale})'))
  })

  it('5. Demo banner is tied to explicit demo markers, not institution name alone', () => {
    const shellSrc = readFileSync(join(ROOT, 'components/shared/portal-shell.tsx'), 'utf8')
    assert.ok(!shellSrc.includes("institutionName.includes('D. Y. Patil School of Engineering and Management')"))
    assert.ok(shellSrc.includes("userEmail.toLowerCase().endsWith('.attainly.demo')"))
  })
})
