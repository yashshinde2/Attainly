import test from 'node:test'
import assert from 'node:assert/strict'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client'
import {
  buildAchievementCategoryOptions,
  buildEventCategoryOptions,
  getSupportedReportFilterDefs,
  REPORT_DISCOVERY_OPTIONS,
  REPORT_FILTER_DEFINITIONS,
  REPORT_PACKAGE_DISCOVERY_OPTIONS,
  VERIFICATION_ENTITY_OPTIONS,
} from '../lib/classifications/catalog'
import { normalizeSearchText, searchClassifications } from '../lib/classifications/search'
import { REPORT_REGISTRY, type ReportEntityType } from '../lib/reporting-registry'
import { REPORT_PACKAGE_KEYS } from '../lib/report-packages'
import {
  buildSnapshotEffectiveScopeFilters,
  getReportSnapshotPayload,
  runStudioReport,
} from '../lib/server/services/report-studio'
import { generateReportPackage } from '../lib/server/services/report-packages'
import {
  resolveAuthorizedReportDiscoveryOptions,
  resolveAuthorizedVerificationEntityOptions,
  validateAchievementCategorySelection,
  validateEventCategorySelection,
} from '../lib/server/services/classifications'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'

const PG17_ADMIN_URL = process.env.ATTAINLY_PG17_ADMIN_URL
const SKIP_REASON = !PG17_ADMIN_URL ? 'ATTAINLY_PG17_ADMIN_URL not set' : false

function makePrincipal(overrides: Partial<AuthenticatedPrincipal> = {}): AuthenticatedPrincipal {
  return {
    userId: 'usr_test',
    institutionId: 'inst_test',
    roleId: 'role_admin',
    permissions: ['report:view', 'record:verify'],
    ...overrides,
  }
}

test('Sprint 2.2 Classification: registry coverage preserves all 20 reports, 11 packages, and 15 verification entities', () => {
  const registryIds = Object.keys(REPORT_REGISTRY)
  assert.equal(registryIds.length, 20)
  assert.equal(REPORT_DISCOVERY_OPTIONS.length, 20)
  for (const id of registryIds) {
    assert.ok(REPORT_DISCOVERY_OPTIONS.some((o) => o.code === id && o.businessValue === id))
  }

  assert.equal(REPORT_PACKAGE_KEYS.length, 11)
  assert.equal(REPORT_PACKAGE_DISCOVERY_OPTIONS.length, 11)
  for (const key of REPORT_PACKAGE_KEYS) {
    assert.ok(REPORT_PACKAGE_DISCOVERY_OPTIONS.some((o) => o.code === key && o.businessValue === key))
  }

  assert.equal(VERIFICATION_ENTITY_OPTIONS.length, 15)
  const expectedVerTypes = [
    'ACHIEVEMENT', 'CERTIFICATION', 'RESEARCH_PAPER', 'PATENT', 'INTERNSHIP',
    'PLACEMENT_OFFER', 'GRADUATE_OUTCOME',
    'FACULTY_FDP', 'FACULTY_CERTIFICATION', 'FACULTY_RESEARCH_PAPER', 'FACULTY_PATENT',
    'CANONICAL_PUBLICATION', 'FACULTY_GRANT', 'FACULTY_CONSULTANCY', 'FACULTY_CONTRIBUTION',
  ]
  for (const t of expectedVerTypes) {
    assert.ok(VERIFICATION_ENTITY_OPTIONS.some((o) => o.code === t && o.businessValue === t))
  }
})

test('Sprint 2.2 Classification: report filter foundation never exposes unsupported filters', () => {
  for (const [id, entry] of Object.entries(REPORT_REGISTRY)) {
    const defs = getSupportedReportFilterDefs(id as ReportEntityType)
    assert.deepEqual(
      defs.map((d) => d.key),
      entry.allowedFilters,
      `Filter mismatch for preset ${id}`,
    )
    for (const def of defs) {
      assert.ok(REPORT_FILTER_DEFINITIONS[def.key as keyof typeof REPORT_FILTER_DEFINITIONS])
      assert.ok(def.applicablePresets.includes(id))
    }
  }
  const acadDefs = getSupportedReportFilterDefs('STUDENT_ACADEMICS').map((d) => d.key)
  assert.equal(acadDefs.includes('academicYearId'), false)
  assert.equal(acadDefs.includes('dateRange'), false)
})

test('Sprint 2.2 Classification: deterministic search normalization, ranking, deduplication, and legacy handling', () => {
  assert.equal(normalizeSearchText('  Smart_India / Hackathon-2026! '), 'smart india hackathon 2026')

  // Patent search returns both student & faculty patents with clear labels
  const patents = searchClassifications(VERIFICATION_ENTITY_OPTIONS, 'patent')
  assert.ok(patents.some((o) => o.code === 'PATENT'))
  assert.ok(patents.some((o) => o.code === 'FACULTY_PATENT'))

  // Certificate search returns student & faculty certifications
  const certs = searchClassifications(VERIFICATION_ENTITY_OPTIONS, 'certificate')
  assert.ok(certs.some((o) => o.code === 'CERTIFICATION'))
  assert.ok(certs.some((o) => o.code === 'FACULTY_CERTIFICATION'))

  // Placement search finds placement offers and graduate outcomes
  const placements = searchClassifications(VERIFICATION_ENTITY_OPTIONS, 'placement')
  assert.ok(placements.some((o) => o.code === 'PLACEMENT_OFFER'))
  assert.ok(placements.some((o) => o.code === 'GRADUATE_OUTCOME'))

  // Hack search prioritizes Hackathons in report discovery
  const hacks = searchClassifications(REPORT_DISCOVERY_OPTIONS, 'hack')
  assert.equal(hacks[0]?.code, 'HACKATHONS')

  // Paper search discovers research papers / publications
  const papers = searchClassifications(VERIFICATION_ENTITY_OPTIONS, 'paper')
  assert.ok(papers.some((o) => o.code === 'RESEARCH_PAPER'))
  assert.ok(papers.some((o) => o.code === 'FACULTY_RESEARCH_PAPER'))

  // FDP search discovers Faculty FDPs and FDP report
  const fdpsVer = searchClassifications(VERIFICATION_ENTITY_OPTIONS, 'FDP')
  assert.equal(fdpsVer[0]?.code, 'FACULTY_FDP')
  const fdpsRep = searchClassifications(REPORT_DISCOVERY_OPTIONS, 'FDP')
  assert.ok(fdpsRep.some((o) => o.code === 'FACULTY_FDPS'))

  // Duplicate prevention
  const duped = searchClassifications(
    [VERIFICATION_ENTITY_OPTIONS[0], VERIFICATION_ENTITY_OPTIONS[0]],
    '',
  )
  assert.equal(duped.filter((o) => o.code === VERIFICATION_ENTITY_OPTIONS[0].code).length, 1)

  // Inactive hidden for new records, preserved visibly when editing legacy
  const configs = [
    { code: 'TECHNICAL', name: 'Technical', subcategories: ['Hackathon'], isActive: true, sortOrder: 1 },
    { code: 'OLD_CAT', name: 'Old Category', subcategories: ['Legacy Sub'], isActive: false, sortOrder: 2 },
  ]
  const forNew = buildAchievementCategoryOptions(configs, { forNewRecord: true })
  assert.equal(forNew.some((o) => o.code === 'OLD_CAT'), false)
  const forEdit = buildAchievementCategoryOptions(configs, { forNewRecord: true, legacyCode: 'OLD_CAT' })
  const oldOpt = forEdit.find((o) => o.code === 'OLD_CAT')
  assert.ok(oldOpt)
  assert.equal(oldOpt?.isLegacy, true)
  assert.match(oldOpt?.label ?? '', /Legacy/i)

  const unknownLegacy = buildEventCategoryOptions(
    [{ code: 'HACKATHON', label: 'Hackathon', subcategories: ['Ideathon'], isActive: true }],
    { forNewRecord: true, legacyCode: 'REMOVED_EVENT_CAT' },
  )
  assert.ok(unknownLegacy.some((o) => o.code === 'REMOVED_EVENT_CAT' && o.isLegacy === true))
})

test('Sprint 2.2 Classification: role visibility & C03 shared scope helper strip client authorization metadata', () => {
  const noPerm = makePrincipal({ roleId: 'role_student', permissions: [] })
  assert.deepEqual(resolveAuthorizedVerificationEntityOptions(noPerm), [])
  assert.deepEqual(resolveAuthorizedReportDiscoveryOptions(noPerm), [])

  const withPerm = makePrincipal({ roleId: 'role_admin', permissions: ['record:verify', 'report:view'] })
  assert.equal(resolveAuthorizedVerificationEntityOptions(withPerm).length, 15)
  assert.equal(resolveAuthorizedReportDiscoveryOptions(withPerm).length, 20)

  // Client-supplied __effectiveDepartmentIds is always stripped & replaced server-side
  const scoped = buildSnapshotEffectiveScopeFilters(['dept_cse'], {
    __effectiveDepartmentIds: ['dept_evil_other'],
  })
  assert.deepEqual(scoped.__effectiveDepartmentIds, ['dept_cse'])

  const adminScoped = buildSnapshotEffectiveScopeFilters(null, {
    __effectiveDepartmentIds: ['dept_evil_other'],
  })
  assert.equal('__effectiveDepartmentIds' in adminScoped, false)
})

test('Sprint 2.2 C01/C02/C03 + Classification PG17: disjoint single AY, package AY validation, coordinator package snapshot scope, and tenant isolation', { skip: SKIP_REASON }, async () => {
  const pool = new Pool({ connectionString: PG17_ADMIN_URL, max: 2 })
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
  const createdSnapshotIds: string[] = []
  try {
    const inst = await prisma.institution.findFirst({ where: { slug: 'dypsem-kolhapur-demo' } })
    assert.ok(inst, 'DYPSEM institution required')
    const admin = await prisma.user.findFirst({
      where: { institutionId: inst.id, role: { key: 'INSTITUTION_ADMIN' }, isActive: true },
      include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
    })
    assert.ok(admin, 'DYPSEM admin required')
    const adminPrincipal: AuthenticatedPrincipal = {
      userId: admin.id,
      institutionId: inst.id,
      roleId: admin.roleId,
      permissions: admin.role.rolePermissions.map((rp) => rp.permission.key),
    }

    const ays = await prisma.academicYear.findMany({
      where: { institutionId: inst.id },
      orderBy: { startDate: 'asc' },
    })
    assert.ok(ays.length >= 2, 'Need at least 2 academic years')
    const ayFirst = ays[0]

    // C01: Single AY disjoint with valid future date range -> 0 rows (never throws dateFrom > dateTo)
    const disjointSingle = await runStudioReport(adminPrincipal, 'CERTIFICATIONS', {
      academicYearId: ayFirst.id,
      dateFrom: '2090-01-01',
      dateTo: '2090-12-31',
    })
    assert.equal(disjointSingle.totalRows, 0)
    assert.deepEqual(disjointSingle.rows, [])

    // C01: Genuinely inverted user date range STILL throws
    await assert.rejects(
      () => runStudioReport(adminPrincipal, 'CERTIFICATIONS', {
        academicYearId: ayFirst.id,
        dateFrom: '2090-12-31',
        dateTo: '2090-01-01',
      }),
      /Start date cannot be after end date|dateFrom cannot be after dateTo/i,
    )

    // C02: Invalid/nonexistent academicYearId in report package is rejected
    await assert.rejects(
      () => generateReportPackage(adminPrincipal, {
        packageKey: 'EVENT_COMPLETION_REPORT',
        academicYearId: 'nonexistent_ay_id_xyz',
        persistSnapshot: false,
      }),
      /academic year/i,
    )

    // C02: Faculty package intersects explicit dates with AY bounds instead of replacing them
    const faculty = await prisma.facultyProfile.findFirst({
      where: { institutionId: inst.id },
      select: { userId: true },
    })
    assert.ok(faculty, 'Need a faculty profile')
    const facPkg = await generateReportPackage(adminPrincipal, {
      packageKey: 'FACULTY_ANNUAL_ACTIVITY_REPORT',
      targetUserId: faculty.userId,
      academicYearId: ayFirst.id,
      dateFrom: '2090-01-01',
      dateTo: '2090-12-31',
      persistSnapshot: false,
    })
    const wlSection = facPkg.sections.find((s) => s.id === 'workload')
    assert.equal(wlSection?.totalRows ?? 0, 0, 'Disjoint date range + AY must yield 0 workload rows')

    // C03: Coordinator default-filter package snapshot is immediately reopenable by creator & denied to others
    const coord = await prisma.user.findFirst({
      where: { institutionId: inst.id, role: { key: 'DEPARTMENT_COORDINATOR' }, isActive: true },
      include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
    })
    assert.ok(coord, 'DYPSEM coordinator required')
    const coordPrincipal: AuthenticatedPrincipal = {
      userId: coord.id,
      institutionId: inst.id,
      roleId: coord.roleId,
      permissions: coord.role.rolePermissions.map((rp) => rp.permission.key),
    }

    const coordPkg = await generateReportPackage(coordPrincipal, {
      packageKey: 'EVENT_COMPLETION_REPORT',
      persistSnapshot: true,
    })
    createdSnapshotIds.push(coordPkg.snapshotId)

    const reopened = await getReportSnapshotPayload(coordPrincipal, coordPkg.snapshotId)
    assert.ok(reopened, 'Coordinator creator must immediately be able to reopen own package snapshot')

    // Another coordinator in same institution is denied (creator-only sharing)
    const otherCoordPrincipal: AuthenticatedPrincipal = {
      ...coordPrincipal,
      userId: 'other_coord_user_id_xyz',
    }
    const deniedOther = await getReportSnapshotPayload(otherCoordPrincipal, coordPkg.snapshotId)
    assert.equal(deniedOther, null, 'Other coordinator must not reopen creator package snapshot')

    // Classification validation: reject unknown category & invalid parent-child subcategory
    const badCat = await validateAchievementCategorySelection(inst.id, 'NONEXISTENT_CAT_XYZ', null)
    assert.equal(badCat.valid, false)

    const validAchCfg = await prisma.achievementCategoryConfig.findFirst({
      where: { institutionId: inst.id, isActive: true },
    })
    if (validAchCfg && validAchCfg.subcategories.length > 0) {
      const okSel = await validateAchievementCategorySelection(inst.id, validAchCfg.code, validAchCfg.subcategories[0])
      assert.equal(okSel.valid, true)
      const badSub = await validateAchievementCategorySelection(inst.id, validAchCfg.code, 'DEFINITELY_NOT_A_CHILD_SUBCAT_XYZ')
      assert.equal(badSub.valid, false)
    }

    const badEvtCat = await validateEventCategorySelection(inst.id, 'FOREIGN_EVENT_CAT_XYZ', null)
    assert.equal(badEvtCat.valid, false)
  } finally {
    if (createdSnapshotIds.length > 0) {
      await prisma.reportSnapshot.deleteMany({ where: { id: { in: createdSnapshotIds } } })
    }
    await prisma.$disconnect()
    await pool.end()
  }
})
