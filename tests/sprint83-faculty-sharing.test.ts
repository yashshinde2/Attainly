import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { prisma } from '../lib/server/db'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'
import { cleanCaptionText, generateShareCaption } from '../lib/public-verification/captions'
import { isSupportedRecordType } from '../lib/public-verification/contracts'
import {
  enablePublicVerificationService,
  previewPublicVerificationService,
  resolvePublicVerificationByTokenService,
  revokePublicVerificationService,
} from '../lib/server/public-verification/service'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'
import {
  deleteTestPublicVerifications,
  withMaintenanceCleanup,
} from './helpers/maintenance-cleanup'

describe('Sprint 8.3 — Faculty Professional Sharing & Multi-Author Verification', () => {
  it('cleans punctuation spacing in captions and supports faculty templates', () => {
    assert.equal(cleanCaptionText('D. Y. Patil School , Kolhapur'), 'D. Y. Patil School, Kolhapur')
    const cap = generateShareCaption({
      recordType: 'FACULTY_RESEARCH_PAPER',
      title: 'Distributed Verification Systems',
      issuingOrganization: 'IEEE Access',
      institutionName: 'Demo College , Pune',
      publicUrl: 'https://attainly.test/verify/tok',
      style: 'professional',
    })
    assert.ok(!cap.includes(' ,'))
    assert.ok(cap.includes('Demo College, Pune'))
    assert.match(cap, /#Research/)

    const patCap = generateShareCaption({
      recordType: 'FACULTY_PATENT',
      title: 'Adaptive Energy Router',
      statusBadge: 'Published',
      publicUrl: 'https://attainly.test/verify/pat',
      style: 'professional',
    })
    assert.match(patCap, /published/i)
    assert.ok(!/granted/i.test(patCap))

    // Consultancy must remain unsupported
    assert.equal(isSupportedRecordType('FACULTY_CONSULTANCY'), false)
  })

  it('verifies multi-author independence, patent status gates, FDP/cert/contribution verbs, and cross-faculty isolation on PG17', async () => {
    const runtimeUrl = process.env.ATTAINLY_PG17_TEST_URL ?? process.env.DATABASE_URL ?? ''
    const adminUrl = process.env.ATTAINLY_PG17_ADMIN_URL ?? process.env.DIRECT_URL ?? ''
    await assertSafeDisposablePgTargets(runtimeUrl, adminUrl)

    const facA = await prisma.facultyProfile.findFirst({
      where: { user: { isActive: true } },
      orderBy: [{ institutionId: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        userId: true,
        institutionId: true,
        departmentId: true,
        user: { select: { roleId: true } },
      },
    })
    assert.ok(facA, 'Need at least 1 active faculty profile')

    let facB = await prisma.facultyProfile.findFirst({
      where: {
        institutionId: facA.institutionId,
        id: { not: facA.id },
        user: { isActive: true },
      },
      orderBy: { id: 'asc' },
      select: { id: true, userId: true, institutionId: true },
    })

    let tempFacB: { userId: string; facultyProfileId: string } | null = null
    if (!facB) {
      const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
      const userId = `u_s83_facb_${suffix}`
      const facultyProfileId = `fp_s83_facb_${suffix}`
      const email = `s83.facb.${suffix}@test.local`
      const employeeId = `S83-FACB-${suffix}`

      await withMaintenanceCleanup(adminUrl, async (client) => {
        await client.query(
          `INSERT INTO "User" (id, institution_id, "roleId", email, "firstName", "lastName", "isActive", "mustChangePassword", "passwordHash", "updatedAt")
           VALUES ($1, $2, $3, $4, 'Sprint83', 'CoAuthor', true, false, '$2b$10$d/Wr/CMdX5JzLvmqhYaaFe0CbayzmZ1Aq91OoSagwpwRsoOzJKIc6', NOW())`,
          [userId, facA.institutionId, facA.user.roleId, email],
        )
        await client.query(
          `INSERT INTO "FacultyProfile" (id, institution_id, "userId", "employeeId", "departmentId", "updatedAt")
           VALUES ($1, $2, $3, $4, $5, NOW())`,
          [facultyProfileId, facA.institutionId, userId, employeeId, facA.departmentId],
        )
      })
      tempFacB = { userId, facultyProfileId }
      facB = { id: facultyProfileId, userId, institutionId: facA.institutionId }
    }

    const pA: AuthenticatedPrincipal = {
      userId: facA.userId,
      institutionId: facA.institutionId,
      roleId: 'role_faculty',
      permissions: ['faculty_profile:read_own', 'faculty_research:read_own', 'faculty_fdp:read_own'],
    }
    const pB: AuthenticatedPrincipal = {
      userId: facB.userId,
      institutionId: facB.institutionId,
      roleId: 'role_faculty',
      permissions: ['faculty_profile:read_own', 'faculty_research:read_own', 'faculty_fdp:read_own'],
    }

    const paperIds: string[] = []
    const patentIds: string[] = []
    const fdpIds: string[] = []
    const certIds: string[] = []
    const contribIds: string[] = []

    try {
      // Two contributor rows for the same publication DOI
      const paperA = await prisma.facultyResearchPaper.create({
        data: {
          institutionId: facA.institutionId,
          facultyProfileId: facA.id,
          title: 'Sprint 8.3 Multi-Author Paper',
          publication: 'IEEE Transactions',
          doi: '10.1109/TEST.2026.001',
          fileUrl: 'private/manuscript-a.pdf',
          publishedAt: new Date('2026-09-01'),
          verificationStatus: 'VERIFIED',
          verifiedAt: new Date(),
        },
      })
      const paperB = await prisma.facultyResearchPaper.create({
        data: {
          institutionId: facB.institutionId,
          facultyProfileId: facB.id,
          title: 'Sprint 8.3 Multi-Author Paper',
          publication: 'IEEE Transactions',
          doi: '10.1109/TEST.2026.001',
          fileUrl: 'private/manuscript-b.pdf',
          publishedAt: new Date('2026-09-01'),
          verificationStatus: 'VERIFIED',
          verifiedAt: new Date(),
        },
      })
      paperIds.push(paperA.id, paperB.id)

      // Both co-authors share independently
      const shareA = await enablePublicVerificationService(pA, {
        recordType: 'FACULTY_RESEARCH_PAPER',
        recordId: paperA.id,
        consentAccepted: true,
      })
      const shareB = await enablePublicVerificationService(pB, {
        recordType: 'FACULTY_RESEARCH_PAPER',
        recordId: paperB.id,
        consentAccepted: true,
      })
      assert.notEqual(shareA.publicToken, shareB.publicToken)

      // Cross-faculty access denied
      await assert.rejects(() =>
        previewPublicVerificationService(pB, {
          recordType: 'FACULTY_RESEARCH_PAPER',
          recordId: paperA.id,
        }),
      )

      // Resolve check: normalized DOI, Authored by, zero private manuscript paths
      const resA = await resolvePublicVerificationByTokenService(shareA.publicToken)
      assert.equal(resA.state, 'VALID')
      if (resA.state === 'VALID') {
        assert.equal(resA.recipientVerb, 'Authored by')
        assert.equal(resA.externalUrl, 'https://doi.org/10.1109/TEST.2026.001')
        assert.ok(!JSON.stringify(resA).includes('manuscript-a.pdf'))
      }

      // Independent revocation: revoking A does NOT affect B
      await revokePublicVerificationService(pA, shareA.id, { reason: 'Author A revoke' })
      assert.equal((await resolvePublicVerificationByTokenService(shareA.publicToken)).state, 'REVOKED')
      assert.equal((await resolvePublicVerificationByTokenService(shareB.publicToken)).state, 'VALID')

      // Patent status gates: FILED blocked, PUBLISHED allowed, GRANTED allowed
      const patFiled = await prisma.facultyPatent.create({
        data: {
          institutionId: facA.institutionId,
          facultyProfileId: facA.id,
          title: 'Unpublished Filed Patent',
          status: 'FILED',
          verificationStatus: 'VERIFIED',
          verifiedAt: new Date(),
        },
      })
      const patGranted = await prisma.facultyPatent.create({
        data: {
          institutionId: facA.institutionId,
          facultyProfileId: facA.id,
          title: 'Granted Smart Grid Patent',
          patentNumber: 'IN-2026-00991',
          status: 'GRANTED',
          filedAt: new Date('2026-01-15'),
          verificationStatus: 'VERIFIED',
          verifiedAt: new Date(),
        },
      })
      patentIds.push(patFiled.id, patGranted.id)

      await assert.rejects(() =>
        enablePublicVerificationService(pA, {
          recordType: 'FACULTY_PATENT',
          recordId: patFiled.id,
          consentAccepted: true,
        }),
      )

      const patShare = await enablePublicVerificationService(pA, {
        recordType: 'FACULTY_PATENT',
        recordId: patGranted.id,
        consentAccepted: true,
      })
      const patRes = await resolvePublicVerificationByTokenService(patShare.publicToken)
      assert.equal(patRes.state, 'VALID')
      if (patRes.state === 'VALID') {
        assert.equal(patRes.recipientVerb, 'Invented by')
        assert.equal(patRes.referenceNumber, 'IN-2026-00991')
        assert.match(patRes.authorityLabel, /Granted/i)
      }

      // FDP, Certification, Contribution
      const fdp = await prisma.facultyDevelopmentProgram.create({
        data: {
          institutionId: facA.institutionId,
          facultyProfileId: facA.id,
          programType: 'FDP',
          title: 'AI Pedagogy FDP',
          organizer: 'AICTE',
          mode: 'ONLINE',
          durationDays: 5,
          startDate: new Date('2026-05-01'),
          endDate: new Date('2026-05-05'),
          verificationStatus: 'VERIFIED',
          verifiedAt: new Date(),
        },
      })
      fdpIds.push(fdp.id)
      const fdpShare = await enablePublicVerificationService(pA, {
        recordType: 'FACULTY_FDP',
        recordId: fdp.id,
        consentAccepted: true,
      })
      const fdpRes = await resolvePublicVerificationByTokenService(fdpShare.publicToken)
      assert.equal(fdpRes.state, 'VALID')
      if (fdpRes.state === 'VALID') assert.equal(fdpRes.recipientVerb, 'Completed by')

      const cert = await prisma.facultyCertification.create({
        data: {
          institutionId: facA.institutionId,
          facultyProfileId: facA.id,
          name: 'Google Cloud Educator',
          issuer: 'Google',
          verificationStatus: 'VERIFIED',
          verifiedAt: new Date(),
        },
      })
      certIds.push(cert.id)
      const certShare = await enablePublicVerificationService(pA, {
        recordType: 'FACULTY_CERTIFICATION',
        recordId: cert.id,
        consentAccepted: true,
      })
      assert.equal((await resolvePublicVerificationByTokenService(certShare.publicToken)).state, 'VALID')

      const contrib = await prisma.facultyContribution.create({
        data: {
          institutionId: facA.institutionId,
          facultyProfileId: facA.id,
          contributionType: 'COMMITTEE',
          title: 'Board of Studies Member',
          organizationOrBody: 'University',
          role: 'Member',
          verificationStatus: 'VERIFIED',
          verifiedAt: new Date(),
        },
      })
      contribIds.push(contrib.id)
      const contribShare = await enablePublicVerificationService(pA, {
        recordType: 'FACULTY_CONTRIBUTION',
        recordId: contrib.id,
        consentAccepted: true,
      })
      const contribRes = await resolvePublicVerificationByTokenService(contribShare.publicToken)
      assert.equal(contribRes.state, 'VALID')
      if (contribRes.state === 'VALID') assert.equal(contribRes.recipientVerb, 'Contributed by')
    } finally {
      await deleteTestPublicVerifications(adminUrl, facA.institutionId, [
        ...paperIds,
        ...patentIds,
        ...fdpIds,
        ...certIds,
        ...contribIds,
      ])
      for (const id of paperIds) await prisma.facultyResearchPaper.deleteMany({ where: { institutionId: facA.institutionId, id } })
      for (const id of patentIds) await prisma.facultyPatent.deleteMany({ where: { institutionId: facA.institutionId, id } })
      for (const id of fdpIds) await prisma.facultyDevelopmentProgram.deleteMany({ where: { institutionId: facA.institutionId, id } })
      for (const id of certIds) await prisma.facultyCertification.deleteMany({ where: { institutionId: facA.institutionId, id } })
      for (const id of contribIds) await prisma.facultyContribution.deleteMany({ where: { institutionId: facA.institutionId, id } })
      if (tempFacB) {
        const { userId, facultyProfileId } = tempFacB
        await withMaintenanceCleanup(adminUrl, async (client) => {
          await client.query(
            'DELETE FROM "FacultyProfile" WHERE institution_id = $1 AND id = $2',
            [facA.institutionId, facultyProfileId],
          )
          await client.query(
            'DELETE FROM "User" WHERE institution_id = $1 AND id = $2',
            [facA.institutionId, userId],
          )
        })
      }
      await prisma.$disconnect()
    }
  })
})
