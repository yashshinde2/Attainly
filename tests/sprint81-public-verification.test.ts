import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { prisma } from '../lib/server/db'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'
import {
  enablePublicVerificationService,
  previewPublicVerificationService,
  replacePublicVerificationLinkService,
  resolvePublicVerificationByTokenService,
  revokePublicVerificationService,
  updatePublicVerificationSettingsService,
} from '../lib/server/public-verification/service'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'
import { deleteTestPublicVerifications } from './helpers/maintenance-cleanup'

describe('Sprint 8.1 — Universal Public Verification & Social Sharing', () => {
  it('verifies full lifecycle: privacy, consent, authority labels, concurrency, revocation, replace, invalidation, allowlist, and isolation', async () => {
    const runtimeUrl = process.env.ATTAINLY_PG17_TEST_URL ?? process.env.DATABASE_URL ?? ''
    const adminUrl = process.env.ATTAINLY_PG17_ADMIN_URL ?? process.env.DIRECT_URL ?? ''
    await assertSafeDisposablePgTargets(runtimeUrl, adminUrl)

    const [tenant] = await prisma.studentProfile.groupBy({
      by: ['institutionId'],
      where: { user: { isActive: true } },
      having: { id: { _count: { gte: 2 } } },
      orderBy: { institutionId: 'asc' },
      take: 1,
    })
    assert.ok(tenant, 'Need at least 2 active students in one institution')

    const students = await prisma.studentProfile.findMany({
      where: { institutionId: tenant.institutionId, user: { isActive: true } },
      orderBy: { id: 'asc' },
      take: 2,
      select: { id: true, userId: true, institutionId: true },
    })
    const [stuA, stuB] = students

    const principalA: AuthenticatedPrincipal = {
      userId: stuA.userId,
      institutionId: stuA.institutionId,
      roleId: 'role_student',
      permissions: ['achievement:read_own', 'achievement:create_own'],
    }
    const principalB: AuthenticatedPrincipal = {
      userId: stuB.userId,
      institutionId: stuB.institutionId,
      roleId: 'role_student',
      permissions: ['achievement:read_own', 'achievement:create_own'],
    }

    const createdAchIds: string[] = []
    const createdCertIds: string[] = []

    try {
      // Seed synthetic verified achievement, pending achievement, rejected achievement, verified certification
      const verifiedAch = await prisma.achievement.create({
        data: {
          institutionId: stuA.institutionId,
          studentProfileId: stuA.id,
          title: 'Sprint 8.1 Verified Hackathon',
          category: 'TECHNICAL',
          status: 'WINNER',
          organizer: 'ISRO',
          description: 'First place team project summary.',
          documentUrls: ['private/secret-cert.pdf'],
          verificationStatus: 'VERIFIED',
          verifiedAt: new Date(),
          awardedAt: new Date('2026-12-01'),
          rejectionReason: 'Internal note should never leak',
        },
      })
      createdAchIds.push(verifiedAch.id)

      const pendingAch = await prisma.achievement.create({
        data: {
          institutionId: stuA.institutionId,
          studentProfileId: stuA.id,
          title: 'Sprint 8.1 Pending Achievement',
          category: 'TECHNICAL',
          status: 'PARTICIPATION',
          verificationStatus: 'PENDING',
        },
      })
      createdAchIds.push(pendingAch.id)

      const rejectedAch = await prisma.achievement.create({
        data: {
          institutionId: stuA.institutionId,
          studentProfileId: stuA.id,
          title: 'Sprint 8.1 Rejected Achievement',
          category: 'TECHNICAL',
          status: 'PARTICIPATION',
          verificationStatus: 'REJECTED',
          rejectionReason: 'Missing certificate',
        },
      })
      createdAchIds.push(rejectedAch.id)

      const verifiedCert = await prisma.studentCertification.create({
        data: {
          institutionId: stuA.institutionId,
          studentProfileId: stuA.id,
          name: 'AWS Solutions Architect Associate',
          issuer: 'Amazon Web Services',
          credentialUrl: 'https://aws.example.com/private-ref',
          fileUrl: 'private/aws-cert.pdf',
          skillsEarned: ['Cloud Architecture', 'IAM'],
          verificationStatus: 'VERIFIED',
          verifiedAt: new Date(),
          issuedAt: new Date('2026-11-15'),
        },
      })
      createdCertIds.push(verifiedCert.id)

      // 1. Preview does NOT create any public verification link (private by default)
      const preview = await previewPublicVerificationService(principalA, {
        recordType: 'STUDENT_ACHIEVEMENT',
        recordId: verifiedAch.id,
      })
      assert.equal(preview.eligible, true)
      assert.equal(preview.authorityKind, 'VERIFIED_BY_INSTITUTION')
      const preCount = await prisma.publicVerification.count({
        where: { institutionId: stuA.institutionId, recordId: verifiedAch.id },
      })
      assert.equal(preCount, 0)

      // 2. Pending & Rejected records cannot be shared
      await assert.rejects(() =>
        enablePublicVerificationService(principalA, {
          recordType: 'STUDENT_ACHIEVEMENT',
          recordId: pendingAch.id,
          consentAccepted: true,
        }),
      )
      await assert.rejects(() =>
        enablePublicVerificationService(principalA, {
          recordType: 'STUDENT_ACHIEVEMENT',
          recordId: rejectedAch.id,
          consentAccepted: true,
        }),
      )

      // 3. Explicit consent required
      await assert.rejects(() =>
        enablePublicVerificationService(principalA, {
          recordType: 'STUDENT_ACHIEVEMENT',
          recordId: verifiedAch.id,
          consentAccepted: false,
        }),
      )

      // 4. Cross-student isolation
      await assert.rejects(() =>
        previewPublicVerificationService(principalB, {
          recordType: 'STUDENT_ACHIEVEMENT',
          recordId: verifiedAch.id,
        }),
      )

      // 5. Concurrent link creation yields single active link with >=256-bit token
      const [link1, link2] = await Promise.all([
        enablePublicVerificationService(principalA, {
          recordType: 'STUDENT_ACHIEVEMENT',
          recordId: verifiedAch.id,
          consentAccepted: true,
        }),
        enablePublicVerificationService(principalA, {
          recordType: 'STUDENT_ACHIEVEMENT',
          recordId: verifiedAch.id,
          consentAccepted: true,
        }),
      ])
      assert.equal(link1.id, link2.id)
      assert.equal(link1.publicToken, link2.publicToken)
      assert.ok(link1.publicToken.length >= 43, 'Expected >=256-bit base64url token')

      // 6. Public resolution returns ONLY allowlisted fields (no PII/doc paths/reviewer notes)
      const resolved = await resolvePublicVerificationByTokenService(link1.publicToken)
      assert.equal(resolved.state, 'VALID')
      const rawJson = JSON.stringify(resolved)
      for (const forbidden of ['secret-cert.pdf', 'Internal note', 'email', 'enrollmentNumber', 'phone', 'address']) {
        assert.ok(!rawJson.includes(forbidden), `Public projection leaked ${forbidden}`)
      }

      // 7. Invalid token returns NOT_FOUND
      assert.equal((await resolvePublicVerificationByTokenService('bad-token')).state, 'NOT_FOUND')

      // 8. Disable & re-enable
      await updatePublicVerificationSettingsService(principalA, link1.id, { status: 'DISABLED' })
      assert.equal((await resolvePublicVerificationByTokenService(link1.publicToken)).state, 'DISABLED')
      await updatePublicVerificationSettingsService(principalA, link1.id, { status: 'ACTIVE', showRecipientName: false })
      const resolvedHidden = await resolvePublicVerificationByTokenService(link1.publicToken)
      assert.equal(resolvedHidden.state, 'VALID')
      if (resolvedHidden.state === 'VALID') {
        assert.equal(resolvedHidden.recipientName, null)
      }

      // 9. Replace revokes old token permanently and issues a fresh token
      const replacement = await replacePublicVerificationLinkService(principalA, link1.id)
      assert.notEqual(replacement.publicToken, link1.publicToken)
      assert.equal((await resolvePublicVerificationByTokenService(link1.publicToken)).state, 'REVOKED')
      assert.equal((await resolvePublicVerificationByTokenService(replacement.publicToken)).state, 'VALID')

      // 10. Revoked link cannot be reactivated
      await assert.rejects(() =>
        updatePublicVerificationSettingsService(principalA, link1.id, { status: 'ACTIVE' }),
      )

      // 11. Source version change invalidates active link
      await prisma.achievement.update({
        where: { institutionId_id: { institutionId: stuA.institutionId, id: verifiedAch.id } },
        data: { version: 2 },
      })
      assert.equal((await resolvePublicVerificationByTokenService(replacement.publicToken)).state, 'VERSION_CHANGED')

      // 12. Verification withdrawal returns INELIGIBLE
      await prisma.achievement.update({
        where: { institutionId_id: { institutionId: stuA.institutionId, id: verifiedAch.id } },
        data: { verificationStatus: 'PENDING' },
      })
      assert.equal((await resolvePublicVerificationByTokenService(replacement.publicToken)).state, 'INELIGIBLE')

      // 13. Verified external certification displays EXTERNALLY_ISSUED_VERIFIED
      const certShare = await enablePublicVerificationService(principalA, {
        recordType: 'STUDENT_CERTIFICATION',
        recordId: verifiedCert.id,
        consentAccepted: true,
      })
      const certResolved = await resolvePublicVerificationByTokenService(certShare.publicToken)
      assert.equal(certResolved.state, 'VALID')
      if (certResolved.state === 'VALID') {
        assert.equal(certResolved.authorityKind, 'EXTERNALLY_ISSUED_VERIFIED')
        assert.match(certResolved.authorityLabel, /Externally/i)
        assert.ok(!JSON.stringify(certResolved).includes('aws-cert.pdf'))
      }

      // 14. Revoke explicitly
      await revokePublicVerificationService(principalA, certShare.id, { reason: 'Owner test revoke' })
      assert.equal((await resolvePublicVerificationByTokenService(certShare.publicToken)).state, 'REVOKED')

      // 15. Source record deletion returns NOT_FOUND
      await prisma.achievement.delete({
        where: { institutionId_id: { institutionId: stuA.institutionId, id: verifiedAch.id } },
      })
      createdAchIds.splice(createdAchIds.indexOf(verifiedAch.id), 1)
      const afterDel = await resolvePublicVerificationByTokenService(replacement.publicToken)
      assert.ok(afterDel.state === 'REVOKED' || afterDel.state === 'NOT_FOUND')
    } finally {
      await deleteTestPublicVerifications(adminUrl, stuA.institutionId, [...createdAchIds, ...createdCertIds])
      for (const id of createdAchIds) {
        await prisma.achievement.deleteMany({ where: { institutionId: stuA.institutionId, id } })
      }
      for (const id of createdCertIds) {
        await prisma.studentCertification.deleteMany({ where: { institutionId: stuA.institutionId, id } })
      }
      await prisma.$disconnect()
    }
  })

  it('blocks inactive user accounts from creating public verification links', async () => {
    const runtimeUrl = process.env.ATTAINLY_PG17_TEST_URL ?? process.env.DATABASE_URL ?? ''
    const adminUrl = process.env.ATTAINLY_PG17_ADMIN_URL ?? process.env.DIRECT_URL ?? ''
    await assertSafeDisposablePgTargets(runtimeUrl, adminUrl)

    const inactiveStu = await prisma.studentProfile.findFirst({
      where: { user: { isActive: false } },
      select: { id: true, userId: true, institutionId: true },
    })
    if (!inactiveStu) return

    const ach = await prisma.achievement.create({
      data: {
        institutionId: inactiveStu.institutionId,
        studentProfileId: inactiveStu.id,
        title: 'Sprint 8.7.3 Inactive Owner Regression',
        category: 'TECHNICAL',
        status: 'WINNER',
        verificationStatus: 'VERIFIED',
        verifiedAt: new Date(),
      },
      select: { id: true },
    })
    const principal: AuthenticatedPrincipal = {
      userId: inactiveStu.userId,
      institutionId: inactiveStu.institutionId,
      roleId: 'role_student',
      permissions: ['achievement:read_own', 'achievement:create_own'],
    }
    try {
      const preview = await previewPublicVerificationService(principal, {
        recordType: 'STUDENT_ACHIEVEMENT',
        recordId: ach.id,
      })
      assert.equal(preview.eligible, false)
      assert.match(preview.ineligibilityReason ?? '', /inactive/i)
      await assert.rejects(
        () =>
          enablePublicVerificationService(principal, {
            recordType: 'STUDENT_ACHIEVEMENT',
            recordId: ach.id,
            consentAccepted: true,
          }),
        /inactive/i,
      )
    } finally {
      await deleteTestPublicVerifications(adminUrl, inactiveStu.institutionId, [ach.id])
      await prisma.achievement.deleteMany({ where: { institutionId: inactiveStu.institutionId, id: ach.id } })
      await prisma.$disconnect()
    }
  })
})
