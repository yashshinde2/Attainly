import { describe, it, before, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { Client } from 'pg'
import { prisma } from '../lib/server/db'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'
import { isAchievementEvidenceEnabled } from '../lib/server/achievement-evidence/config'
import {
  hasAchievementEvidenceSchema,
  resetAchievementEvidenceSchemaCache,
} from '../lib/server/achievement-evidence/schema'
import {
  addAchievementEventPhoto,
  attachOrReplaceAchievementCertificate,
  classifyAchievementEvidenceState,
  detectDuplicateEvidenceWarnings,
  discardAchievementDraftService,
  listAchievementEvidenceForRecord,
  listOwnAchievementDraftsService,
  removeAchievementEventPhoto,
  saveAchievementDraftService,
  submitAchievementDraftService,
} from '../lib/server/achievement-evidence/service'
import {
  listPendingForInstitution,
  listVerificationCenterQueuePaged,
  setVerificationStatus,
} from '../lib/server/services/verification'

const RUNTIME_URL =
  process.env.DATABASE_URL ??
  'postgresql://attainly_runtime:attainly_runtime_pw@127.0.0.1:55435/attainly_13d'
const ADMIN_URL =
  process.env.DIRECT_URL ??
  process.env.ATTAINLY_PG17_ADMIN_URL ??
  'postgresql://postgres:postgres@127.0.0.1:55435/attainly_13d'

const savedFlag = process.env.ATTAINLY_ACHIEVEMENT_EVIDENCE_ENABLED

afterEach(() => {
  if (savedFlag === undefined) delete process.env.ATTAINLY_ACHIEVEMENT_EVIDENCE_ENABLED
  else process.env.ATTAINLY_ACHIEVEMENT_EVIDENCE_ENABLED = savedFlag
  resetAchievementEvidenceSchemaCache()
})

describe('Sprint 7.2 — Smart Achievement Evidence, Drafts & Verification Queue Fix', () => {
  before(async () => {
    await assertSafeDisposablePgTargets(RUNTIME_URL, ADMIN_URL)
  })

  it('defaults feature flag to false and verifies RLS + least-privilege grants on all 3 tables', async () => {
    delete process.env.ATTAINLY_ACHIEVEMENT_EVIDENCE_ENABLED
    assert.equal(isAchievementEvidenceEnabled(), false)

    assert.equal(await hasAchievementEvidenceSchema(), true)

    const admin = new Client({ connectionString: ADMIN_URL })
    await admin.connect()
    try {
      const rls = await admin.query(`
        SELECT tablename, rowsecurity
        FROM pg_tables
        WHERE schemaname = 'public'
          AND tablename IN ('AchievementEvidence', 'AchievementDraft', 'AchievementEvidenceAuditLog')
        ORDER BY tablename
      `)
      assert.equal(rls.rows.length, 3)
      for (const row of rls.rows) {
        assert.equal(row.rowsecurity, true, `${row.tablename} must have RLS enabled`)
      }

      const evPrivs = await admin.query(`
        SELECT privilege_type
        FROM information_schema.role_table_grants
        WHERE table_schema = 'public' AND table_name = 'AchievementEvidence' AND grantee = 'attainly_runtime'
        ORDER BY privilege_type
      `)
      assert.deepEqual(evPrivs.rows.map((r) => r.privilege_type), ['INSERT', 'SELECT', 'UPDATE'])

      const auditPrivs = await admin.query(`
        SELECT privilege_type
        FROM information_schema.role_table_grants
        WHERE table_schema = 'public' AND table_name = 'AchievementEvidenceAuditLog' AND grantee = 'attainly_runtime'
        ORDER BY privilege_type
      `)
      assert.deepEqual(auditPrivs.rows.map((r) => r.privilege_type), ['INSERT', 'SELECT'])

      const extPrivs = await admin.query(`
        SELECT count(*)::int AS cnt
        FROM information_schema.role_table_grants
        WHERE table_schema = 'public'
          AND table_name IN ('AchievementEvidence', 'AchievementDraft', 'AchievementEvidenceAuditLog')
          AND grantee IN ('PUBLIC', 'anon', 'authenticated')
      `)
      assert.equal(extPrivs.rows[0].cnt, 0)
    } finally {
      await admin.end()
    }
  })

  it('classifies all 6 achievement evidence states accurately', () => {
    assert.equal(
      classifyAchievementEvidenceState({
        sourceEventId: null,
        hasActiveCertificate: true,
        certificateScanStatus: 'CLEAN',
        legacyDocumentUrls: [],
      }),
      'VALID_CERTIFICATE',
    )
    assert.equal(
      classifyAchievementEvidenceState({
        sourceEventId: null,
        hasActiveCertificate: true,
        certificateScanStatus: 'QUARANTINED',
        legacyDocumentUrls: [],
      }),
      'QUARANTINED',
    )
    assert.equal(
      classifyAchievementEvidenceState({
        sourceEventId: null,
        hasActiveCertificate: true,
        certificateScanStatus: 'PENDING',
        legacyDocumentUrls: [],
      }),
      'PENDING_SCAN',
    )
    assert.equal(
      classifyAchievementEvidenceState({
        sourceEventId: 'evt_123',
        hasActiveCertificate: false,
        legacyDocumentUrls: [],
      }),
      'EVENT_GENERATED_EXEMPT',
    )
    assert.equal(
      classifyAchievementEvidenceState({
        sourceEventId: null,
        hasActiveCertificate: false,
        legacyDocumentUrls: ['institutions/alpha/legacy.pdf'],
      }),
      'LEGACY_UNCLASSIFIED',
    )
    assert.equal(
      classifyAchievementEvidenceState({
        sourceEventId: null,
        hasActiveCertificate: false,
        legacyDocumentUrls: [],
      }),
      'MISSING_CERTIFICATE',
    )
  })

  it('exercises full draft -> submit -> idempotency -> photo cap (5) -> cert replacement -> verification fileUrl fix -> audit history -> security denials', async () => {
    const stu = await prisma.studentProfile.findFirst({
      include: { user: { select: { id: true } } },
    })
    const adminProfile = await prisma.user.findFirst({
      where: {
        institutionId: stu!.institutionId,
        id: { not: stu!.userId },
        role: { name: { contains: 'Admin', mode: 'insensitive' } },
      },
      select: { id: true, institutionId: true, roleId: true },
    })
    assert.ok(adminProfile, 'Need an institution admin user')
    const otherStu = await prisma.studentProfile.findFirst({
      where: { institutionId: stu!.institutionId, userId: { not: stu!.userId } },
      select: { id: true, userId: true },
    })
    assert.ok(stu && adminProfile, 'Need student and admin reviewer')
    const secondStudentUserId = otherStu?.userId ?? adminProfile.id

    const studentPrincipal: AuthenticatedPrincipal = {
      userId: stu.userId,
      institutionId: stu.institutionId,
      roleId: 'role_student',
      permissions: ['achievement:read_own', 'achievement:create_own', 'achievement:edit_own', 'document:read_own'],
    }
    const adminPrincipal: AuthenticatedPrincipal = {
      userId: adminProfile.id,
      institutionId: adminProfile.institutionId,
      roleId: adminProfile.roleId,
      permissions: ['record:verify', 'user:manage'],
    }

    const stamp = Date.now()
    const createdDocIds: string[] = []
    const createdAchIds: string[] = []
    const createdDraftIds: string[] = []

    const makeDoc = async (ownerUserId: string, name: string, mimeType: string, sha256: string, scanStatus = 'CLEAN') => {
      const d = await prisma.document.create({
        data: {
          institutionId: stu.institutionId,
          ownerUserId,
          pathname: `institutions/${stu.institutionId}/users/${ownerUserId}/${stamp}-${name}`,
          originalFilename: name,
          mimeType,
          sizeBytes: 1024,
          sha256,
          scanStatus,
        },
        select: { id: true, pathname: true },
      })
      createdDocIds.push(d.id)
      return d
    }

    try {
      const cert1 = await makeDoc(stu.userId, 'cert1.pdf', 'application/pdf', `sha_cert1_${stamp}`)
      const cert2 = await makeDoc(stu.userId, 'cert2.pdf', 'application/pdf', `sha_cert2_${stamp}`)
      const quarantinedDoc = await makeDoc(stu.userId, 'bad.pdf', 'application/pdf', `sha_bad_${stamp}`, 'QUARANTINED')
      const otherStudentDoc = await makeDoc(secondStudentUserId, 'other.pdf', 'application/pdf', `sha_cert1_${stamp}`)
      const svgDoc = await makeDoc(stu.userId, 'xss.svg', 'image/svg+xml', `sha_svg_${stamp}`)
      const photos: Array<{ id: string; pathname: string }> = []
      for (let i = 1; i <= 6; i++) {
        photos.push(await makeDoc(stu.userId, `photo${i}.jpg`, 'image/jpeg', `sha_p${i}_${stamp}`))
      }

      // 1. Create incomplete draft (no certificate yet) -> allowed
      const draft1 = await saveAchievementDraftService(studentPrincipal, {
        title: `Sprint 7.2 Hackathon ${stamp}`,
        category: 'TECHNICAL',
        status: 'WINNER',
        organizer: 'National Tech Org',
        awardedAt: new Date('2026-12-01'),
      })
      createdDraftIds.push(draft1.id)
      assert.equal(draft1.workflowState, 'DRAFT')

      const ownDrafts = await listOwnAchievementDraftsService(studentPrincipal)
      assert.ok(ownDrafts.some((d) => d.id === draft1.id))

      // 2. Draft must NOT appear in verification queue
      const queueBefore = await listVerificationCenterQueuePaged({
        principal: adminPrincipal,
        status: 'PENDING',
        itemType: 'ACHIEVEMENT',
        offset: 0,
        limit: 50,
      })
      assert.ok(!queueBefore.items.some((i) => i.title === draft1.title))

      // 3. Submit without mandatory certificate -> denied (422)
      await assert.rejects(
        () => submitAchievementDraftService(studentPrincipal, draft1.id, draft1.version),
        /primary certificate is required/i,
      )

      // 4. Reject quarantined, SVG, and cross-student docs in draft
      await assert.rejects(
        () => saveAchievementDraftService(studentPrincipal, {
          draftId: draft1.id,
          expectedVersion: draft1.version,
          title: draft1.title,
          primaryCertificateDocumentId: quarantinedDoc.id,
        }),
        /quarantined/i,
      )
      await assert.rejects(
        () => saveAchievementDraftService(studentPrincipal, {
          draftId: draft1.id,
          expectedVersion: draft1.version,
          title: draft1.title,
          primaryCertificateDocumentId: svgDoc.id,
        }),
        /must be PDF, JPEG, PNG, or WebP/i,
      )
      await assert.rejects(
        () => saveAchievementDraftService(studentPrincipal, {
          draftId: draft1.id,
          expectedVersion: draft1.version,
          title: draft1.title,
          primaryCertificateDocumentId: otherStudentDoc.id,
        }),
        /does not belong to your account/i,
      )

      // 5. Attach valid cert + 2 event photos, save, and submit
      const draftUpdated = await saveAchievementDraftService(studentPrincipal, {
        draftId: draft1.id,
        expectedVersion: draft1.version,
        title: draft1.title,
        category: 'TECHNICAL',
        status: 'WINNER',
        organizer: 'National Tech Org',
        awardedAt: new Date('2026-12-01'),
        primaryCertificateDocumentId: cert1.id,
        eventPhotos: [
          { documentId: photos[0].id, displayOrder: 0, isCover: true, caption: 'Stage photo' },
          { documentId: photos[1].id, displayOrder: 1, isCover: false, caption: 'Team' },
        ],
      })

      const sub1 = await submitAchievementDraftService(studentPrincipal, draft1.id, draftUpdated.version)
      assert.equal(sub1.alreadySubmitted, false)
      createdAchIds.push(sub1.achievementId)

      // 6. Idempotent resubmission returns same achievementId (zero duplicates!)
      const sub2 = await submitAchievementDraftService(studentPrincipal, draft1.id, draftUpdated.version)
      assert.equal(sub2.alreadySubmitted, true)
      assert.equal(sub2.achievementId, sub1.achievementId)

      // 7. Verification queue returns ACTUAL certificate fileUrl (NOT null!) in BOTH ordinary & SQL paged queries
      const pendingList = await listPendingForInstitution({ principal: adminPrincipal })
      const pendingHit = pendingList.find((i) => i.itemType === 'ACHIEVEMENT' && i.id === sub1.achievementId)
      assert.ok(pendingHit, 'Submitted achievement must appear in pending list')
      assert.equal(pendingHit.fileUrl, cert1.pathname, 'listPendingForInstitution must return real certificate pathname')

      const firstPage = await listVerificationCenterQueuePaged({
        principal: adminPrincipal,
        status: 'PENDING',
        itemType: 'ACHIEVEMENT',
        offset: 0,
        limit: 50,
      })
      let pagedHit = firstPage.items.find((i) => i.id === sub1.achievementId)
      let pagedAllItems = [...firstPage.items]
      for (let off = 50; !pagedHit && off < firstPage.totalCount; off += 50) {
        const nextPage = await listVerificationCenterQueuePaged({
          principal: adminPrincipal,
          status: 'PENDING',
          itemType: 'ACHIEVEMENT',
          offset: off,
          limit: 50,
        })
        pagedAllItems.push(...nextPage.items)
        pagedHit = nextPage.items.find((i) => i.id === sub1.achievementId)
      }
      assert.ok(pagedHit, `Submitted achievement must appear in paginated SQL queue (total=${firstPage.totalCount}, scanned=${pagedAllItems.length})`)
      assert.equal(pagedHit.fileUrl, cert1.pathname, 'listVerificationCenterQueuePaged must return real certificate pathname')
      // Multiple photos must NOT duplicate the achievement row in the queue!
      assert.equal(pagedAllItems.filter((i) => i.id === sub1.achievementId).length, 1)

      // 8. Event photo cap: already have 2, add 3 more -> OK (5 total), 6th -> REJECTED!
      let curAch = await prisma.achievement.findUniqueOrThrow({
        where: { institutionId_id: { institutionId: stu.institutionId, id: sub1.achievementId } },
        select: { version: true },
      })
      await addAchievementEventPhoto({ principal: studentPrincipal, achievementId: sub1.achievementId, documentId: photos[2].id, expectedVersion: curAch.version })
      curAch = await prisma.achievement.findUniqueOrThrow({ where: { institutionId_id: { institutionId: stu.institutionId, id: sub1.achievementId } }, select: { version: true } })
      await addAchievementEventPhoto({ principal: studentPrincipal, achievementId: sub1.achievementId, documentId: photos[3].id, expectedVersion: curAch.version })
      curAch = await prisma.achievement.findUniqueOrThrow({ where: { institutionId_id: { institutionId: stu.institutionId, id: sub1.achievementId } }, select: { version: true } })
      const p5 = await addAchievementEventPhoto({ principal: studentPrincipal, achievementId: sub1.achievementId, documentId: photos[4].id, expectedVersion: curAch.version })
      curAch = await prisma.achievement.findUniqueOrThrow({ where: { institutionId_id: { institutionId: stu.institutionId, id: sub1.achievementId } }, select: { version: true } })
      await assert.rejects(
        () => addAchievementEventPhoto({ principal: studentPrincipal, achievementId: sub1.achievementId, documentId: photos[5].id, expectedVersion: curAch.version }),
        /Maximum of 5 event photographs/i,
      )
      // Duplicate photo assignment rejected
      await assert.rejects(
        () => addAchievementEventPhoto({ principal: studentPrincipal, achievementId: sub1.achievementId, documentId: photos[0].id, expectedVersion: curAch.version }),
        /already attached/i,
      )
      // Remove 5th photo -> archives cleanly
      await removeAchievementEventPhoto({ principal: studentPrincipal, achievementId: sub1.achievementId, evidenceId: p5.id, expectedVersion: curAch.version })

      // 9. Reviewer approves achievement
      const achBeforeApprove = await prisma.achievement.findUniqueOrThrow({
        where: { institutionId_id: { institutionId: stu.institutionId, id: sub1.achievementId } },
        select: { version: true },
      })
      await setVerificationStatus({
        principal: adminPrincipal,
        data: {
          itemType: 'ACHIEVEMENT',
          itemId: sub1.achievementId,
          status: 'VERIFIED',
          expectedVersion: achBeforeApprove.version,
        },
      })

      // 10. Stale expectedVersion on certificate replacement -> REJECTED (409)
      await assert.rejects(
        () => attachOrReplaceAchievementCertificate({
          principal: studentPrincipal,
          achievementId: sub1.achievementId,
          documentId: cert2.id,
          expectedVersion: achBeforeApprove.version, // stale!
        }),
        /modified in another session/i,
      )

      // 11. Valid certificate replacement on VERIFIED record -> resets to PENDING & archives old cert (history preserved!)
      const achVerified = await prisma.achievement.findUniqueOrThrow({
        where: { institutionId_id: { institutionId: stu.institutionId, id: sub1.achievementId } },
        select: { version: true, verificationStatus: true },
      })
      assert.equal(achVerified.verificationStatus, 'VERIFIED')

      const replaced = await attachOrReplaceAchievementCertificate({
        principal: studentPrincipal,
        achievementId: sub1.achievementId,
        documentId: cert2.id,
        expectedVersion: achVerified.version,
      })
      assert.equal(replaced.replaced, true)
      assert.equal(replaced.verificationStatus, 'PENDING', 'Replacing cert on VERIFIED achievement must trigger re-verification')

      const allEvidenceWithHistory = await listAchievementEvidenceForRecord({
        institutionId: stu.institutionId,
        achievementId: sub1.achievementId,
        includeArchived: true,
      })
      const archivedCert = allEvidenceWithHistory.find((e) => e.documentId === cert1.id)
      const activeCert = allEvidenceWithHistory.find((e) => e.documentId === cert2.id)
      assert.ok(archivedCert?.archivedAt, 'Old certificate must be archived, not deleted')
      assert.equal(activeCert?.archivedAt, null)

      // 12. Duplicate detection: student does NOT see cross-user matches
      const studentDups = await detectDuplicateEvidenceWarnings({
        principal: studentPrincipal,
        studentProfileId: stu.id,
        certificateSha256: `sha_cert1_${stamp}`,
        excludeAchievementId: sub1.achievementId,
        isReviewerContext: false,
      })
      assert.ok(!studentDups.some((w) => w.kind === 'CROSS_USER_HASH_MATCH'))

      // 13. Discard draft workflow
      const draft2 = await saveAchievementDraftService(studentPrincipal, { title: 'Discard me' })
      createdDraftIds.push(draft2.id)
      const disc = await discardAchievementDraftService(studentPrincipal, draft2.id, draft2.version)
      assert.equal(disc.discarded, true)

      // 14. Append-only audit log recorded SUBMITTED, PHOTO_ADDED, PHOTO_REMOVED, VERIFIED, CERT_REPLACED
      const auditLogs = await prisma.achievementEvidenceAuditLog.findMany({
        where: { institutionId: stu.institutionId, achievementId: sub1.achievementId },
        select: { action: true },
      })
      const actions = new Set(auditLogs.map((l) => l.action))
      assert.ok(actions.has('SUBMITTED'))
      assert.ok(actions.has('PHOTO_ADDED'))
      assert.ok(actions.has('PHOTO_REMOVED'))
      assert.ok(actions.has('VERIFIED'))
      assert.ok(actions.has('CERT_REPLACED'))
    } finally {
      const admin = new Client({ connectionString: ADMIN_URL })
      await admin.connect()
      try {
        if (createdAchIds.length > 0) {
          await admin.query('DELETE FROM "AchievementEvidenceAuditLog" WHERE "institution_id" = $1 AND "achievementId" = ANY($2::text[])', [stu.institutionId, createdAchIds])
          await admin.query('DELETE FROM "AchievementEvidence" WHERE "institution_id" = $1 AND "achievementId" = ANY($2::text[])', [stu.institutionId, createdAchIds])
          await admin.query('DELETE FROM "VerificationAuditLog" WHERE "institution_id" = $1 AND "itemId" = ANY($2::text[])', [stu.institutionId, createdAchIds])
          await admin.query('DELETE FROM "Achievement" WHERE "institution_id" = $1 AND "id" = ANY($2::text[])', [stu.institutionId, createdAchIds])
        }
        if (createdDraftIds.length > 0) {
          await admin.query('DELETE FROM "AchievementDraft" WHERE "institution_id" = $1 AND "id" = ANY($2::text[])', [stu.institutionId, createdDraftIds])
        }
        if (createdDocIds.length > 0) {
          await admin.query('DELETE FROM "Document" WHERE "institution_id" = $1 AND "id" = ANY($2::text[])', [stu.institutionId, createdDocIds])
        }
      } finally {
        await admin.end()
      }
    }
  })
})
