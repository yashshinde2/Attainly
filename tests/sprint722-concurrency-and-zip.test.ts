import { describe, it, before, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { Client } from 'pg'
import { inflateRawSync } from 'node:zlib'
import { prisma } from '../lib/server/db'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'
import {
  addAchievementEventPhoto,
  attachOrReplaceAchievementCertificate,
  discardAchievementDraftService,
  saveAchievementDraftService,
  submitAchievementDraftService,
  updateAchievementEventPhoto,
} from '../lib/server/achievement-evidence/service'
import {
  createInspectionCollection,
  deleteInspectionCollection,
  generateInspectionZipPackage,
} from '../lib/server/services/inspection'
import { addOwnAchievement, updateOwnAchievement } from '../lib/server/services/student-achievements'
import { resolveLocalBlobPath } from '../lib/server/repositories/blob-document-storage'
import { PrismaStudentAchievementRepository } from '../lib/server/repositories/student-achievement-repository'
import { setVerificationStatus } from '../lib/server/services/verification'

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
})

function readZipEntries(buf: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>()
  let offset = 0
  while (offset + 30 <= buf.length && buf.readUInt32LE(offset) === 0x04034b50) {
    const flags = buf.readUInt16LE(offset + 6)
    const method = buf.readUInt16LE(offset + 8)
    let compSize = buf.readUInt32LE(offset + 18)
    const nameLen = buf.readUInt16LE(offset + 26)
    const extraLen = buf.readUInt16LE(offset + 28)
    const name = buf.subarray(offset + 30, offset + 30 + nameLen).toString('utf8')
    const dataStart = offset + 30 + nameLen + extraLen
    // Find data descriptor if flag bit 3 (streaming zip) is set
    if ((flags & 0x08) !== 0 && compSize === 0) {
      let scan = dataStart
      while (scan + 4 <= buf.length) {
        const sig = buf.readUInt32LE(scan)
        if (sig === 0x08074b50) {
          compSize = buf.readUInt32LE(scan + 8)
          const raw = buf.subarray(dataStart, dataStart + compSize)
          entries.set(name, method === 8 ? inflateRawSync(raw) : Buffer.from(raw))
          offset = scan + 16
          break
        }
        scan++
      }
      if (offset < scan) break
    } else {
      const raw = buf.subarray(dataStart, dataStart + compSize)
      entries.set(name, method === 8 ? inflateRawSync(raw) : Buffer.from(raw))
      offset = dataStart + compSize
    }
  }
  return entries
}

async function writeLocalBlob(pathname: string, content: Buffer) {
  const full = resolveLocalBlobPath(pathname)
  await mkdir(join(full, '..'), { recursive: true })
  await writeFile(full, content)
  return full
}

describe('Sprint 7.2.2 — Concurrency, Verified Protection & Inspection ZIP Evidence Filtering', () => {
  before(async () => {
    await assertSafeDisposablePgTargets(RUNTIME_URL, ADMIN_URL)
  })

  it('enforces real PG17 concurrency on draft submit, photo cap, cert replacement, update photo, inline verified lock, and inspection ZIP export', async () => {
    process.env.ATTAINLY_ACHIEVEMENT_EVIDENCE_ENABLED = 'true'

    const stu = await prisma.studentProfile.findFirst({
      select: { id: true, institutionId: true, userId: true, departmentId: true },
    })
    const adminUser = await prisma.user.findFirst({
      where: {
        institutionId: stu!.institutionId,
        id: { not: stu!.userId },
        role: { name: { contains: 'Admin', mode: 'insensitive' } },
      },
      select: { id: true, institutionId: true, roleId: true },
    })
    assert.ok(stu && adminUser, 'Need student and admin fixtures')

    const studentPrincipal: AuthenticatedPrincipal = {
      userId: stu.userId,
      institutionId: stu.institutionId,
      roleId: 'role_student',
      permissions: ['achievement:read_own', 'achievement:create_own', 'achievement:edit_own', 'document:read_own'],
    }
    const adminPrincipal: AuthenticatedPrincipal = {
      userId: adminUser.id,
      institutionId: adminUser.institutionId,
      roleId: adminUser.roleId,
      permissions: ['record:verify', 'report:view', 'user:manage'],
    }

    const stamp = Date.now()
    const createdDocs: string[] = []
    const createdBlobPaths: string[] = []
    const createdDrafts: string[] = []
    const createdAchs: string[] = []
    const createdColls: string[] = []

    const mkFileDoc = async (name: string, mimeType: string, bytes: Buffer) => {
      const pathname = `institutions/${stu.institutionId}/users/${stu.userId}/${stamp}-722-${name}`
      createdBlobPaths.push(await writeLocalBlob(pathname, bytes))
      const d = await prisma.document.create({
        data: {
          institutionId: stu.institutionId,
          ownerUserId: stu.userId,
          pathname,
          originalFilename: name,
          mimeType,
          sizeBytes: bytes.length,
          sha256: `sha_722_${stamp}_${name}`,
          scanStatus: 'CLEAN',
        },
        select: { id: true, pathname: true },
      })
      createdDocs.push(d.id)
      return d
    }

    try {
      const bytesA = Buffer.from(`%PDF-1.4\n% CERT_A_${stamp}\n`)
      const bytesB = Buffer.from(`%PDF-1.4\n% CERT_B_${stamp}\n`)
      const bytesDraft = Buffer.from(`%PDF-1.4\n% DRAFT_ONLY_${stamp}\n`)
      const jpegHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01])

      const certA = await mkFileDoc('cert-a.pdf', 'application/pdf', bytesA)
      const certB = await mkFileDoc('cert-b.pdf', 'application/pdf', bytesB)
      const draftCert = await mkFileDoc('draft-only.pdf', 'application/pdf', bytesDraft)
      const photos = await Promise.all(
        [1, 2, 3, 4, 5, 6].map((i) => mkFileDoc(`ev-photo-${i}.jpg`, 'image/jpeg', Buffer.concat([jpegHeader, Buffer.from([i])]))),
      )

      // 1. Draft-only document attached to an unsubmitted draft
      const unsubmittedDraft = await saveAchievementDraftService(studentPrincipal, {
        title: `Unsubmitted Draft ${stamp}`,
        category: 'TECHNICAL',
        status: 'PARTICIPATION',
        primaryCertificateDocumentId: draftCert.id,
      })
      createdDrafts.push(unsubmittedDraft.id)

      // 2. Concurrent discard with stale expectedVersion -> 409
      await assert.rejects(
        () => discardAchievementDraftService(studentPrincipal, unsubmittedDraft.id, unsubmittedDraft.version + 99),
        /modified in another session/i,
      )

      // 3. Create valid draft & submit concurrently twice -> exactly ONE achievement created
      const draft = await saveAchievementDraftService(studentPrincipal, {
        title: `Concurrent Submit ${stamp}`,
        category: 'TECHNICAL',
        status: 'WINNER',
        organizer: 'Sprint 7.2.2 Org',
        awardedAt: new Date('2026-12-15'),
        primaryCertificateDocumentId: certA.id,
      })
      createdDrafts.push(draft.id)

      const [r1, r2] = await Promise.all([
        submitAchievementDraftService(studentPrincipal, draft.id, draft.version),
        submitAchievementDraftService(studentPrincipal, draft.id, draft.version),
      ])
      assert.equal(r1.achievementId, r2.achievementId, 'Concurrent submit must produce exactly one achievement')
      assert.ok(r1.alreadySubmitted !== r2.alreadySubmitted, 'Exactly one submit must win initial creation')
      const achId = r1.achievementId
      createdAchs.push(achId)

      // 4. Competing photo additions at the 5-photo limit -> never exceeds 5
      // Note: add sequentially with current version up to 5 to verify cap, plus parallel race check
      let vCur = (await prisma.achievement.findUniqueOrThrow({
        where: { institutionId_id: { institutionId: stu.institutionId, id: achId } },
        select: { version: true },
      })).version
      // First fire two competing adds at same version: exactly one wins, one gets 409!
      const [pa1, pa2] = await Promise.allSettled([
        addAchievementEventPhoto({ principal: studentPrincipal, achievementId: achId, documentId: photos[0].id, expectedVersion: vCur }),
        addAchievementEventPhoto({ principal: studentPrincipal, achievementId: achId, documentId: photos[1].id, expectedVersion: vCur }),
      ])
      assert.equal([pa1, pa2].filter((x) => x.status === 'fulfilled').length, 1, 'Exactly one concurrent photo add with same expectedVersion must succeed')
      assert.equal([pa1, pa2].filter((x) => x.status === 'rejected').length, 1, 'Competing photo add with stale expectedVersion must return 409')
      const winnerDocId = pa1.status === 'fulfilled' ? photos[0].id : photos[1].id
      const remainingPhotoDocs = photos.filter((p) => p.id !== winnerDocId)
      for (let i = 0; i < 4; i++) {
        vCur = (await prisma.achievement.findUniqueOrThrow({ where: { institutionId_id: { institutionId: stu.institutionId, id: achId } }, select: { version: true } })).version
        await addAchievementEventPhoto({ principal: studentPrincipal, achievementId: achId, documentId: remainingPhotoDocs[i].id, expectedVersion: vCur })
      }
      vCur = (await prisma.achievement.findUniqueOrThrow({ where: { institutionId_id: { institutionId: stu.institutionId, id: achId } }, select: { version: true } })).version
      await assert.rejects(
        () => addAchievementEventPhoto({ principal: studentPrincipal, achievementId: achId, documentId: remainingPhotoDocs[4].id, expectedVersion: vCur }),
        /Maximum of 5 event photographs/i,
      )

      // 5. Update photo caption & cover with optimistic version check
      const achBeforePhotoUpd = await prisma.achievement.findUniqueOrThrow({
        where: { institutionId_id: { institutionId: stu.institutionId, id: achId } },
        select: { version: true },
      })
      const firstPhotoEv = await prisma.achievementEvidence.findFirstOrThrow({
        where: { institutionId: stu.institutionId, achievementId: achId, evidenceType: 'EVENT_PHOTO', archivedAt: null },
        select: { id: true },
      })
      const updPhoto = await updateAchievementEventPhoto({
        principal: studentPrincipal,
        achievementId: achId,
        evidenceId: firstPhotoEv.id,
        caption: 'Winner stage photo',
        isCover: true,
        expectedVersion: achBeforePhotoUpd.version,
      })
      assert.equal(updPhoto.caption, 'Winner stage photo')
      assert.equal(updPhoto.isCover, true)
      assert.equal(updPhoto.version, achBeforePhotoUpd.version + 1)

      // Stale version update rejected
      await assert.rejects(
        () =>
          updateAchievementEventPhoto({
            principal: studentPrincipal,
            achievementId: achId,
            evidenceId: firstPhotoEv.id,
            caption: 'Should fail',
            expectedVersion: achBeforePhotoUpd.version,
          }),
        /modified in another session/i,
      )

      // 6. Approve achievement, then verify inline documentUrls overwrite is BLOCKED
      await setVerificationStatus({
        principal: adminPrincipal,
        data: {
          itemType: 'ACHIEVEMENT',
          itemId: achId,
          status: 'VERIFIED',
          expectedVersion: updPhoto.version,
        },
      })
      const achRepo = new PrismaStudentAchievementRepository()
      const achVerified = await prisma.achievement.findUniqueOrThrow({
        where: { institutionId_id: { institutionId: stu.institutionId, id: achId } },
        select: { version: true, documentUrls: true },
      })
      await assert.rejects(
        () =>
          updateOwnAchievement({
            principal: studentPrincipal,
            repository: achRepo,
            id: achId,
            expectedVersion: achVerified.version,
            data: {
              title: `Concurrent Submit ${stamp}`,
              category: 'TECHNICAL',
              status: 'WINNER',
              organizer: 'Sprint 7.2.2 Org',
              documentUrls: [],
            },
          }),
        /cannot be modified inline/i,
      )

      // 7. Replace certificate A with certificate B (explicit workflow)
      const repl = await attachOrReplaceAchievementCertificate({
        principal: studentPrincipal,
        achievementId: achId,
        documentId: certB.id,
        expectedVersion: achVerified.version,
      })
      assert.equal(repl.replaced, true)
      assert.equal(repl.verificationStatus, 'PENDING')

      // P02: Direct addOwnAchievement with generic documentUrls must be rejected when flag is ON
      await assert.rejects(
        () =>
          addOwnAchievement({
            principal: studentPrincipal,
            repository: achRepo,
            data: {
              title: `Bypass Attempt ${stamp}`,
              category: 'TECHNICAL',
              status: 'WINNER',
              documentUrls: [certA.pathname],
            },
          }),
        /Achievement Evidence workflow/i,
      )

      // P03: Updating existing draft without expectedVersion must be rejected
      await assert.rejects(
        () =>
          saveAchievementDraftService(studentPrincipal, {
            draftId: unsubmittedDraft.id,
            title: 'Missing version update',
          }),
        /Draft version is required/i,
      )

      // P01 + Sprint 7.2.4 Part B:
      // - Draft-only photo inside eventPhotosJson + discarded draft cert must be excluded from ZIP.
      // - Document with REAL independent StudentResearchPaper row MUST be preserved in ZIP.
      // - Document with STALE entityType/entityId pointing to a deleted record MUST be excluded!
      const draftOnlyPhoto = await mkFileDoc('draft-photo.jpg', 'image/jpeg', Buffer.concat([jpegHeader, Buffer.from([99])]))
      const discardedCert = await mkFileDoc('discarded-cert.pdf', 'application/pdf', Buffer.from(`%PDF-1.4\n% DISCARDED_${stamp}\n`))
      const sharedAcademicDoc = await mkFileDoc('shared-paper.pdf', 'application/pdf', Buffer.from(`%PDF-1.4\n% SHARED_${stamp}\n`))
      const staleMetaDoc = await mkFileDoc('stale-ref.pdf', 'application/pdf', Buffer.from(`%PDF-1.4\n% STALE_${stamp}\n`))
      const realPaper = await prisma.studentResearchPaper.create({
        data: {
          institutionId: stu.institutionId,
          studentProfileId: stu.id,
          title: `Shared Paper ${stamp}`,
        },
        select: { id: true },
      })
      await prisma.document.update({
        where: { institutionId_id: { institutionId: stu.institutionId, id: sharedAcademicDoc.id } },
        data: { entityType: 'RESEARCH_PAPER', entityId: realPaper.id },
      })
      await prisma.document.update({
        where: { institutionId_id: { institutionId: stu.institutionId, id: staleMetaDoc.id } },
        data: { entityType: 'RESEARCH_PAPER', entityId: `deleted_paper_${stamp}` },
      })
      const draftWithPhoto = await saveAchievementDraftService(studentPrincipal, {
        title: `Draft With Photo ${stamp}`,
        category: 'TECHNICAL',
        status: 'PARTICIPATION',
        eventPhotos: [{ documentId: draftOnlyPhoto.id, displayOrder: 0, isCover: true, caption: 'Private draft photo' }],
      })
      createdDrafts.push(draftWithPhoto.id)
      const draftWithStaleRef = await saveAchievementDraftService(studentPrincipal, {
        title: `Draft With Stale Ref ${stamp}`,
        category: 'TECHNICAL',
        status: 'PARTICIPATION',
        primaryCertificateDocumentId: staleMetaDoc.id,
      })
      createdDrafts.push(draftWithStaleRef.id)
      const discardedDraft = await saveAchievementDraftService(studentPrincipal, {
        title: `Discarded Draft ${stamp}`,
        category: 'TECHNICAL',
        status: 'PARTICIPATION',
        primaryCertificateDocumentId: discardedCert.id,
      })
      createdDrafts.push(discardedDraft.id)
      await discardAchievementDraftService(studentPrincipal, discardedDraft.id, discardedDraft.version)

      // 8. Generate real Inspection ZIP and assert P01 rules:
      const coll = await createInspectionCollection(adminPrincipal, {
        framework: 'NAAC',
        title: `Sprint 7.2.4 ZIP ${stamp}`,
        reportIds: ['ACHIEVEMENTS'],
        documentIds: [certA.id, certB.id, draftCert.id, draftOnlyPhoto.id, discardedCert.id, sharedAcademicDoc.id, staleMetaDoc.id, photos[0].id],
        includeUnverified: true,
      })
      createdColls.push(coll.id)

      const { buffer } = await generateInspectionZipPackage(adminPrincipal, coll.id)
      await prisma.studentResearchPaper.delete({
        where: { institutionId_id: { institutionId: stu.institutionId, id: realPaper.id } },
      }).catch(() => {})
      const zipEntries = readZipEntries(buffer)
      const entryNames = [...zipEntries.keys()]

      const certBEntry = entryNames.find((n) => n.endsWith('cert-b.pdf'))
      assert.ok(certBEntry, `Active cert-b.pdf must be in ZIP. Entries: ${entryNames.join(', ')}`)
      assert.ok(entryNames.some((n) => n.endsWith('shared-paper.pdf')), 'Independent RESEARCH_PAPER doc with real record MUST be preserved in ZIP')
      assert.ok(!entryNames.some((n) => n.endsWith('stale-ref.pdf')), 'Stale entityType/entityId doc MUST be excluded from ZIP')
      assert.ok(!entryNames.some((n) => n.endsWith('cert-a.pdf')), 'Archived cert-a.pdf MUST be excluded from ZIP')
      assert.ok(!entryNames.some((n) => n.endsWith('draft-only.pdf')), 'Draft-only cert MUST be excluded from ZIP')
      assert.ok(!entryNames.some((n) => n.endsWith('draft-photo.jpg')), 'Draft-only event photo MUST be excluded from ZIP')
      assert.ok(!entryNames.some((n) => n.endsWith('discarded-cert.pdf')), 'Discarded draft cert MUST be excluded from ZIP')
      assert.ok(!entryNames.some((n) => n.endsWith('ev-photo-1.jpg')), 'Event photo MUST be excluded from ZIP')

      const exportedBytes = zipEntries.get(certBEntry)!
      assert.deepEqual(exportedBytes, bytesB, 'Exported certificate bytes must match active cert B exactly')

      const manifestRaw = zipEntries.get('manifest.json')!.toString('utf8')
      const manifest = JSON.parse(manifestRaw) as {
        omittedDocuments: Array<{ id: string; reason: string }>
        evidenceDocuments: Array<{ id: string }>
      }
      assert.ok(manifest.evidenceDocuments.some((e) => e.id === certB.id))
      assert.ok(manifest.evidenceDocuments.some((e) => e.id === sharedAcademicDoc.id))
      assert.ok(manifest.omittedDocuments.some((o) => o.id === staleMetaDoc.id && /draft/i.test(o.reason)))
      assert.ok(manifest.omittedDocuments.some((o) => o.id === certA.id && /archived/i.test(o.reason)))
      assert.ok(manifest.omittedDocuments.some((o) => o.id === photos[0].id && /event photograph/i.test(o.reason)))
      assert.ok(manifest.omittedDocuments.some((o) => o.id === draftCert.id && /draft/i.test(o.reason)))
      assert.ok(manifest.omittedDocuments.some((o) => o.id === draftOnlyPhoto.id && /draft/i.test(o.reason)))
      assert.ok(manifest.omittedDocuments.some((o) => o.id === discardedCert.id && /discarded/i.test(o.reason)))
    } finally {
      for (const collId of createdColls) {
        await deleteInspectionCollection(adminPrincipal, collId).catch(() => {})
      }
      const admin = new Client({ connectionString: ADMIN_URL })
      await admin.connect()
      try {
        if (createdAchs.length > 0) {
          await admin.query('DELETE FROM "AchievementEvidenceAuditLog" WHERE "institution_id" = $1 AND "achievementId" = ANY($2::text[])', [stu.institutionId, createdAchs])
          await admin.query('DELETE FROM "AchievementEvidence" WHERE "institution_id" = $1 AND "achievementId" = ANY($2::text[])', [stu.institutionId, createdAchs])
          await admin.query('DELETE FROM "VerificationAuditLog" WHERE "institution_id" = $1 AND "itemId" = ANY($2::text[])', [stu.institutionId, createdAchs])
          await admin.query('DELETE FROM "Achievement" WHERE "institution_id" = $1 AND "id" = ANY($2::text[])', [stu.institutionId, createdAchs])
        }
        if (createdDrafts.length > 0) {
          await admin.query('DELETE FROM "AchievementDraft" WHERE "institution_id" = $1 AND "id" = ANY($2::text[])', [stu.institutionId, createdDrafts])
        }
        if (createdDocs.length > 0) {
          await admin.query('DELETE FROM "Document" WHERE "institution_id" = $1 AND "id" = ANY($2::text[])', [stu.institutionId, createdDocs])
        }
      } finally {
        await admin.end()
      }
      for (const fp of createdBlobPaths) {
        await unlink(fp).catch(() => {})
      }
    }
  })
})
