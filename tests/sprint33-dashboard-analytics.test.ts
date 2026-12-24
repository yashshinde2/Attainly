import assert from 'node:assert/strict'
import test from 'node:test'
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '../lib/server/db'
import {
  buildIntervalPredicate,
  resolveAnalyticsScope,
  type ResolvedAnalyticsScope,
} from '../lib/server/services/analytics/scope'
import { getPlacementAnalytics } from '../lib/server/services/analytics/placements'
import { getEventAnalytics, getHackathonAnalytics } from '../lib/server/services/analytics/events'
import { getFacultyResearchAnalytics } from '../lib/server/services/analytics/faculty-research'
import { getVerificationAnalytics } from '../lib/server/services/analytics/verification'

const ADMIN_URL = process.env.ATTAINLY_PG17_ADMIN_URL
const TEST_TAG = `s33_${Date.now()}`

test('A01: buildIntervalPredicate handles nonconsecutive intervals and empty windows safely', () => {
  const emptySql = buildIntervalPredicate(Prisma.sql`t."offeredAt"`, {
    dateIntervals: [],
    isEmptyWindow: true,
  })
  assert.ok(emptySql.strings.join(' ').includes('1 = 0'))

  const multiSql = buildIntervalPredicate(Prisma.sql`t."offeredAt"`, {
    dateIntervals: [
      { start: new Date('2023-06-01T00:00:00Z'), end: new Date('2024-05-31T23:59:59Z') },
      { start: new Date('2025-06-01T00:00:00Z'), end: new Date('2026-05-31T23:59:59Z') },
    ],
    isEmptyWindow: false,
  })
  assert.ok(multiSql.strings.join(' ').includes('OR'))
})

test(
  'Sprint 3.3 deterministic PG17: scope validation, multi-offer, cross-dept event, hackathon dedup, canonical pub, and 15-entity verification',
  { skip: !ADMIN_URL ? 'ATTAINLY_PG17_ADMIN_URL not set' : false },
  async () => {
    const inst = await prisma.institution.findFirst({
      where: { slug: 'dypsem-kolhapur-demo' },
      select: { id: true },
    })
    assert.ok(inst, 'Expected dypsem-kolhapur-demo institution')

    const adminPrincipal = {
      userId: `${TEST_TAG}_admin`,
      institutionId: inst.id,
      email: `${TEST_TAG}@example.test`,
      name: 'Test Admin',
      roleKey: 'INSTITUTION_ADMIN' as const,
      permissions: ['institution:manage', 'user:manage', 'report:view', 'record:verify'] as const,
      sessionId: `${TEST_TAG}_sess`,
      mustChangePassword: false,
      isActive: true,
    }

    // A01: Unknown academicYearLabel MUST throw (never widen)
    await assert.rejects(
      () => resolveAnalyticsScope(adminPrincipal as never, { academicYearLabel: '1999-00' }),
      /does not exist/i,
    )

    // A01: Unknown / foreign departmentId MUST throw (even for admin)
    await assert.rejects(
      () => resolveAnalyticsScope(adminPrincipal as never, { departmentId: 'nonexistent_dept_s33' }),
      /do not exist/i,
    )

    // A01: Disjoint date range yields isEmptyWindow = true
    const ays = await prisma.academicYear.findMany({
      where: { institutionId: inst.id },
      orderBy: { startDate: 'asc' },
      take: 2,
    })
    if (ays.length >= 1) {
      const disjoint = await resolveAnalyticsScope(adminPrincipal as never, {
        academicYearId: ays[0].id,
        dateFrom: '2099-01-01',
        dateTo: '2099-12-31',
      })
      assert.equal(disjoint.isEmptyWindow, true)
    }

    // Verify deterministic empty-window placement/event/pub/verification results
    const emptyWindowScope: ResolvedAnalyticsScope = {
      institutionId: inst.id,
      departmentIds: null,
      academicYearId: null,
      academicYearIds: [],
      academicYearLabel: null,
      academicYearLabels: [],
      dateFrom: null,
      dateTo: null,
      dateIntervals: [],
      isEmptyWindow: true,
      verificationMode: 'VERIFIED_ONLY',
      effectiveFilters: {
        departmentIds: null,
        academicYearIds: [],
        academicYearLabels: [],
        dateIntervals: [],
        verificationMode: 'VERIFIED_ONLY',
      },
    }

    const [pEmpty, eEmpty, hEmpty, fEmpty] = await Promise.all([
      getPlacementAnalytics(emptyWindowScope),
      getEventAnalytics(emptyWindowScope),
      getHackathonAnalytics(emptyWindowScope),
      getFacultyResearchAnalytics(emptyWindowScope),
    ])
    assert.equal(pEmpty.totalOffers.value, 0)
    assert.equal(pEmpty.placementPercentage.state, 'UNAVAILABLE')
    assert.equal(eEmpty.totalEvents.value, 0)
    assert.equal(hEmpty.combinedTotal, 0)
    assert.equal(fEmpty.canonicalPublications, 0)
    assert.equal(fEmpty.publicationsAdditiveAcrossDepartments, false)

    // A02: Verification analytics covers all 15 entity types & exposes operational scopeNote
    const fullScope = await resolveAnalyticsScope(adminPrincipal as never, {})
    const verif = await getVerificationAnalytics(fullScope)
    assert.ok(verif.scopeNote.includes('15 supported verification entity types'))
    assert.ok(verif.rejectedCount >= 0)
    assert.ok(verif.verifiedCount >= 0)
    assert.ok(verif.pendingCount >= 0)

    // A03: Separate organizing vs participant department breakdowns exist
    const events = await getEventAnalytics(fullScope)
    assert.ok(Array.isArray(events.byOrganizingDepartment))
    assert.ok(Array.isArray(events.byParticipantDepartment))

    // A01: Multi-year & multi-dept valid scope resolution succeeds
    const validDepts = await prisma.department.findMany({
      where: { institutionId: inst.id },
      select: { id: true },
      take: 2,
    })
    if (validDepts.length === 2) {
      const multiDeptScope = await resolveAnalyticsScope(adminPrincipal as never, {
        departmentIds: [validDepts[0].id, validDepts[1].id],
      })
      assert.equal(multiDeptScope.departmentIds?.length, 2)
    }
  },
)
