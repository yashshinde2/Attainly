import { describe, it, before } from 'node:test'
import assert from 'node:assert/strict'
import { Client } from 'pg'
import { prisma } from '../lib/server/db'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'
import {
  addAchievementEventPhoto,
  attachOrReplaceAchievementCertificate,
  discardAchievementDraftService,
  getOwnAchievementDraftByIdService,
  removeAchievementEventPhoto,
  resolveAuthoritativeAchievementCertificate,
  saveAchievementDraftService,
  submitAchievementDraftService,
} from '../lib/server/achievement-evidence/service'

const RUNTIME_URL =
  process.env.DATABASE_URL ??
  'postgresql://attainly_runtime:attainly_runtime_pw@127.0.0.1:55435/attainly_13d'
const ADMIN_URL =
  process.env.DIRECT_URL ??
  process.env.ATTAINLY_PG17_ADMIN_URL ??
  'postgresql://postgres:postgres@127.0.0.1:55435/attainly_13d'

describe('Sprint 7.2.1 — Contract, Hydration, Consistency & Version Integrity', () => {
  before(async () => {
    await assertSafeDisposablePgTargets(RUNTIME_URL, ADMIN_URL)
  })

  it('A06: resolveAuthoritativeAchievementCertificate prefers active structured cert over legacy URLs', () => {
    assert.equal(
      resolveAuthoritativeAchievementCertificate({
        activeStructuredCertPathname: 'institutions/a/new.pdf',
        legacyDocumentUrls: ['institutions/a/old.pdf'],
      }),
      'institutions/a/new.pdf',
    )
    assert.equal(
      resolveAuthoritativeAchievementCertificate({
        activeStructuredCertPathname: null,
        legacyDocumentUrls: ['institutions/a/legacy.pdf'],
      }),
      'institutions/a/legacy.pdf',
    )
    assert.equal(
      resolveAuthoritativeAchievementCertificate({
        activeStructuredCertPathname: null,
        legacyDocumentUrls: [],
      }),
      null,
    )
  })

  it('A03/A06/A07: hydrates saved draft, replaces cert updating documentUrls while preserving unrelated legacy URLs, and bumps version on photo changes', async () => {
    const stu = await prisma.studentProfile.findFirst({ select: { id: true, institutionId: true, userId: true } })
    assert.ok(stu, 'Need student profile')
    const principal: AuthenticatedPrincipal = {
      userId: stu.userId,
      institutionId: stu.institutionId,
      roleId: 'role_student',
      permissions: ['achievement:read_own', 'achievement:create_own', 'achievement:edit_own', 'document:read_own'],
    }

    const stamp = Date.now()
    const createdDocs: string[] = []
    const createdDrafts: string[] = []
    const createdAchs: string[] = []

    const mkDoc = async (name: string, mimeType: string) => {
      const d = await prisma.document.create({
        data: {
          institutionId: stu.institutionId,
          ownerUserId: stu.userId,
          pathname: `institutions/${stu.institutionId}/users/${stu.userId}/${stamp}-721-${name}`,
          originalFilename: name,
          mimeType,
          sizeBytes: 512,
          sha256: `sha_721_${stamp}_${name}`,
          scanStatus: 'CLEAN',
        },
        select: { id: true, pathname: true },
      })
      createdDocs.push(d.id)
      return d
    }

    try {
      const certA = await mkDoc('certA.png', 'image/png')
      const certB = await mkDoc('certB.pdf', 'application/pdf')
      const photo1 = await mkDoc('photo1.webp', 'image/webp')

      // Save incomplete draft -> hydrate by ID -> verify full fields & attachment metadata
      const saved = await saveAchievementDraftService(principal, {
        title: `Sprint 7.2.1 Draft ${stamp}`,
        category: 'TECHNICAL',
        status: 'WINNER',
        organizer: 'IEEE India',
        awardedAt: new Date('2026-12-10'),
        primaryCertificateDocumentId: certA.id,
        eventPhotos: [{ documentId: photo1.id, displayOrder: 0, isCover: true, caption: 'Opening ceremony' }],
      })
      createdDrafts.push(saved.id)

      const hydrated = await getOwnAchievementDraftByIdService(principal, saved.id)
      assert.equal(hydrated.title, saved.title)
      assert.equal(hydrated.primaryCertificate?.id, certA.id)
      assert.equal(hydrated.primaryCertificate?.originalFilename, 'certA.png')
      assert.equal(hydrated.eventPhotos.length, 1)
      assert.equal(hydrated.eventPhotos[0].caption, 'Opening ceremony')
      assert.equal(hydrated.eventPhotos[0].isCover, true)

      // Submit draft
      const submitted = await submitAchievementDraftService(principal, saved.id, saved.version)
      createdAchs.push(submitted.achievementId)

      // Submitted draft must no longer be retrievable as active draft
      await assert.rejects(
        () => getOwnAchievementDraftByIdService(principal, saved.id),
        /not found or no longer active/i,
      )

      // Add an unrelated legacy attachment to verify replacement preserves it
      const unrelatedLegacy = `institutions/${stu.institutionId}/legacy/unrelated-${stamp}.pdf`
      const ach0 = await prisma.achievement.update({
        where: { institutionId_id: { institutionId: stu.institutionId, id: submitted.achievementId } },
        data: { documentUrls: [certA.pathname, unrelatedLegacy] },
        select: { version: true },
      })

      // Replace certA with certB -> documentUrls has [certB, unrelatedLegacy] (certA removed, unrelated preserved!)
      const repl = await attachOrReplaceAchievementCertificate({
        principal,
        achievementId: submitted.achievementId,
        documentId: certB.id,
        expectedVersion: ach0.version,
      })
      const achAfterRepl = await prisma.achievement.findUniqueOrThrow({
        where: { institutionId_id: { institutionId: stu.institutionId, id: submitted.achievementId } },
        select: { version: true, documentUrls: true },
      })
      assert.equal(achAfterRepl.version, ach0.version + 1)
      assert.equal(achAfterRepl.documentUrls[0], certB.pathname)
      assert.ok(achAfterRepl.documentUrls.includes(unrelatedLegacy), 'Unrelated legacy URL must be preserved')
      assert.ok(!achAfterRepl.documentUrls.includes(certA.pathname), 'Replaced cert pathname must be swapped out of active documentUrls')

      // Adding & removing event photo MUST increment Achievement.version
      const photo2 = await mkDoc('photo2.jpg', 'image/jpeg')
      const addedPhoto = await addAchievementEventPhoto({
        principal,
        achievementId: submitted.achievementId,
        documentId: photo2.id,
        expectedVersion: repl.version,
      })
      const achAfterAdd = await prisma.achievement.findUniqueOrThrow({
        where: { institutionId_id: { institutionId: stu.institutionId, id: submitted.achievementId } },
        select: { version: true },
      })
      assert.equal(achAfterAdd.version, repl.version + 1)

      await removeAchievementEventPhoto({
        principal,
        achievementId: submitted.achievementId,
        evidenceId: addedPhoto.id,
        expectedVersion: achAfterAdd.version,
      })
      const achAfterRem = await prisma.achievement.findUniqueOrThrow({
        where: { institutionId_id: { institutionId: stu.institutionId, id: submitted.achievementId } },
        select: { version: true },
      })
      assert.equal(achAfterRem.version, achAfterAdd.version + 1)

      // Discarded draft cannot be loaded
      const d2 = await saveAchievementDraftService(principal, { title: 'Temp' })
      createdDrafts.push(d2.id)
      await discardAchievementDraftService(principal, d2.id, d2.version)
      await assert.rejects(
        () => getOwnAchievementDraftByIdService(principal, d2.id),
        /not found or no longer active/i,
      )
    } finally {
      const admin = new Client({ connectionString: ADMIN_URL })
      await admin.connect()
      try {
        if (createdAchs.length > 0) {
          await admin.query('DELETE FROM "AchievementEvidenceAuditLog" WHERE "institution_id" = $1 AND "achievementId" = ANY($2::text[])', [stu.institutionId, createdAchs])
          await admin.query('DELETE FROM "AchievementEvidence" WHERE "institution_id" = $1 AND "achievementId" = ANY($2::text[])', [stu.institutionId, createdAchs])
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
    }
  })
})
