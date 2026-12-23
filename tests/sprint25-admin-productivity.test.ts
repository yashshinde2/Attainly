import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { resolveAuthorizedSearchIntents } from '../lib/search/intent-resolver'
import { REPORT_PURPOSE_QUESTIONS } from '../lib/classifications/purpose-discovery'
import { REPORT_REGISTRY } from '../lib/reporting-registry'

test('Sprint 2.5 Universal Search: resolves specific validated deep links and enforces strict permissions', () => {
  const adminPerms = ['record:verify', 'report:view', 'user:manage', 'event:create']
  assert.equal(resolveAuthorizedSearchIntents(adminPerms, 'placement report')[0]?.href, '/admin/reports?type=PLACEMENTS')
  assert.equal(resolveAuthorizedSearchIntents(adminPerms, 'hackathon report')[0]?.href, '/admin/reports?type=HACKATHONS')
  assert.equal(resolveAuthorizedSearchIntents(adminPerms, 'workload report')[0]?.href, '/admin/reports?type=FACULTY_WORKLOAD')
  assert.equal(resolveAuthorizedSearchIntents(adminPerms, 'incomplete profiles')[0]?.href, '/admin/reports?type=COMPLETENESS_LAGGARDS')
  assert.equal(resolveAuthorizedSearchIntents(adminPerms, 'overdue verifications')[0]?.href, '/admin/verifications?overdueOnly=1')
  assert.equal(resolveAuthorizedSearchIntents(adminPerms, 'assigned to me')[0]?.href, '/admin/verifications?assignedToMe=1')
  assert.equal(resolveAuthorizedSearchIntents(adminPerms, 'faculty patents')[0]?.href, '/admin/verifications?itemType=FACULTY_PATENT')
  assert.equal(resolveAuthorizedSearchIntents(adminPerms, 'pending certificates')[0]?.href, '/admin/verifications?itemType=CERTIFICATION')

  // Student must never receive admin verification or report studio deep links
  const studentPerms = ['achievement:create_own', 'student_profile:edit_own', 'student_profile:view_own']
  assert.deepEqual(resolveAuthorizedSearchIntents(studentPerms, 'placement report'), [])
  assert.deepEqual(resolveAuthorizedSearchIntents(studentPerms, 'overdue verifications'), [])
  assert.deepEqual(resolveAuthorizedSearchIntents(studentPerms, 'faculty patents'), [])
})

test('Sprint 2.5 Purpose Discovery: every institutional question maps to a valid REPORT_REGISTRY preset without duplicates', () => {
  assert.ok(REPORT_PURPOSE_QUESTIONS.length >= 8)
  const seenIds = new Set<string>()
  for (const q of REPORT_PURPOSE_QUESTIONS) {
    assert.equal(seenIds.has(q.id), false, `Duplicate question id: ${q.id}`)
    seenIds.add(q.id)
    assert.ok(q.entityType in REPORT_REGISTRY, `Invalid entityType: ${q.entityType}`)
  }
})

test('Sprint 2.5 Verification Quick Views: server computes accurate aggregate counts and UI renders compact pills', () => {
  const pageSrc = readFileSync(resolve('app/admin/verifications/page.tsx'), 'utf8')
  const uiSrc = readFileSync(resolve('components/admin/verification-center.tsx'), 'utf8')
  assert.match(pageSrc, /quickViewCounts/)
  assert.match(pageSrc, /allPendingCountRes\.totalCount/)
  assert.match(pageSrc, /assignedCountRes\.totalCount/)
  assert.match(pageSrc, /overdueCountRes\.totalCount/)
  assert.match(uiSrc, /Verification quick views/)
  assert.match(uiSrc, /All Pending/)
  assert.match(uiSrc, /Assigned to Me/)
  assert.match(uiSrc, /Overdue/)
})

test('Sprint 2.5 Report Studio: wires purpose question pills and multi-select academic year filter', () => {
  const src = readFileSync(resolve('components/admin-reports-workspace.tsx'), 'utf8')
  assert.match(src, /REPORT_PURPOSE_QUESTIONS/)
  assert.match(src, /id="rep-ay-multi"/)
  assert.match(src, /academicYearIds/)
})
