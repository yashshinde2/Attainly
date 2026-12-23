import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import {
  buildAchievementCategoryOptions,
  REPORT_DISCOVERY_OPTIONS,
  VERIFICATION_ENTITY_OPTIONS,
} from '../lib/classifications/catalog'
import { searchClassifications } from '../lib/classifications/search'
import {
  buildHierarchicalCategoryPathOptions,
  clearRecentClassifications,
  getRecentClassificationCodes,
  recordRecentClassification,
  resolveChildSubcategoryOptions,
} from '../lib/classifications/selection'
import {
  validateAchievementCategorySelection,
  validateEventCategorySelection,
} from '../lib/server/services/classifications'

const PG17_ADMIN_URL = process.env.ATTAINLY_PG17_ADMIN_URL
const SKIP_REASON = !PG17_ADMIN_URL ? 'ATTAINLY_PG17_ADMIN_URL not set' : false

test('Sprint 2.3 Selection: hierarchical parent-child paths disambiguate duplicate child labels across parents', () => {
  const parents = buildAchievementCategoryOptions([
    { code: 'TECHNICAL', name: 'Technical', subcategories: ['Quiz', 'Hackathon'], isActive: true, sortOrder: 1 },
    { code: 'CULTURAL', name: 'Cultural', subcategories: ['Quiz', 'Dance'], isActive: true, sortOrder: 2 },
  ])
  const paths = buildHierarchicalCategoryPathOptions(parents)
  const quizzes = paths.filter((p) => p.targetSubcategory === 'Quiz')
  assert.equal(quizzes.length, 2)
  assert.deepEqual(
    quizzes.map((q) => q.label).sort(),
    ['Cultural → Quiz', 'Technical → Quiz'],
  )
  assert.deepEqual(
    quizzes.map((q) => q.code).sort(),
    ['CULTURAL::Quiz', 'TECHNICAL::Quiz'],
  )

  const childOpts = resolveChildSubcategoryOptions(parents[0], 'Legacy Workshop')
  assert.ok(childOpts.some((o) => o.code === 'Hackathon' && o.isActive))
  assert.ok(childOpts.some((o) => o.code === 'Legacy Workshop' && o.isLegacy))
})

test('Sprint 2.3 Selection: session-scoped in-memory recency is bounded, deduped, and clears cleanly', () => {
  const scope = 'test:smart-select-recency'
  clearRecentClassifications(scope)
  recordRecentClassification(scope, 'A')
  recordRecentClassification(scope, 'B')
  recordRecentClassification(scope, 'C')
  recordRecentClassification(scope, 'D')
  recordRecentClassification(scope, 'E')
  recordRecentClassification(scope, 'C')
  assert.deepEqual(getRecentClassificationCodes(scope), ['C', 'E', 'D', 'B'])
  clearRecentClassifications(scope)
  assert.deepEqual(getRecentClassificationCodes(scope), [])
})

test('Sprint 2.3 Search: alias discovery covers hack, job, paper, patent, cert, fdp, and empty state', () => {
  assert.equal(searchClassifications(REPORT_DISCOVERY_OPTIONS, 'hack')[0]?.code, 'HACKATHONS')
  assert.ok(searchClassifications(REPORT_DISCOVERY_OPTIONS, 'placement').some((o) => o.code === 'PLACEMENTS'))
  assert.ok(searchClassifications(VERIFICATION_ENTITY_OPTIONS, 'patent').length >= 2)
  assert.ok(searchClassifications(VERIFICATION_ENTITY_OPTIONS, 'paper').length >= 2)
  assert.ok(searchClassifications(VERIFICATION_ENTITY_OPTIONS, 'cert').length >= 2)
  assert.equal(searchClassifications(VERIFICATION_ENTITY_OPTIONS, 'fdp')[0]?.code, 'FACULTY_FDP')
  assert.deepEqual(searchClassifications(VERIFICATION_ENTITY_OPTIONS, 'zzznonexistentxyz'), [])
})

test('Sprint 2.3 Accessibility & Mobile: SmartSelect enforces single hidden input, keyboard safety, and mobile bottom sheet', () => {
  const src = readFileSync(resolve('components/ui/smart-select.tsx'), 'utf8')
  assert.match(src, /<input type="hidden" name=\{name\} value=\{value\}/)
  assert.match(src, /role="combobox"/)
  assert.match(src, /role="listbox"/)
  assert.match(src, /aria-activedescendant/)
  assert.match(src, /e\.key === 'Escape'/)
  assert.match(src, /e\.key === 'Enter'/)
  assert.match(src, /max-h-\[85dvh\]/)
  assert.match(src, /env\(safe-area-inset-bottom\)/)
  assert.match(src, /min-h-\[44px\]/)
  assert.match(src, /No matching options found\./)
})

test('Sprint 2.3 Part 1 PG17: server validation rejects forged legacy codes and preserves real persisted legacy values', { skip: SKIP_REASON }, async () => {
  const pool = new Pool({ connectionString: PG17_ADMIN_URL, max: 2 })
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
  try {
    const inst = await prisma.institution.findFirst({ where: { slug: 'dypsem-kolhapur-demo' } })
    assert.ok(inst, 'DYPSEM institution required')

    // Forged/unmatched legacy achievement code is rejected
    const forgedAch = await validateAchievementCategorySelection(inst.id, 'FORGED_OLD_CODE', null, {
      existingCategoryCode: 'TECHNICAL',
      existingSubcategory: null,
    })
    assert.equal(forgedAch.valid, false)

    // Real persisted unchanged legacy achievement code is accepted
    const unchangedLegacyAch = await validateAchievementCategorySelection(inst.id, 'REMOVED_LEGACY_CAT', 'Old Sub', {
      existingCategoryCode: 'REMOVED_LEGACY_CAT',
      existingSubcategory: 'Old Sub',
    })
    assert.equal(unchangedLegacyAch.valid, true)

    // Forged/unmatched legacy event code is rejected
    const forgedEvt = await validateEventCategorySelection(inst.id, 'FORGED_EVENT_CODE', null, {
      existingCategoryCode: 'HACKATHON',
      existingSubcategory: null,
    })
    assert.equal(forgedEvt.valid, false)

    // Real persisted unchanged legacy event code is accepted
    const unchangedLegacyEvt = await validateEventCategorySelection(inst.id, 'OLD_EVENT_CAT', 'Old Event Sub', {
      existingCategoryCode: 'OLD_EVENT_CAT',
      existingSubcategory: 'Old Event Sub',
    })
    assert.equal(unchangedLegacyEvt.valid, true)
  } finally {
    await prisma.$disconnect()
    await pool.end()
  }
})
