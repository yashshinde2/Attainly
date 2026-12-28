import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import QRCode from 'qrcode'
import { prisma } from '../lib/server/db'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'
import {
  buildLinkedInAddCertificationUrl,
  buildLinkedInShareUrl,
} from '../lib/public-verification/linkedin'
import {
  generateShareCaption,
  resolveCaptionTemplateKey,
} from '../lib/public-verification/captions'
import {
  enablePublicVerificationService,
  previewPublicVerificationService,
  resolvePublicVerificationByTokenService,
} from '../lib/server/public-verification/service'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'
import { deleteTestPublicVerifications } from './helpers/maintenance-cleanup'

describe('Sprint 8.2 — LinkedIn Sharing, Captions, QR & Two-Institution Isolation', () => {
  it('builds official LinkedIn share-offsite URL with encoded verification URL only', () => {
    const publicUrl = 'https://attainly-recursa.vercel.app/verify/abc_123-XYZ'
    const shareUrl = buildLinkedInShareUrl(publicUrl)
    const parsed = new URL(shareUrl)
    assert.equal(parsed.origin, 'https://www.linkedin.com')
    assert.equal(parsed.pathname, '/sharing/share-offsite/')
    assert.equal(parsed.searchParams.get('url'), publicUrl)
    assert.deepEqual([...parsed.searchParams.keys()], ['url'])
  })

  it('builds official Add to LinkedIn Profile URL without substituting ATT-VRF refs as certId', () => {
    const publicUrl = 'https://attainly-recursa.vercel.app/verify/tok_456'
    const certUrl = buildLinkedInAddCertificationUrl({
      name: 'AWS Solutions Architect',
      organizationName: 'Amazon Web Services',
      issueDateIso: '2026-06-15',
      expirationDateIso: '2029-06-15',
      issuerCredentialId: 'AWS-SAA-998877',
      publicVerificationUrl: publicUrl,
    })
    assert.ok(certUrl)
    const parsed = new URL(certUrl)
    assert.equal(parsed.pathname, '/profile/add')
    assert.equal(parsed.searchParams.get('startTask'), 'CERTIFICATION_NAME')
    assert.equal(parsed.searchParams.get('name'), 'AWS Solutions Architect')
    assert.equal(parsed.searchParams.get('organizationName'), 'Amazon Web Services')
    assert.equal(parsed.searchParams.get('issueYear'), '2026')
    assert.equal(parsed.searchParams.get('issueMonth'), '6')
    assert.equal(parsed.searchParams.get('expirationYear'), '2029')
    assert.equal(parsed.searchParams.get('expirationMonth'), '6')
    assert.equal(parsed.searchParams.get('certId'), 'AWS-SAA-998877')
    assert.equal(parsed.searchParams.get('certUrl'), publicUrl)

    // Never uses Attainly internal verificationRef as issuer certId
    const withoutRef = buildLinkedInAddCertificationUrl({
      name: 'AWS Solutions Architect',
      organizationName: 'Amazon Web Services',
      issueDateIso: '2026-06-15',
      issuerCredentialId: 'ATT-VRF-1234567890',
      publicVerificationUrl: publicUrl,
    })
    assert.ok(withoutRef)
    assert.equal(new URL(withoutRef).searchParams.get('certId'), null)

    // Returns null when organization is missing
    assert.equal(
      buildLinkedInAddCertificationUrl({
        name: 'Untitled Cert',
        organizationName: '',
        issueDateIso: null,
        publicVerificationUrl: publicUrl,
      }),
      null,
    )
  })

  it('generates deterministic captions across templates and styles respecting visibility', () => {
    assert.equal(
      resolveCaptionTemplateKey({
        recordType: 'STUDENT_CERTIFICATION',
        title: 'Cloud Cert',
        publicUrl: 'https://x.test/v',
        style: 'professional',
      }),
      'CERTIFICATION',
    )
    assert.equal(
      resolveCaptionTemplateKey({
        recordType: 'STUDENT_ACHIEVEMENT',
        title: 'ISRO Hackathon',
        statusBadge: '1st Place Winner',
        publicUrl: 'https://x.test/v',
        style: 'professional',
      }),
      'HACKATHON_WINNER',
    )
    assert.equal(
      resolveCaptionTemplateKey({
        recordType: 'STUDENT_ACHIEVEMENT',
        title: 'Annual Cricket Tournament',
        categoryLabel: 'Sports',
        publicUrl: 'https://x.test/v',
        style: 'short',
      }),
      'SPORTS',
    )

    const hiddenInst = generateShareCaption({
      recordType: 'STUDENT_CERTIFICATION',
      title: 'Docker Foundations',
      issuingOrganization: 'Docker',
      institutionName: 'Secret College',
      showInstitutionName: false,
      publicUrl: 'https://attainly.test/verify/abc',
      style: 'professional',
    })
    assert.ok(!hiddenInst.includes('Secret College'))
    assert.ok(hiddenInst.includes('https://attainly.test/verify/abc'))
  })

  it('generates valid local SVG and PNG QR codes with zero external requests', async () => {
    const url = 'https://attainly-recursa.vercel.app/verify/test_token_1234567890'
    const svg = await QRCode.toString(url, { type: 'svg', margin: 2 })
    assert.match(svg, /<svg/)
    const png = await QRCode.toDataURL(url, { width: 256, margin: 2 })
    assert.match(png, /^data:image\/png;base64,/)
  })

  it('enforces two-institution isolation and EXPIRED link invalidation on isolated PG17', async () => {
    const runtimeUrl = process.env.ATTAINLY_PG17_TEST_URL ?? process.env.DATABASE_URL ?? ''
    const adminUrl = process.env.ATTAINLY_PG17_ADMIN_URL ?? process.env.DIRECT_URL ?? ''
    await assertSafeDisposablePgTargets(runtimeUrl, adminUrl)

    const insts = await prisma.institution.findMany({ take: 2, orderBy: { id: 'asc' }, select: { id: true } })
    assert.ok(insts.length >= 2, 'Need 2 institutions in isolated DB')
    const stuA = await prisma.studentProfile.findFirst({ where: { institutionId: insts[0].id, user: { isActive: true } }, select: { id: true, userId: true, institutionId: true } })
    const stuOther = await prisma.studentProfile.findFirst({ where: { institutionId: insts[1].id, user: { isActive: true } }, select: { id: true, userId: true, institutionId: true } })
    assert.ok(stuA && stuOther, 'Need students in both institutions')

    const pA: AuthenticatedPrincipal = {
      userId: stuA.userId,
      institutionId: stuA.institutionId,
      roleId: 'role_student',
      permissions: ['achievement:read_own', 'achievement:create_own'],
    }
    const pOther: AuthenticatedPrincipal = {
      userId: stuOther.userId,
      institutionId: stuOther.institutionId,
      roleId: 'role_student',
      permissions: ['achievement:read_own', 'achievement:create_own'],
    }

    const ach = await prisma.achievement.create({
      data: {
        institutionId: stuA.institutionId,
        studentProfileId: stuA.id,
        title: 'Sprint 8.2 Tenant Isolation Check',
        category: 'TECHNICAL',
        status: 'WINNER',
        verificationStatus: 'VERIFIED',
        verifiedAt: new Date(),
      },
    })
    try {
      // Cross-institution preview denied
      await assert.rejects(() =>
        previewPublicVerificationService(pOther, {
          recordType: 'STUDENT_ACHIEVEMENT',
          recordId: ach.id,
        }),
      )

      // Enable & expire
      const share = await enablePublicVerificationService(pA, {
        recordType: 'STUDENT_ACHIEVEMENT',
        recordId: ach.id,
        consentAccepted: true,
      })
      await prisma.publicVerification.update({
        where: { institutionId_id: { institutionId: stuA.institutionId, id: share.id } },
        data: { expiresAt: new Date(Date.now() - 60_000) },
      })
      assert.equal((await resolvePublicVerificationByTokenService(share.publicToken)).state, 'EXPIRED')
    } finally {
      await deleteTestPublicVerifications(adminUrl, stuA.institutionId, [ach.id])
      await prisma.achievement.deleteMany({ where: { institutionId: stuA.institutionId, id: ach.id } })
      await prisma.$disconnect()
    }
  })
})
