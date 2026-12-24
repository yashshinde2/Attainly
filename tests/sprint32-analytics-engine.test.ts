import assert from 'node:assert/strict'
import test from 'node:test'
import { filterCreateTargetsByPermittedHrefs } from '../lib/portal-navigation'
import { parseSafeLpaAmount, computeNumericStats } from '../lib/server/services/analytics/scope'
import { ANALYTICS_METRIC_REGISTRY } from '../lib/analytics/metric-registry'
import { getPlacementAnalytics } from '../lib/server/services/analytics/placements'
import { getInternshipAnalytics } from '../lib/server/services/analytics/internships'
import { getEventAnalytics, getHackathonAnalytics } from '../lib/server/services/analytics/events'
import { getFacultyResearchAnalytics } from '../lib/server/services/analytics/faculty-research'
import { getDelegatedPresetAggregate } from '../lib/server/services/analytics/overview'
import { prisma } from '../lib/server/db'

test('A01: filterCreateTargetsByPermittedHrefs separates authorized route from query destination', () => {
  const targets = [
    {
      label: 'Grant Access',
      href: '/admin/access-management?tab=grant-new',
      permissionHref: '/admin/access-management',
      hint: 'Assign time-bound access',
    },
    {
      label: 'Reports',
      href: '/admin/reports',
      hint: 'Reports',
    },
    {
      label: 'Malicious',
      href: '//evil.example.com/admin',
      permissionHref: '/admin/reports',
      hint: 'Blocked protocol-relative',
    },
  ]

  const adminSet = new Set(['/admin/access-management', '/admin/reports'])
  const adminResult = filterCreateTargetsByPermittedHrefs(targets, adminSet)
  assert.deepEqual(
    adminResult.map((t) => t.label),
    ['Grant Access', 'Reports'],
  )

  const limitedSet = new Set(['/admin/reports'])
  const limitedResult = filterCreateTargetsByPermittedHrefs(targets, limitedSet)
  assert.deepEqual(
    limitedResult.map((t) => t.label),
    ['Reports'],
  )
})

test('parseSafeLpaAmount rejects mixed/foreign/monthly units and accepts valid INR LPA', () => {
  assert.equal(parseSafeLpaAmount('12 LPA'), 12)
  assert.equal(parseSafeLpaAmount('₹ 8.5 Lakhs'), 8.5)
  assert.equal(parseSafeLpaAmount('6.25'), 6.25)
  assert.equal(parseSafeLpaAmount('USD 120000'), null)
  assert.equal(parseSafeLpaAmount('$90,000'), null)
  assert.equal(parseSafeLpaAmount('50000/month'), null)
  assert.equal(parseSafeLpaAmount('0'), null)
  assert.equal(parseSafeLpaAmount('not-a-number'), null)

  const stats = computeNumericStats([6, 8, 12, 14])
  assert.deepEqual(stats, { count: 4, min: 6, max: 14, mean: 10, median: 10 })
  assert.equal(computeNumericStats([]), null)
})

test('ANALYTICS_METRIC_REGISTRY documents non-additivity and unavailable placement denominator', () => {
  assert.equal(ANALYTICS_METRIC_REGISTRY['placements.placement_percentage'].denominator?.includes('unavailable'), true)
  assert.equal(ANALYTICS_METRIC_REGISTRY['faculty.canonical_publications'].additiveAcrossDepartments, false)
  assert.equal(ANALYTICS_METRIC_REGISTRY['hackathons.combined_total'].verificationPolicy, 'CONFIRMED_ATTENDED')
})

test('PG17 analytics engine: empty/isolated tenant, placement, internship, events, hackathons & canonical pubs', async () => {
  // Use a guaranteed non-existent institution ID for empty/zero-denominator checks
  const emptyScope = {
    institutionId: '__sprint32_empty_inst__',
    departmentIds: null,
    academicYearId: null,
    academicYearIds: [],
    academicYearLabel: null,
    academicYearLabels: [],
    dateFrom: null,
    dateTo: null,
    dateIntervals: [],
    isEmptyWindow: false,
    verificationMode: 'VERIFIED_ONLY' as const,
    effectiveFilters: {
      departmentIds: null,
      academicYearIds: [],
      academicYearLabels: [],
      dateIntervals: [],
      verificationMode: 'VERIFIED_ONLY' as const,
    },
  }

  const [emptyPlacements, emptyInternships, emptyEvents, emptyHack, emptyFac] = await Promise.all([
    getPlacementAnalytics(emptyScope),
    getInternshipAnalytics(emptyScope),
    getEventAnalytics(emptyScope),
    getHackathonAnalytics(emptyScope),
    getFacultyResearchAnalytics(emptyScope),
  ])

  assert.equal(emptyPlacements.totalOffers.state, 'NO_DATA')
  assert.equal(emptyPlacements.totalOffers.value, 0)
  assert.equal(emptyPlacements.placementPercentage.state, 'UNAVAILABLE')
  assert.equal(emptyPlacements.placementPercentage.value, null)
  assert.equal(emptyPlacements.packageStatsLpa.state, 'NO_DATA')
  assert.equal(emptyPlacements.packageStatsLpa.value, null)
  assert.equal(emptyInternships.durationDaysStats.state, 'NO_DATA')
  assert.equal(emptyEvents.attendanceConversionRate.state, 'NO_DATA')
  assert.equal(emptyEvents.attendanceConversionRate.value, null)
  assert.equal(emptyHack.combinedTotal, 0)
  assert.equal(emptyFac.canonicalPublications, 0)
  assert.equal(emptyFac.publicationsAdditiveAcrossDepartments, false)

  // Verify against existing DYPSEM synthetic institution (read-only!)
  const inst = await prisma.institution.findFirst({
    where: { slug: 'dypsem-kolhapur-demo' },
    select: { id: true },
  })
  if (!inst) return

  const dypScope = {
    institutionId: inst.id,
    departmentIds: null,
    academicYearId: null,
    academicYearIds: [],
    academicYearLabel: null,
    academicYearLabels: [],
    dateFrom: null,
    dateTo: null,
    dateIntervals: [],
    isEmptyWindow: false,
    verificationMode: 'VERIFIED_ONLY' as const,
    effectiveFilters: {
      departmentIds: null,
      academicYearIds: [],
      academicYearLabels: [],
      dateIntervals: [],
      verificationMode: 'VERIFIED_ONLY' as const,
    },
  }

  const [placements, internships, events, hack, fac] = await Promise.all([
    getPlacementAnalytics(dypScope),
    getInternshipAnalytics(dypScope),
    getEventAnalytics(dypScope),
    getHackathonAnalytics(dypScope),
    getFacultyResearchAnalytics(dypScope),
  ])

  assert.ok((placements.uniqueStudentsPlaced.value ?? 0) <= (placements.acceptedOffers.value ?? 0))
  assert.ok((placements.acceptedOffers.value ?? 0) <= (placements.totalOffers.value ?? 0))
  assert.equal(placements.placementPercentage.state, 'UNAVAILABLE')
  assert.ok((internships.uniqueStudents.value ?? 0) <= (internships.totalInternships.value ?? 0))
  assert.ok(events.uniqueStudentParticipants <= (events.attended.value ?? 0))
  assert.equal(hack.combinedTotal, hack.externalAchievements + hack.internalParticipations)
  assert.ok(hack.uniqueStudents <= hack.combinedTotal)

  // Canonical publication non-additivity invariant: institution unique <= SUM(dept unique)
  const deptPubSum = fac.canonicalPublicationsByDepartment.reduce(
    (acc, d) => acc + d.uniquePublicationCount,
    0,
  )
  assert.ok(fac.canonicalPublications <= deptPubSum || fac.canonicalPublications === 0)

  // Parity with getDelegatedPresetAggregate for PLACEMENTS
  const delegPlacements = await getDelegatedPresetAggregate(dypScope, 'PLACEMENTS')
  assert.equal(delegPlacements.rawTotal, placements.totalOffers.value ?? 0)
  assert.equal(delegPlacements.secondaryCount, placements.uniqueStudentsPlaced.value ?? 0)
})
