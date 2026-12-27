import { describe, it, before, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, writeFile, unlink } from 'node:fs/promises'
import { dirname } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { Client } from 'pg'
import { prisma } from '../lib/server/db'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'
import {
  addAchievementEventPhoto,
  discardAchievementDraftService,
  saveAchievementDraftService,
  submitAchievementDraftService,
} from '../lib/server/achievement-evidence/service'
import { setVerificationStatus } from '../lib/server/services/verification'
import {
  createInspectionCollection,
  deleteInspectionCollection,
  generateInspectionZipPackage,
} from '../lib/server/services/inspection'
import { resolveLocalBlobPath } from '../lib/server/repositories/blob-document-storage'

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

function readZipNames(buf: Buffer): string[] {
  const names: string[] = []
  let offset = 0
  while (offset + 30 <= buf.length && buf.readUInt32LE(offset) === 0x04034b50) {
    const flags = buf.readUInt16LE(offset + 6)
    const method = buf.readUInt16LE(offset + 8)
    let compSize = buf.readUInt32LE(offset + 18)
    const nameLen = buf.readUInt16LE(offset + 26)
    const extraLen = buf.readUInt16LE(offset + 28)
    const name = buf.subarray(offset + 30, offset + 30 + nameLen).toString('utf8')
    const dataStart = offset + 30 + nameLen + extraLen
    if ((flags & 0x08) !== 0 && compSize === 0) {
      let scan = dataStart
      while (scan + 4 <= buf.length) {
        if (buf.readUInt32LE(scan) === 0x08074b50) {
          compSize = buf.readUInt32LE(scan + 8)
          if (method === 8) inflateRawSync(buf.subarray(dataStart, dataStart + compSize))
          names.push(name)
          offset = scan + 16
          break
        }
        scan++
      }
      if (offset < scan) break
    } else {
      if (method === 8) inflateRawSync(buf.subarray(dataStart, dataStart + compSize))
      names.push(name)
      offset = dataStart + compSize
    }
  }
  return names
}

async function writeBlob(pathname: string, buf: Buffer) {
  const full = resolveLocalBlobPath(pathname)
  await mkdir(dirname(full), { recursive: true })
  await writeFile(full, buf)
  return full
}

describe('Sprint 7.2.5 — Final Concurrency Races & Shared-Document Ownership Privacy', () => {
  before(async () => {
    await assertSafeDisposablePgTargets(RUNTIME_URL, ADMIN_URL)
  })

  it('handles submit-vs-save, submit-vs-discard, save-vs-discard, evidence-vs-approve, and unrelated-owner ZIP exclusion', async () => {
    process.env.ATTAINLY_ACHIEVEMENT_EVIDENCE_ENABLED = 'true'

    const students = await prisma.studentProfile.findMany({
      where: { institutionId: 'demo_inst_dypsem_kolhapur' },
      select: { id: true, userId: true, institutionId: true, departmentId: true },
      take: 2,
    })
    assert.equal(students.length, 2, 'Need 2 students in same institution')
    const [stuA, stuB] = students

    const adminUser = await prisma.user.findFirst({
      where: {
        institutionId: stuA.institutionId,
        role: { name: { contains: 'Admin', mode: 'insensitive' } },
      },
      select: { id: true, institutionId: true, roleId: true },
    })
    assert.ok(adminUser, 'Need institution admin')

    const pA: AuthenticatedPrincipal = {
      userId: stuA.userId,
      institutionId: stuA.institutionId,
      roleId: 'role_student',
      permissions: ['achievement:read_own', 'achievement:create_own', 'achievement:edit_own', 'document:read_own'],
    }
    const adminP: AuthenticatedPrincipal = {
      userId: adminUser.id,
      institutionId: adminUser.institutionId,
      roleId: adminUser.roleId,
      permissions: ['record:verify', 'report:view', 'user:manage'],
    }

    const stamp = Date.now()
    const createdDocs: string[] = []
    const createdBlobs: string[] = []
    const createdDrafts: string[] = []
    const createdAchs: string[] = []
    const createdPapers: string[] = []
    const createdColls: string[] = []

    const mkDoc = async (ownerUserId: string, name: string, mime = 'application/pdf', bytes = Buffer.from(`%PDF-1.4\n% ${name}_${stamp}\n`)) => {
      const pathname = `institutions/${stuA.institutionId}/users/${ownerUserId}/${stamp}-725-${name}`
      createdBlobs.push(await writeBlob(pathname, bytes))
      const d = await prisma.document.create({
        data: {
          institutionId: stuA.institutionId,
          ownerUserId,
          pathname,
          originalFilename: name,
          mimeType: mime,
          sizeBytes: bytes.length,
          sha256: `sha_725_${stamp}_${name}`,
          scanStatus: 'CLEAN',
        },
        select: { id: true, pathname: true },
      })
      createdDocs.push(d.id)
      return d
    }

    try {
      const certDoc = await mkDoc(stuA.userId, 'race-cert.pdf')
      const photoDoc = await mkDoc(stuA.userId, 'race-photo.jpg', 'image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]))

      // 1. Draft SUBMIT vs SAVE race -> at most one wins at expectedVersion
      const d1 = await saveAchievementDraftService(pA, {
        title: `Race SubmitVsSave ${stamp}`,
        category: 'TECHNICAL',
        status: 'WINNER',
        organizer: 'Race Org',
        awardedAt: new Date('2026-12-20'),
        primaryCertificateDocumentId: certDoc.id,
      })
      createdDrafts.push(d1.id)
      const [ss1, ss2] = await Promise.allSettled([
        submitAchievementDraftService(pA, d1.id, d1.version),
        saveAchievementDraftService(pA, {
          draftId: d1.id,
          expectedVersion: d1.version,
          title: `Race SubmitVsSave Edited ${stamp}`,
          organizer: 'Race Org',
          awardedAt: new Date('2026-12-20'),
          primaryCertificateDocumentId: certDoc.id,
        }),
      ])
      assert.equal([ss1, ss2].filter((x) => x.status === 'fulfilled').length, 1, 'Exactly one of submit vs save must win')
      assert.equal([ss1, ss2].filter((x) => x.status === 'rejected').length, 1, 'Losing operation in submit vs save must conflict')
      if (ss1.status === 'fulfilled') createdAchs.push(ss1.value.achievementId)

      // 2. Draft SUBMIT vs DISCARD race -> never resurrects a discarded draft
      const d2 = await saveAchievementDraftService(pA, {
        title: `Race SubmitVsDiscard ${stamp}`,
        category: 'TECHNICAL',
        status: 'WINNER',
        organizer: 'Race Org',
        awardedAt: new Date('2026-12-20'),
        primaryCertificateDocumentId: certDoc.id,
      })
      createdDrafts.push(d2.id)
      const [sd1, sd2] = await Promise.allSettled([
        submitAchievementDraftService(pA, d2.id, d2.version),
        discardAchievementDraftService(pA, d2.id, d2.version),
      ])
      assert.equal([sd1, sd2].filter((x) => x.status === 'fulfilled').length, 1, 'Exactly one of submit vs discard must win')
      if (sd1.status === 'fulfilled') createdAchs.push(sd1.value.achievementId)

      // 3. Draft SAVE vs DISCARD race -> exactly one wins
      const d3 = await saveAchievementDraftService(pA, {
        title: `Race SaveVsDiscard ${stamp}`,
        category: 'TECHNICAL',
        status: 'PARTICIPATION',
      })
      createdDrafts.push(d3.id)
      const [sv1, sv2] = await Promise.allSettled([
        saveAchievementDraftService(pA, { draftId: d3.id, expectedVersion: d3.version, title: 'Updated' }),
        discardAchievementDraftService(pA, d3.id, d3.version),
      ])
      assert.equal([sv1, sv2].filter((x) => x.status === 'fulfilled').length, 1, 'Exactly one of save vs discard must win')

      // 4. Evidence modification vs reviewer approval race -> stale reviewer decision rejected
      const d4 = await saveAchievementDraftService(pA, {
        title: `Race EvVsApprove ${stamp}`,
        category: 'TECHNICAL',
        status: 'WINNER',
        organizer: 'Race Org',
        awardedAt: new Date('2026-12-20'),
        primaryCertificateDocumentId: certDoc.id,
      })
      createdDrafts.push(d4.id)
      const sub4 = await submitAchievementDraftService(pA, d4.id, d4.version)
      createdAchs.push(sub4.achievementId)
      const v4 = (await prisma.achievement.findUniqueOrThrow({
        where: { institutionId_id: { institutionId: stuA.institutionId, id: sub4.achievementId } },
        select: { version: true },
      })).version
      const [ea1, ea2] = await Promise.allSettled([
        addAchievementEventPhoto({ principal: pA, achievementId: sub4.achievementId, documentId: photoDoc.id, expectedVersion: v4 }),
        setVerificationStatus({
          principal: adminP,
          data: { itemType: 'ACHIEVEMENT', itemId: sub4.achievementId, status: 'VERIFIED', expectedVersion: v4 },
        }),
      ])
      assert.equal([ea1, ea2].filter((x) => x.status === 'fulfilled').length, 1, 'Exactly one of photo add vs approve must win at same version')

      // 5. Inspection ZIP shared-document ownership check:
      //    - Same-owner StudentResearchPaper -> PRESERVED
      //    - Unrelated student StudentResearchPaper -> EXCLUDED!
      const sharedOwnDoc = await mkDoc(stuA.userId, 'shared-own.pdf')
      const unrelatedStudentDoc = await mkDoc(stuA.userId, 'unrelated-owner-ref.pdf')
      const ownPaper = await prisma.studentResearchPaper.create({
        data: { institutionId: stuA.institutionId, studentProfileId: stuA.id, title: `Own Paper ${stamp}` },
        select: { id: true },
      })
      const otherPaper = await prisma.studentResearchPaper.create({
        data: { institutionId: stuA.institutionId, studentProfileId: stuB.id, title: `Other Paper ${stamp}` },
        select: { id: true },
      })
      createdPapers.push(ownPaper.id, otherPaper.id)
      await prisma.document.update({
        where: { institutionId_id: { institutionId: stuA.institutionId, id: sharedOwnDoc.id } },
        data: { entityType: 'RESEARCH_PAPER', entityId: ownPaper.id },
      })
      await prisma.document.update({
        where: { institutionId_id: { institutionId: stuA.institutionId, id: unrelatedStudentDoc.id } },
        data: { entityType: 'RESEARCH_PAPER', entityId: otherPaper.id },
      })
      const draftShared = await saveAchievementDraftService(pA, {
        title: `Shared Draft ${stamp}`,
        category: 'TECHNICAL',
        status: 'PARTICIPATION',
        primaryCertificateDocumentId: sharedOwnDoc.id,
      })
      const draftUnrelated = await saveAchievementDraftService(pA, {
        title: `Unrelated Ref Draft ${stamp}`,
        category: 'TECHNICAL',
        status: 'PARTICIPATION',
        primaryCertificateDocumentId: unrelatedStudentDoc.id,
      })
      createdDrafts.push(draftShared.id, draftUnrelated.id)

      const coll = await createInspectionCollection(adminP, {
        framework: 'NAAC',
        title: `Sprint 7.2.5 Ownership ZIP ${stamp}`,
        reportIds: ['ACHIEVEMENTS'],
        documentIds: [sharedOwnDoc.id, unrelatedStudentDoc.id],
        includeUnverified: true,
      })
      createdColls.push(coll.id)
      const { buffer } = await generateInspectionZipPackage(adminP, coll.id)
      const names = readZipNames(buffer)
      assert.ok(names.some((n) => n.endsWith('shared-own.pdf')), 'Same-owner independent doc MUST be preserved in ZIP')
      assert.ok(!names.some((n) => n.endsWith('unrelated-owner-ref.pdf')), 'Unrelated student entityId MUST NOT override draft exclusion')
    } finally {
      for (const id of createdColls) await deleteInspectionCollection(adminP, id).catch(() => {})
      const admin = new Client({ connectionString: ADMIN_URL })
      await admin.connect()
      try {
        if (createdPapers.length > 0) {
          await admin.query('DELETE FROM "StudentResearchPaper" WHERE "institution_id" = $1 AND id = ANY($2::text[])', [stuA.institutionId, createdPapers])
        }
        if (createdAchs.length > 0) {
          await admin.query('DELETE FROM "AchievementEvidenceAuditLog" WHERE "institution_id" = $1 AND "achievementId" = ANY($2::text[])', [stuA.institutionId, createdAchs])
          await admin.query('DELETE FROM "AchievementEvidence" WHERE "institution_id" = $1 AND "achievementId" = ANY($2::text[])', [stuA.institutionId, createdAchs])
          await admin.query('DELETE FROM "VerificationAuditLog" WHERE "institution_id" = $1 AND "itemId" = ANY($2::text[])', [stuA.institutionId, createdAchs])
          await admin.query('DELETE FROM "Achievement" WHERE "institution_id" = $1 AND id = ANY($2::text[])', [stuA.institutionId, createdAchs])
        }
        if (createdDrafts.length > 0) {
          await admin.query('DELETE FROM "AchievementDraft" WHERE "institution_id" = $1 AND id = ANY($2::text[])', [stuA.institutionId, createdDrafts])
        }
        if (createdDocs.length > 0) {
          await admin.query('DELETE FROM "Document" WHERE "institution_id" = $1 AND id = ANY($2::text[])', [stuA.institutionId, createdDocs])
        }
      } finally {
        await admin.end()
      }
      for (const fp of createdBlobs) await unlink(fp).catch(() => {})
    }
  })
})
