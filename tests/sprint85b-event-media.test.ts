import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { prisma } from '../lib/server/db'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'
import {
  generateEventShareCaption,
  isSafeHttpsExternalUrl,
} from '../lib/public-verification/event-sharing'
import {
  getInstitutionSharingPolicy,
  updateInstitutionSharingPolicyService,
} from '../lib/server/public-verification/policy-service'
import {
  addEventMediaService,
  setExternalRegistrationUrlService,
  setParticipantWinnerConsentService,
  updateEventMediaStatusService,
} from '../lib/server/public-verification/event-media-service'
import {
  enableAdminEventShareService,
  resolvePublicEventByTokenService,
} from '../lib/server/public-verification/event-service'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'

describe('Sprint 8.5B — Event Media, Winner Recognition, External Registration & Reminder Templates', () => {
  it('validates external HTTPS registration URLs strictly', () => {
    assert.equal(isSafeHttpsExternalUrl('https://events.example.edu/register'), true)
    assert.equal(isSafeHttpsExternalUrl('http://events.example.edu/register'), false)
    assert.equal(isSafeHttpsExternalUrl('javascript:alert(1)'), false)
    assert.equal(isSafeHttpsExternalUrl('data:text/html,hi'), false)
    assert.equal(isSafeHttpsExternalUrl('https://localhost/register'), false)
    assert.equal(isSafeHttpsExternalUrl('https://127.0.0.1/register'), false)
    assert.equal(isSafeHttpsExternalUrl('https://user:pass@events.example.edu/'), false)
  })

  it('generates deterministic captions across reminder and winner templates', () => {
    const base = {
      recordType: 'ADMIN_EVENT_ANNOUNCEMENT' as const,
      title: 'Smart Campus Summit',
      categoryLabel: 'Conference',
      eventStatus: 'PUBLISHED',
      startsAtIso: '2027-02-15T04:30:00Z',
      registrationDeadlineIso: '2027-02-10T18:29:00Z',
      publicUrl: 'https://attainly.test/events/public/xyz',
      style: 'professional' as const,
    }
    assert.match(generateEventShareCaption({ ...base, template: 'registrations_open' }), /open/i)
    assert.match(generateEventShareCaption({ ...base, template: 'registration_reminder' }), /reminder/i)
    assert.match(generateEventShareCaption({ ...base, template: 'closing_soon' }), /closing soon/i)
    assert.match(generateEventShareCaption({ ...base, template: 'last_day' }), /last day/i)
    assert.match(
      generateEventShareCaption({
        ...base,
        recordType: 'ADMIN_EVENT_HIGHLIGHTS',
        eventStatus: 'COMPLETED',
        template: 'winner_announcement',
        winners: [{ displayName: 'Riya Deshmukh', position: 'Winner', teamName: 'Nova', departmentName: 'CSE' }],
      }),
      /Riya Deshmukh/,
    )
  })

  it('enforces media approval, immediate withdrawal, partial team winner consent, and external URL gates on PG17', async () => {
    const runtimeUrl = process.env.ATTAINLY_PG17_TEST_URL ?? process.env.DATABASE_URL ?? ''
    const adminUrl = process.env.ATTAINLY_PG17_ADMIN_URL ?? process.env.DIRECT_URL ?? ''
    await assertSafeDisposablePgTargets(runtimeUrl, adminUrl)

    const inst = await prisma.institution.findFirstOrThrow({ orderBy: { id: 'asc' }, select: { id: true } })
    const dept = await prisma.department.findFirstOrThrow({ where: { institutionId: inst.id }, select: { id: true } })
    const users = await prisma.user.findMany({ where: { institutionId: inst.id, isActive: true }, take: 2, select: { id: true } })
    const admin = users[0]
    const teammate = users[1] || users[0]
    const origPolicy = await getInstitutionSharingPolicy(inst.id)

    const pAdmin: AuthenticatedPrincipal = {
      userId: admin.id,
      institutionId: inst.id,
      roleId: 'role_admin',
      permissions: ['institution:manage', 'event:create'],
    }
    let evtId = ''
    try {
      const evt = await prisma.event.create({
        data: {
          institutionId: inst.id,
          departmentId: dept.id,
          title: 'Sprint 8.5B Media & Winner Event',
          type: 'HACKATHON',
          status: 'PUBLISHED',
          startsAt: new Date('2027-04-01T04:30:00Z'),
          endsAt: new Date('2027-04-02T10:30:00Z'),
          registrationDeadline: new Date('2027-03-25T18:29:00Z'),
        },
        select: { id: true },
      })
      evtId = evt.id
      const p1 = await prisma.eventParticipation.create({
        data: {
          institutionId: inst.id,
          eventId: evt.id,
          userId: admin.id,
          role: 'PARTICIPANT',
          position: 'Winner',
          teamName: 'Team Aurora',
        },
        select: { id: true },
      })
      let p2Id = ''
      if (teammate.id !== admin.id) {
        const p2 = await prisma.eventParticipation.create({
          data: {
            institutionId: inst.id,
            eventId: evt.id,
            userId: teammate.id,
            role: 'PARTICIPANT',
            position: 'Winner',
            teamName: 'Team Aurora',
          },
          select: { id: true },
        })
        p2Id = p2.id
      }

      // Reset policy flags to strict defaults (false)
      await updateInstitutionSharingPolicyService(pAdmin, {
        futureControls: {
          approvedEventPhotos: false,
          winnerNameDisclosure: false,
          externalRegistrationUrls: false,
        },
      })

      const share = await enableAdminEventShareService(pAdmin, {
        eventId: evt.id,
        recordType: 'ADMIN_EVENT_ANNOUNCEMENT',
        consentAccepted: true,
      })

      // 1. Add media — starts PRIVATE, approval requires explicit consent confirmation
      const media = await addEventMediaService(pAdmin, {
        eventId: evt.id,
        mediaUrl: 'https://cdn.example.edu/events/poster-85b.png',
        kind: 'POSTER',
        altText: 'Hackathon official poster',
      })
      assert.equal(media.approvalStatus, 'PRIVATE')
      await assert.rejects(() =>
        updateEventMediaStatusService(pAdmin, evt.id, media.id, { action: 'APPROVE', consentConfirmed: false }),
      )
      await updateEventMediaStatusService(pAdmin, evt.id, media.id, {
        action: 'APPROVE',
        consentConfirmed: true,
        consentBasis: 'Institutional media release signed',
      })

      // Policy OFF => approved media still hidden!
      const hiddenRes = await resolvePublicEventByTokenService(share.publicToken)
      assert.equal(hiddenRes.state, 'VALID')
      if (hiddenRes.state === 'VALID') {
        assert.equal(hiddenRes.poster, null)
        assert.equal(hiddenRes.winners.length, 0)
      }

      // 2. Consent for member 1 only (partial team consent)
      await setParticipantWinnerConsentService(pAdmin, {
        participationId: p1.id,
        publicRecognitionApproved: true,
        publicDisplayName: 'Consented Winner',
      })

      // 3. Reject unsafe external URL & enforce policy gate
      await assert.rejects(() =>
        setExternalRegistrationUrlService(pAdmin, {
          eventId: evt.id,
          externalRegistrationUrl: 'javascript:alert(1)',
          externalRegistrationApproved: true,
        }),
      )
      await assert.rejects(() =>
        setExternalRegistrationUrlService(pAdmin, {
          eventId: evt.id,
          externalRegistrationUrl: 'https://events.example.edu/reg',
          externalRegistrationApproved: true,
        }),
      )

      // 4. Enable all 3 Sprint 8.5B policy flags
      await updateInstitutionSharingPolicyService(pAdmin, {
        futureControls: {
          approvedEventPhotos: true,
          winnerNameDisclosure: true,
          externalRegistrationUrls: true,
        },
      })
      await setExternalRegistrationUrlService(pAdmin, {
        eventId: evt.id,
        externalRegistrationUrl: 'https://events.example.edu/reg',
        externalRegistrationApproved: true,
      })

      const liveRes = await resolvePublicEventByTokenService(share.publicToken)
      assert.equal(liveRes.state, 'VALID')
      if (liveRes.state === 'VALID') {
        assert.ok(liveRes.poster)
        assert.equal(liveRes.registrationState, 'EXTERNAL_REGISTRATION')
        assert.equal(liveRes.externalRegistrationUrl, 'https://events.example.edu/reg')
        assert.equal(liveRes.winners.length, 1, 'Only consented team member may be displayed')
        assert.equal(liveRes.winners[0].displayName, 'Consented Winner')
        assert.ok(p2Id === '' || liveRes.winners.length === 1)
      }

      // 5. Immediate withdrawal removes poster on next request
      await updateEventMediaStatusService(pAdmin, evt.id, media.id, { action: 'WITHDRAW' })
      const afterWithdraw = await resolvePublicEventByTokenService(share.publicToken)
      assert.equal(afterWithdraw.state, 'VALID')
      if (afterWithdraw.state === 'VALID') {
        assert.equal(afterWithdraw.poster, null)
      }
    } finally {
      await updateInstitutionSharingPolicyService(pAdmin, {
        futureControls: origPolicy.futureControls,
      }).catch(() => {})
      if (evtId) {
        await prisma.publicVerification.deleteMany({ where: { institutionId: inst.id, recordId: evtId } }).catch(() => {})
        await prisma.eventPublicMedia.deleteMany({ where: { institutionId: inst.id, eventId: evtId } }).catch(() => {})
        await prisma.event.deleteMany({ where: { institutionId: inst.id, id: evtId } }).catch(() => {})
      }
      await prisma.$disconnect()
    }
  })
})
