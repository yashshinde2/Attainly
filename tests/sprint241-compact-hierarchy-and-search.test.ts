import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { REPORT_DISCOVERY_OPTIONS } from '../lib/classifications/catalog'
import { searchClassifications } from '../lib/classifications/search'
import { resolveAuthorizedSearchIntents } from '../lib/search/intent-resolver'

test('Sprint 2.4.1 Theme: SmartSelect and SmartMultiSelect never use orange bg-accent or purple text-accent-foreground', () => {
  const selectSrc = readFileSync(resolve('components/ui/smart-select.tsx'), 'utf8')
  const multiSrc = readFileSync(resolve('components/ui/smart-multi-select.tsx'), 'utf8')
  assert.doesNotMatch(selectSrc, /bg-accent|text-accent-foreground/)
  assert.doesNotMatch(multiSrc, /bg-accent|text-accent-foreground/)
  assert.match(selectSrc, /bg-muted text-foreground/)
})

test('Sprint 2.4.1 Compact & Hierarchy: progressive groups, Back control, ArrowLeft/Right, and compact geometry', () => {
  const selectSrc = readFileSync(resolve('components/ui/smart-select.tsx'), 'utf8')
  assert.match(selectSrc, /min-h-\[40px\]/)
  assert.match(selectSrc, /h-\[38px\]/)
  assert.match(selectSrc, /min-h-\[34px\]/)
  assert.match(selectSrc, /max-h-\[268px\]/)
  assert.match(selectSrc, /ChevronLeft/)
  assert.match(selectSrc, /ChevronRight/)
  assert.match(selectSrc, /ArrowLeft/)
  assert.match(selectSrc, /ArrowRight/)
  assert.match(selectSrc, /MAX_INITIAL_SEARCH_RESULTS = 12/)

  const multiSrc = readFileSync(resolve('components/ui/smart-multi-select.tsx'), 'utf8')
  assert.match(multiSrc, /selectedOptions\.slice\(0, 2\)/)
  assert.match(multiSrc, /\+\{selectedOptions\.length - 2\}/)
})

test('Sprint 2.4.1 Search: bounded typo tolerance finds hackthon while keeping exact matches ranked first', () => {
  const typoMatches = searchClassifications(REPORT_DISCOVERY_OPTIONS, 'hackthon')
  assert.equal(typoMatches[0]?.code, 'HACKATHONS')

  const exactMatches = searchClassifications(REPORT_DISCOVERY_OPTIONS, 'hackathons')
  assert.equal(exactMatches[0]?.code, 'HACKATHONS')
})

test('Sprint 2.4.1 Universal Search: deterministic intents are strictly authorized by principal permissions', () => {
  const studentPerms = ['achievement:create_own', 'student_profile:edit_own', 'student_profile:read_own']
  const studentHits = resolveAuthorizedSearchIntents(studentPerms, 'add achievement')
  assert.equal(studentHits[0]?.href, '/student/achievements')

  // Student must NEVER receive admin verification or report studio destinations
  assert.deepEqual(resolveAuthorizedSearchIntents(studentPerms, 'pending certificates'), [])
  assert.deepEqual(resolveAuthorizedSearchIntents(studentPerms, 'placement report'), [])

  // Faculty receives Academic CV & FDP
  const facultyPerms = ['faculty_profile:edit_own', 'faculty_profile:read_own']
  assert.equal(resolveAuthorizedSearchIntents(facultyPerms, 'academic cv')[0]?.href, '/faculty/cv')
  assert.equal(resolveAuthorizedSearchIntents(facultyPerms, 'fdp')[0]?.href, '/faculty/development')

  // Verifier / Admin receives filtered Pending Certifications & Report Studio
  const adminPerms = ['record:verify', 'report:view', 'user:manage', 'event:create']
  assert.equal(
    resolveAuthorizedSearchIntents(adminPerms, 'pending certificates')[0]?.href,
    '/admin/verifications?itemType=CERTIFICATION',
  )
  assert.equal(resolveAuthorizedSearchIntents(adminPerms, 'placement report')[0]?.href, '/admin/reports?type=PLACEMENTS')
})
