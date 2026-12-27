import { describe, it, before } from 'node:test'
import assert from 'node:assert/strict'
import { Client } from 'pg'
import { prisma } from '../lib/server/db'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'
import { inferAchievementGroup } from '../lib/classifications/catalog'
import { buildAchievementCategoryWhere } from '../lib/classification'
import { normalizeAchievementCategorySelection } from '../lib/server/services/classifications'
import {
  saveAchievementDraftService,
  submitAchievementDraftService,
} from '../lib/server/achievement-evidence/service'
import { setVerificationStatus } from '../lib/server/services/verification'

const RUNTIME_URL =
  process.env.DATABASE_URL ??
  'postgresql://attainly_runtime:attainly_runtime_pw@127.0.0.1:55435/attainly_13d'
const ADMIN_URL =
  process.env.DIRECT_URL ??
  process.env.ATTAINLY_PG17_ADMIN_URL ??
  'postgresql://postgres:postgres@127.0.0.1:55435/attainly_13d'

describe('Sprint 7.2.6 — Classification Grouping, ISRO Hackathon Reproduction & Draft Recovery', () => {
  before(async () => {
    await assertSafeDisposablePgTargets(RUNTIME_URL, ADMIN_URL)
  })

  it('fixes substring grouping bugs: NON_TECHNICAL != TECHNICAL, STARTUP != CULTURAL', () => {
    assert.equal(inferAchievementGroup('NON_TECHNICAL', 'Non Technical Activities').code, 'OTHER')
    assert.equal(inferAchievementGroup('STARTUP', 'Startup Pitch').code, 'ENTREPRENEURSHIP')
    assert.equal(inferAchievementGroup('ENTREPRENEURSHIP', 'Entrepreneurship').code, 'ENTREPRENEURSHIP')
    assert.equal(inferAchievementGroup('HACKATHON', 'Hackathons').code, 'TECHNICAL_INNOVATION')
    assert.equal(inferAchievementGroup('TECHNICAL', 'Technical Events').code, 'TECHNICAL_INNOVATION')
    assert.equal(inferAchievementGroup('SPORTS', 'Sports').code, 'SPORTS_ATHLETICS')
    assert.equal(inferAchievementGroup('CULTURAL', 'Cultural Activities').code, 'CULTURAL_CREATIVE')
    assert.equal(inferAchievementGroup('ACADEMIC', 'Academics').code, 'ACADEMIC_EXCELLENCE')
    assert.equal(inferAchievementGroup('SOCIAL_SERVICE', 'Social Service').code, 'SOCIAL_COMMUNITY')
    assert.equal(inferAchievementGroup('LEADERSHIP', 'Leadership').code, 'LEADERSHIP')
    assert.equal(inferAchievementGroup('PROFESSIONAL', 'Professional Activities').code, 'PROFESSIONAL_DEV')
  })

  it('normalizes ISRO Hackathon failing pairs, rejects Sports + Hackathon, and passes EVERY configured parent-child pair', async () => {
    const instId = 'demo_inst_dypsem_kolhapur'

    // Exact failing combination 1: TECHNICAL + Hackathons -> HACKATHON + null
    const r1 = await normalizeAchievementCategorySelection(instId, 'TECHNICAL', 'Hackathons')
    assert.equal(r1.valid, true)
    assert.equal(r1.categoryCode, 'HACKATHON')
    assert.equal(r1.subcategory, null)

    // Exact failing combination 2: HACKATHON + Hackathon -> HACKATHON + null
    const r2 = await normalizeAchievementCategorySelection(instId, 'HACKATHON', '  Hackathon  ')
    assert.equal(r2.valid, true)
    assert.equal(r2.categoryCode, 'HACKATHON')
    assert.equal(r2.subcategory, null)

    // Valid specific subtype under HACKATHON
    const r3 = await normalizeAchievementCategorySelection(instId, 'HACKATHON', 'smart india hackathon')
    assert.equal(r3.valid, true)
    assert.equal(r3.categoryCode, 'HACKATHON')
    assert.equal(r3.subcategory, 'Smart India Hackathon')

    // Invalid cross-domain combination: SPORTS + Hackathon -> REJECTED!
    const r4 = await normalizeAchievementCategorySelection(instId, 'SPORTS', 'Hackathon')
    assert.equal(r4.valid, false)
    assert.match(r4.reason ?? '', /Sports/i)

    // Invalid cross-domain combination: CULTURAL + Robotics -> REJECTED!
    const r5 = await normalizeAchievementCategorySelection(instId, 'CULTURAL', 'Robotics')
    assert.equal(r5.valid, false)

    // Enumerate EVERY active configured parent-child pair in the institution
    const allConfigs = await prisma.achievementCategoryConfig.findMany({
      where: { institutionId: instId, isActive: true },
      select: { code: true, name: true, subcategories: true },
    })
    assert.ok(allConfigs.length > 0)
    let pairCount = 0
    for (const cfg of allConfigs) {
      const noSub = await normalizeAchievementCategorySelection(instId, cfg.code, null)
      assert.equal(noSub.valid, true, `${cfg.code} with null sub must be valid`)
      for (const sub of cfg.subcategories) {
        const pair = await normalizeAchievementCategorySelection(instId, cfg.code, sub)
        assert.equal(pair.valid, true, `${cfg.code} + ${sub} must be valid`)
        assert.equal(pair.categoryCode, cfg.code)
        assert.equal(pair.subcategory, sub.trim())
        pairCount++
      }
    }
    assert.ok(pairCount >= 20, `Expected >=20 configured parent-child pairs, tested ${pairCount}`)
  })

  it('recovers previously saved ISRO Hackathon drafts (both failing combos) with cert + 2 photos intact, approves, and checks report filters', async () => {
    const stu = await prisma.studentProfile.findFirstOrThrow({
      where: { institutionId: 'demo_inst_dypsem_kolhapur' },
      select: { id: true, userId: true, institutionId: true },
    })
    const adminUser = await prisma.user.findFirstOrThrow({
      where: { institutionId: stu.institutionId, role: { name: { contains: 'Admin', mode: 'insensitive' } } },
      select: { id: true, institutionId: true, roleId: true },
    })
    const stuP: AuthenticatedPrincipal = {
      userId: stu.userId,
      institutionId: stu.institutionId,
      roleId: 'role_student',
      permissions: ['achievement:read_own', 'achievement:create_own', 'achievement:edit_own', 'document:read_own'],
    }
    const adminP: AuthenticatedPrincipal = {
      userId: adminUser.id,
      institutionId: adminUser.institutionId,
      roleId: adminUser.roleId,
      permissions: ['record:verify', 'user:manage'],
    }

    const stamp = Date.now()
    const createdDocs: string[] = []
    const createdDrafts: string[] = []
    const createdAchs: string[] = []

    const mkDoc = async (name: string, mime: string) => {
      const d = await prisma.document.create({
        data: {
          institutionId: stu.institutionId,
          ownerUserId: stu.userId,
          pathname: `institutions/${stu.institutionId}/users/${stu.userId}/isro-${stamp}-${name}`,
          originalFilename: name,
          mimeType: mime,
          sizeBytes: 2048,
          sha256: `sha_isro_${stamp}_${name}`,
          scanStatus: 'CLEAN',
        },
        select: { id: true },
      })
      createdDocs.push(d.id)
      return d
    }

    try {
      const cert = await mkDoc('isro-cert.pdf', 'application/pdf')
      const p1 = await mkDoc('isro-p1.jpg', 'image/jpeg')
      const p2 = await mkDoc('isro-p2.jpg', 'image/jpeg')

      // Combo 1: TECHNICAL + Hackathons saved in draft -> submit recovers cleanly!
      const d1 = await saveAchievementDraftService(stuP, {
        title: `ISRO Hackathon ${stamp} A`,
        category: 'TECHNICAL',
        categoryCode: 'TECHNICAL',
        subcategory: 'Hackathons',
        organizer: 'ISRO',
        awardedAt: new Date('2026-12-01'),
        status: 'PARTICIPATION',
        participationLevel: 'NATIONAL',
        teamType: 'TEAM',
        teamName: 'Infinite Loop',
        primaryCertificateDocumentId: cert.id,
        eventPhotos: [
          { documentId: p1.id, displayOrder: 0, isCover: true, caption: 'Team photo' },
          { documentId: p2.id, displayOrder: 1, isCover: false, caption: 'Demo booth' },
        ],
      })
      createdDrafts.push(d1.id)
      const sub1 = await submitAchievementDraftService(stuP, d1.id, d1.version)
      createdAchs.push(sub1.achievementId)

      const a1 = await prisma.achievement.findUniqueOrThrow({
        where: { institutionId_id: { institutionId: stu.institutionId, id: sub1.achievementId } },
        select: { category: true, categoryCode: true, subcategory: true, version: true, verificationStatus: true },
      })
      assert.equal(a1.category, 'TECHNICAL')
      assert.equal(a1.categoryCode, 'HACKATHON')
      assert.equal(a1.subcategory, null)

      const ev1 = await prisma.achievementEvidence.findMany({
        where: { institutionId: stu.institutionId, achievementId: sub1.achievementId, archivedAt: null },
        select: { evidenceType: true },
      })
      assert.equal(ev1.filter((e) => e.evidenceType === 'CERTIFICATE').length, 1)
      assert.equal(ev1.filter((e) => e.evidenceType === 'EVENT_PHOTO').length, 2)

      // Combo 2: HACKATHON + Hackathon saved in draft -> submit recovers cleanly!
      const d2 = await saveAchievementDraftService(stuP, {
        title: `ISRO Hackathon ${stamp} B`,
        category: 'TECHNICAL',
        categoryCode: 'HACKATHON',
        subcategory: 'Hackathon',
        organizer: 'ISRO',
        awardedAt: new Date('2026-12-01'),
        status: 'PARTICIPATION',
        participationLevel: 'NATIONAL',
        teamType: 'TEAM',
        teamName: 'Infinite Loop',
        primaryCertificateDocumentId: cert.id,
      })
      createdDrafts.push(d2.id)
      const sub2 = await submitAchievementDraftService(stuP, d2.id, d2.version)
      createdAchs.push(sub2.achievementId)
      const a2 = await prisma.achievement.findUniqueOrThrow({
        where: { institutionId_id: { institutionId: stu.institutionId, id: sub2.achievementId } },
        select: { category: true, categoryCode: true, subcategory: true },
      })
      assert.equal(a2.categoryCode, 'HACKATHON')
      assert.equal(a2.subcategory, null)

      // Approve a1
      await setVerificationStatus({
        principal: adminP,
        data: { itemType: 'ACHIEVEMENT', itemId: sub1.achievementId, status: 'VERIFIED', expectedVersion: a1.version },
      })

      // Report filtering: HACKATHON filter includes a1; SPORTS filter excludes a1!
      const hackHits = await prisma.achievement.findMany({
        where: {
          institutionId: stu.institutionId,
          id: sub1.achievementId,
          ...(buildAchievementCategoryWhere('HACKATHON') as object),
        },
        select: { id: true },
      })
      assert.equal(hackHits.length, 1)

      const sportHits = await prisma.achievement.findMany({
        where: {
          institutionId: stu.institutionId,
          id: sub1.achievementId,
          ...(buildAchievementCategoryWhere('SPORTS') as object),
        },
        select: { id: true },
      })
      assert.equal(sportHits.length, 0)
    } finally {
      const admin = new Client({ connectionString: ADMIN_URL })
      await admin.connect()
      try {
        if (createdAchs.length > 0) {
          await admin.query('DELETE FROM "AchievementEvidenceAuditLog" WHERE "institution_id" = $1 AND "achievementId" = ANY($2::text[])', [stu.institutionId, createdAchs])
          await admin.query('DELETE FROM "AchievementEvidence" WHERE "institution_id" = $1 AND "achievementId" = ANY($2::text[])', [stu.institutionId, createdAchs])
          await admin.query('DELETE FROM "VerificationAuditLog" WHERE "institution_id" = $1 AND "itemId" = ANY($2::text[])', [stu.institutionId, createdAchs])
          await admin.query('DELETE FROM "Achievement" WHERE "institution_id" = $1 AND id = ANY($2::text[])', [stu.institutionId, createdAchs])
        }
        if (createdDrafts.length > 0) {
          await admin.query('DELETE FROM "AchievementDraft" WHERE "institution_id" = $1 AND id = ANY($2::text[])', [stu.institutionId, createdDrafts])
        }
        if (createdDocs.length > 0) {
          await admin.query('DELETE FROM "Document" WHERE "institution_id" = $1 AND id = ANY($2::text[])', [stu.institutionId, createdDocs])
        }
      } finally {
        await admin.end()
      }
    }
  })
})
