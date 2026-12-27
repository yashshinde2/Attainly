import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { prisma } from '../lib/server/db'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'
import {
  computeEffectiveExpirationDate,
  DEFAULT_PUBLIC_SHARING_POLICY,
  evaluatePublicSharingPolicy,
} from '../lib/public-verification/policy'
import {
  adminRestorePublicRecordService,
  adminRevokePublicLinkService,
  getInstitutionSharingPolicy,
  getOwnerSharingNotificationsService,
  listPublicSharingRecordsService,
  updateInstitutionSharingPolicyService,
} from '../lib/server/public-verification/policy-service'
import {
  enablePublicVerificationService,
  replacePublicVerificationLinkService,
  resolvePublicVerificationByTokenService,
} from '../lib/server/public-verification/service'
import {
  enableAdminEventShareService,
  getAdminEventShareStateService,
  resolvePublicEventByTokenService,
} from '../lib/server/public-verification/event-service'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'

describe('Sprint 8.5A — Institutional Public Sharing Governance & Privacy Controls', () => {
  it('evaluates policy categories, emergency suspension, and expiration capping', () => {
    const resOk = evaluatePublicSharingPolicy(DEFAULT_PUBLIC_SHARING_POLICY, 'FACULTY_RESEARCH_PAPER')
    assert.equal(resOk.allowed, true)

    const suspended = { ...DEFAULT_PUBLIC_SHARING_POLICY, emergencySuspended: true }
    assert.equal(evaluatePublicSharingPolicy(suspended, 'STUDENT_ACHIEVEMENT').allowed, false)
    assert.equal(evaluatePublicSharingPolicy(suspended, 'STUDENT_ACHIEVEMENT').institutionSuspended, true)

    const catOff = {
      ...DEFAULT_PUBLIC_SHARING_POLICY,
      categories: { ...DEFAULT_PUBLIC_SHARING_POLICY.categories, facultyPatents: false },
    }
    assert.equal(evaluatePublicSharingPolicy(catOff, 'FACULTY_PATENT').allowed, false)
    assert.equal(evaluatePublicSharingPolicy(catOff, 'FACULTY_RESEARCH_PAPER').allowed, true)

    const capped = computeEffectiveExpirationDate(
      { ...DEFAULT_PUBLIC_SHARING_POLICY, defaultLinkExpirationDays: 90, maxLinkExpirationDays: 30 },
      undefined,
      new Date('2026-12-01T00:00:00Z'),
    )
    assert.ok(capped)
    assert.equal(capped.toISOString(), '2026-12-31T00:00:00.000Z')
  })

  it('enforces multi-tenant policy, immediate suspension, admin revocation lock, token masking, and confirmedTeams on PG17', async () => {
    const runtimeUrl = process.env.ATTAINLY_PG17_TEST_URL ?? process.env.DATABASE_URL ?? ''
    const adminUrl = process.env.ATTAINLY_PG17_ADMIN_URL ?? process.env.DIRECT_URL ?? ''
    await assertSafeDisposablePgTargets(runtimeUrl, adminUrl)

    const insts = await prisma.institution.findMany({ take: 2, orderBy: { id: 'asc' }, select: { id: true } })
    const instA = insts[0].id
    const instB = insts[1].id
    const deptA = await prisma.department.findFirstOrThrow({ where: { institutionId: instA }, select: { id: true } })
    const userA = await prisma.user.findFirstOrThrow({ where: { institutionId: instA, isActive: true }, select: { id: true } })

    const pAdminA: AuthenticatedPrincipal = {
      userId: userA.id,
      institutionId: instA,
      roleId: 'role_admin',
      permissions: ['institution:manage', 'event:create'],
    }
    const pFacultyA: AuthenticatedPrincipal = {
      userId: userA.id,
      institutionId: instA,
      roleId: 'role_faculty',
      permissions: ['faculty_research:read_own', 'event:create'],
    }
    const pAdminB: AuthenticatedPrincipal = {
      userId: userA.id,
      institutionId: instB,
      roleId: 'role_admin',
      permissions: ['institution:manage'],
    }

    const origPolicyA = await getInstitutionSharingPolicy(instA)
    let eventId = ''
    let stuProfileId = ''
    let achId = ''

    try {
      // 1. Unauthorized policy update blocked
      await assert.rejects(() =>
        updateInstitutionSharingPolicyService(pFacultyA, { emergencySuspended: true }),
      )

      // 2. Create synthetic student achievement & event in instA
      const existingStu = await prisma.studentProfile.findFirstOrThrow({
        where: { institutionId: instA },
        select: { id: true, userId: true },
      })
      stuProfileId = existingStu.id
      const ownerUserId = existingStu.userId

      const ach = await prisma.achievement.create({
        data: {
          institutionId: instA,
          studentProfileId: stuProfileId,
          title: 'Sprint 8.5A Governance Test Award',
          category: 'TECHNICAL',
          status: 'WINNER',
          awardedAt: new Date('2026-10-01'),
          verificationStatus: 'VERIFIED',
        },
        select: { id: true },
      })
      achId = ach.id
      const pOwner: AuthenticatedPrincipal = {
        userId: ownerUserId,
        institutionId: instA,
        roleId: 'role_student',
        permissions: ['achievement:read_own'],
      }

      const evt = await prisma.event.create({
        data: {
          institutionId: instA,
          departmentId: deptA.id,
          title: 'Governance Test Completed Workshop',
          type: 'WORKSHOP',
          status: 'COMPLETED',
          startsAt: new Date('2026-11-01T04:30:00Z'),
          endsAt: new Date('2026-11-01T10:30:00Z'),
        },
        select: { id: true },
      })
      eventId = evt.id
      await prisma.eventParticipation.create({
        data: {
          institutionId: instA,
          eventId: evt.id,
          userId: userA.id,
          role: 'PARTICIPANT',
          registrationStatus: 'REGISTERED',
          attendanceStatus: 'PRESENT',
          teamName: 'Confirmed Team',
        },
      })

      // 3. Apply 30-day link expiration policy on instA only
      await updateInstitutionSharingPolicyService(pAdminA, {
        defaultLinkExpirationDays: 30,
        emergencySuspended: false,
      })
      const instBPolicy = await getInstitutionSharingPolicy(instB)
      assert.equal(instBPolicy.defaultLinkExpirationDays, null, 'Policy must remain tenant-isolated')

      const share = await enablePublicVerificationService(pOwner, {
        recordType: 'STUDENT_ACHIEVEMENT',
        recordId: ach.id,
        consentAccepted: true,
      })
      assert.ok(share.expiresAt, 'New link must inherit 30-day default expiration')

      const evtShare = await enableAdminEventShareService(pAdminA, {
        eventId: evt.id,
        recordType: 'ADMIN_EVENT_HIGHLIGHTS',
        consentAccepted: true,
      })
      const evtState = await getAdminEventShareStateService(pAdminA, evt.id, 'ADMIN_EVENT_HIGHLIGHTS')
      assert.equal(evtState.preview.stats.confirmedTeams, 1)

      // 4. Emergency suspension immediately stops resolution of BOTH credential & event
      await updateInstitutionSharingPolicyService(pAdminA, { emergencySuspended: true })
      assert.equal((await resolvePublicVerificationByTokenService(share.publicToken)).state, 'DISABLED')
      assert.equal((await resolvePublicEventByTokenService(evtShare.publicToken)).state, 'DISABLED')

      // 5. Resume sharing restores eligibility
      await updateInstitutionSharingPolicyService(pAdminA, { emergencySuspended: false })
      assert.equal((await resolvePublicVerificationByTokenService(share.publicToken)).state, 'VALID')
      assert.equal((await resolvePublicEventByTokenService(evtShare.publicToken)).state, 'VALID')

      // 6. Paginated management table masks publicToken
      const list = await listPublicSharingRecordsService(pAdminA, { page: 1, pageSize: 20, status: 'ALL' })
      const row = list.items.find((i) => i.id === share.id)
      assert.ok(row)
      assert.ok(!row.tokenMasked.includes(share.publicToken))
      assert.ok(row.tokenMasked.includes('••••'))

      // 7. Cross-institution admin cannot see or revoke instA's link
      await assert.rejects(() =>
        adminRevokePublicLinkService(pAdminB, share.id, { reason: 'Cross tenant attempt' }),
      )

      // 8. Admin revocation permanently revokes & blocks owner bypass
      await adminRevokePublicLinkService(pAdminA, share.id, { reason: 'Institutional compliance review' })
      assert.equal((await resolvePublicVerificationByTokenService(share.publicToken)).state, 'REVOKED')
      const revNotifs = await getOwnerSharingNotificationsService(instA, ownerUserId)
      const revNotif = revNotifs.find((n) => n.kind === 'ADMIN_REVOKED' && n.verificationRef === share.verificationRef)
      assert.ok(revNotif, 'Owner must receive ADMIN_REVOKED notification')
      assert.ok(!revNotif.message.includes('compliance review'), 'Internal admin note must not leak in owner notification')
      await assert.rejects(
        () => replacePublicVerificationLinkService(pOwner, share.id),
        /administrator/i,
      )
      await assert.rejects(
        () =>
          enablePublicVerificationService(pOwner, {
            recordType: 'STUDENT_ACHIEVEMENT',
            recordId: ach.id,
            consentAccepted: true,
          }),
        /administrator/i,
      )

      // 9. Admin restoration clears lock, keeps old URL permanently revoked, requires fresh link & new token
      await adminRestorePublicRecordService(pAdminA, share.id, { reason: 'Review resolved by committee' })
      assert.equal((await resolvePublicVerificationByTokenService(share.publicToken)).state, 'REVOKED')
      await assert.rejects(
        () => adminRestorePublicRecordService(pAdminA, share.id, { reason: 'Duplicate restore attempt' }),
        /not currently administratively restricted/i,
      )
      const freshShare = await enablePublicVerificationService(pOwner, {
        recordType: 'STUDENT_ACHIEVEMENT',
        recordId: ach.id,
        consentAccepted: true,
      })
      assert.notEqual(freshShare.publicToken, share.publicToken)
      assert.equal((await resolvePublicVerificationByTokenService(freshShare.publicToken)).state, 'VALID')
      const resNotifs = await getOwnerSharingNotificationsService(instA, ownerUserId)
      assert.ok(resNotifs.some((n) => n.kind === 'ADMIN_RESTORED' && n.verificationRef === share.verificationRef))
    } finally {
      await updateInstitutionSharingPolicyService(pAdminA, {
        emergencySuspended: origPolicyA.emergencySuspended,
        categories: origPolicyA.categories,
        showInstitutionName: origPolicyA.showInstitutionName,
        showInstitutionLogo: origPolicyA.showInstitutionLogo,
        defaultLinkExpirationDays: origPolicyA.defaultLinkExpirationDays,
        maxLinkExpirationDays: origPolicyA.maxLinkExpirationDays,
      }).catch(() => {})
      if (achId) await prisma.publicVerification.deleteMany({ where: { institutionId: instA, recordId: achId } }).catch(() => {})
      if (eventId) await prisma.publicVerification.deleteMany({ where: { institutionId: instA, recordId: eventId } }).catch(() => {})
      if (achId) await prisma.achievement.deleteMany({ where: { institutionId: instA, id: achId } }).catch(() => {})
      if (eventId) await prisma.event.deleteMany({ where: { institutionId: instA, id: eventId } }).catch(() => {})
      await prisma.$disconnect()
    }
  })
})
