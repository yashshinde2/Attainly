import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { prisma } from '../lib/server/db'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'
import { generateEventShareCaption } from '../lib/public-verification/event-sharing'
import {
  enableAdminEventShareService,
  getAdminEventShareStateService,
  replaceAdminEventShareService,
  resolvePublicEventByTokenService,
  revokeAdminEventShareService,
} from '../lib/server/public-verification/event-service'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'
import { deleteTestPublicVerifications } from './helpers/maintenance-cleanup'

describe('Sprint 8.4 — Admin Event Announcements, Highlights & Public Event Pages', () => {
  it('generates deterministic event captions for upcoming, highlights, and cancelled events', () => {
    const upcoming = generateEventShareCaption({
      recordType: 'ADMIN_EVENT_ANNOUNCEMENT',
      title: 'Annual Tech Symposium',
      categoryLabel: 'Technical',
      eventStatus: 'PUBLISHED',
      startsAtIso: '2026-12-30T04:30:00Z',
      venue: 'Main Auditorium',
      institutionName: 'Demo College , Pune',
      publicUrl: 'https://attainly.test/events/public/abc',
      style: 'professional',
    })
    assert.ok(!upcoming.includes(' ,'))
    assert.ok(upcoming.includes('Demo College, Pune'))
    assert.ok(upcoming.includes('Main Auditorium'))

    const cancelled = generateEventShareCaption({
      recordType: 'ADMIN_EVENT_ANNOUNCEMENT',
      title: 'Outdoor Sports Meet',
      categoryLabel: 'Sports',
      eventStatus: 'CANCELLED',
      startsAtIso: '2026-12-30T04:30:00Z',
      publicUrl: 'https://attainly.test/events/public/can',
      style: 'short',
    })
    assert.match(cancelled, /cancelled/i)
  })

  it('enforces draft block, accurate attendance/team counts, cancellation, revocation, replace, and tenant isolation on PG17', async () => {
    const runtimeUrl = process.env.ATTAINLY_PG17_TEST_URL ?? process.env.DATABASE_URL ?? ''
    const adminUrl = process.env.ATTAINLY_PG17_ADMIN_URL ?? process.env.DIRECT_URL ?? ''
    await assertSafeDisposablePgTargets(runtimeUrl, adminUrl)

    const insts = await prisma.institution.findMany({ take: 2, orderBy: { id: 'asc' }, select: { id: true } })
    const instA = insts[0].id
    const instB = insts[1].id
    const deptA = await prisma.department.findFirstOrThrow({ where: { institutionId: instA }, select: { id: true } })
    const adminA = await prisma.user.findFirstOrThrow({ where: { institutionId: instA, isActive: true }, select: { id: true } })
    const stuUsers = await prisma.user.findMany({ where: { institutionId: instA, isActive: true }, take: 2, select: { id: true } })

    const pAdminA: AuthenticatedPrincipal = {
      userId: adminA.id,
      institutionId: instA,
      roleId: 'role_admin',
      permissions: ['event:manage', 'institution:manage'],
    }
    const pAdminB: AuthenticatedPrincipal = {
      userId: adminA.id,
      institutionId: instB,
      roleId: 'role_admin',
      permissions: ['event:manage', 'institution:manage'],
    }
    const pFacultyEventCreator: AuthenticatedPrincipal = {
      userId: adminA.id,
      institutionId: instA,
      roleId: 'role_faculty',
      permissions: ['event:create', 'event:enter_results'],
    }

    const eventIds: string[] = []
    try {
      const draftEvt = await prisma.event.create({
        data: {
          institutionId: instA,
          departmentId: deptA.id,
          title: 'Secret Draft Event',
          type: 'WORKSHOP',
          status: 'DRAFT',
          startsAt: new Date('2027-01-10T04:30:00Z'),
          endsAt: new Date('2027-01-10T10:30:00Z'),
        },
      })
      const pubEvt = await prisma.event.create({
        data: {
          institutionId: instA,
          departmentId: deptA.id,
          title: 'National AI Hackathon',
          type: 'HACKATHON',
          status: 'PUBLISHED',
          venue: 'Innovation Center',
          supportingDocUrls: ['private/internal-budget.pdf'],
          capacity: 1,
          startsAt: new Date('2027-02-01T04:30:00Z'),
          endsAt: new Date('2027-02-02T10:30:00Z'),
        },
      })
      const compEvt = await prisma.event.create({
        data: {
          institutionId: instA,
          departmentId: deptA.id,
          title: 'Cloud Workshop 2026',
          type: 'WORKSHOP',
          status: 'COMPLETED',
          completionSummary: 'Successfully completed hands-on cloud lab.',
          completionReportUrl: 'private/internal-report.pdf',
          startsAt: new Date('2026-11-01T04:30:00Z'),
          endsAt: new Date('2026-11-01T10:30:00Z'),
        },
      })
      const cancelEvt = await prisma.event.create({
        data: {
          institutionId: instA,
          departmentId: deptA.id,
          title: 'Cancelled Seminar',
          type: 'SEMINAR',
          status: 'CANCELLED',
          startsAt: new Date('2027-03-01T04:30:00Z'),
          endsAt: new Date('2027-03-01T08:30:00Z'),
        },
      })
      eventIds.push(draftEvt.id, pubEvt.id, compEvt.id, cancelEvt.id)

      // 1. Draft event strictly blocked
      await assert.rejects(() =>
        enableAdminEventShareService(pAdminA, {
          eventId: draftEvt.id,
          recordType: 'ADMIN_EVENT_ANNOUNCEMENT',
          consentAccepted: true,
        }),
      )

      // 2. Cross-institution isolation & event:create-only denial
      await assert.rejects(() =>
        getAdminEventShareStateService(pAdminB, pubEvt.id, 'ADMIN_EVENT_ANNOUNCEMENT'),
      )
      await assert.rejects(
        () =>
          enableAdminEventShareService(pFacultyEventCreator, {
            eventId: pubEvt.id,
            recordType: 'ADMIN_EVENT_ANNOUNCEMENT',
            consentAccepted: true,
          }),
        /institution administrator/i,
      )

      // 3. Capacity reached check on published event + zero doc path leak
      await prisma.eventParticipation.create({
        data: {
          institutionId: instA,
          eventId: pubEvt.id,
          userId: stuUsers[0].id,
          role: 'PARTICIPANT',
          registrationStatus: 'REGISTERED',
          attendanceStatus: 'PENDING',
        },
      })
      const pubShare = await enableAdminEventShareService(pAdminA, {
        eventId: pubEvt.id,
        recordType: 'ADMIN_EVENT_ANNOUNCEMENT',
        consentAccepted: true,
      })
      const pubRes = await resolvePublicEventByTokenService(pubShare.publicToken)
      assert.equal(pubRes.state, 'VALID')
      if (pubRes.state === 'VALID') {
        assert.equal(pubRes.registrationState, 'CAPACITY_REACHED')
        assert.ok(!JSON.stringify(pubRes).includes('internal-budget.pdf'))
      }

      // 4. Completed event accurate stats (2 registered, 1 confirmed attendance, 1 team, 1 winner)
      await prisma.eventParticipation.create({
        data: {
          institutionId: instA,
          eventId: compEvt.id,
          userId: stuUsers[0].id,
          role: 'PARTICIPANT',
          registrationStatus: 'REGISTERED',
          attendanceStatus: 'PRESENT',
          teamName: 'Team Alpha',
          position: '1st Place',
        },
      })
      if (stuUsers[1] && stuUsers[1].id !== stuUsers[0].id) {
        await prisma.eventParticipation.create({
          data: {
            institutionId: instA,
            eventId: compEvt.id,
            userId: stuUsers[1].id,
            role: 'PARTICIPANT',
            registrationStatus: 'REGISTERED',
            attendanceStatus: 'ABSENT',
            teamName: 'Team Beta',
          },
        })
      }
      const compShare = await enableAdminEventShareService(pAdminA, {
        eventId: compEvt.id,
        recordType: 'ADMIN_EVENT_HIGHLIGHTS',
        consentAccepted: true,
      })
      const compRes = await resolvePublicEventByTokenService(compShare.publicToken)
      assert.equal(compRes.state, 'VALID')
      if (compRes.state === 'VALID') {
        assert.ok(compRes.stats)
        assert.equal(compRes.stats.confirmedAttendance, 1)
        assert.equal(compRes.stats.uniqueParticipants, 1)
        assert.equal(compRes.stats.winnersCount, 1)
        assert.ok(!JSON.stringify(compRes).includes('internal-report.pdf'))
      }

      // 5. Cancelled event clearly marked CANCELLED
      const canShare = await enableAdminEventShareService(pAdminA, {
        eventId: cancelEvt.id,
        recordType: 'ADMIN_EVENT_ANNOUNCEMENT',
        consentAccepted: true,
      })
      const canRes = await resolvePublicEventByTokenService(canShare.publicToken)
      assert.equal(canRes.state, 'VALID')
      if (canRes.state === 'VALID') {
        assert.equal(canRes.eventStatus, 'CANCELLED')
        assert.equal(canRes.registrationState, 'CANCELLED')
      }

      // 6. Replace & Revoke
      const replaced = await replaceAdminEventShareService(pAdminA, pubShare.id)
      assert.notEqual(replaced.publicToken, pubShare.publicToken)
      assert.equal((await resolvePublicEventByTokenService(pubShare.publicToken)).state, 'REVOKED')
      assert.equal((await resolvePublicEventByTokenService(replaced.publicToken)).state, 'VALID')
      await revokeAdminEventShareService(pAdminA, replaced.id)
      assert.equal((await resolvePublicEventByTokenService(replaced.publicToken)).state, 'REVOKED')
    } finally {
      await deleteTestPublicVerifications(adminUrl, instA, eventIds)
      for (const id of eventIds) {
        await prisma.event.deleteMany({ where: { institutionId: instA, id } })
      }
      await prisma.$disconnect()
    }
  })
})
