import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { prisma } from '../lib/server/db'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'
import { deleteSingleDocumentForPrincipal } from '../lib/server/services/document-deletion'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'

describe('Sprint 9.1.7 — Safe Document Deletion under attainly_runtime', () => {
  it('deletes unattached docs, isolates duplicate filenames, blocks attached/cross-user/cross-tenant, and allows stale entityId cleanup', async () => {
    const runtimeUrl = process.env.ATTAINLY_PG17_TEST_URL ?? process.env.DATABASE_URL ?? ''
    const adminUrl = process.env.ATTAINLY_PG17_ADMIN_URL ?? process.env.DIRECT_URL ?? ''
    await assertSafeDisposablePgTargets(runtimeUrl, adminUrl)

    const student = await prisma.studentProfile.findFirst({
      where: { user: { isActive: true } },
      orderBy: { id: 'asc' },
      select: { id: true, userId: true, institutionId: true },
    })
    assert.ok(student, 'Need at least 1 active student profile')

    const otherUser = await prisma.user.findFirst({
      where: {
        institutionId: student.institutionId,
        id: { not: student.userId },
        isActive: true,
        role: { key: 'STUDENT' },
      },
      select: { id: true },
    })

    const ownerPrincipal: AuthenticatedPrincipal = {
      userId: student.userId,
      institutionId: student.institutionId,
      roleId: 'role_student',
      permissions: ['document:read_own', 'document:upload'],
    }
    const crossTenantPrincipal: AuthenticatedPrincipal = {
      userId: 'other_user',
      institutionId: 'nonexistent_inst_917',
      roleId: 'role_student',
      permissions: ['document:read_own'],
    }

    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    const createdDocIds: string[] = []
    let certId: string | null = null

    try {
      // 1. Create 3 duplicate-filename unattached documents
      const d1 = await prisma.document.create({
        data: {
          institutionId: student.institutionId,
          ownerUserId: student.userId,
          pathname: `institutions/${student.institutionId}/users/${student.userId}/s917_dup1_${suffix}.jpeg`,
          originalFilename: 'dup.jpeg',
          mimeType: 'image/jpeg',
          sizeBytes: 1024,
        },
      })
      const d2 = await prisma.document.create({
        data: {
          institutionId: student.institutionId,
          ownerUserId: student.userId,
          pathname: `institutions/${student.institutionId}/users/${student.userId}/s917_dup2_${suffix}.jpeg`,
          originalFilename: 'dup.jpeg',
          mimeType: 'image/jpeg',
          sizeBytes: 1024,
        },
      })
      const d3 = await prisma.document.create({
        data: {
          institutionId: student.institutionId,
          ownerUserId: student.userId,
          pathname: `institutions/${student.institutionId}/users/${student.userId}/s917_dup3_${suffix}.jpeg`,
          originalFilename: 'dup.jpeg',
          mimeType: 'image/jpeg',
          sizeBytes: 1024,
          entityType: 'CERTIFICATION',
          entityId: 'stale_deleted_cert_id',
        },
      })
      createdDocIds.push(d1.id, d2.id, d3.id)

      // 2. Cross-tenant delete must be denied (404)
      const crossRes = await deleteSingleDocumentForPrincipal(crossTenantPrincipal, d1.id)
      assert.equal(crossRes.ok, false)
      assert.equal(crossRes.status, 404)

      // 3. Cross-user same-institution student delete must be denied (403)
      if (otherUser) {
        const otherRes = await deleteSingleDocumentForPrincipal(
          {
            userId: otherUser.id,
            institutionId: student.institutionId,
            roleId: 'role_student',
            permissions: ['document:read_own'],
          },
          d1.id,
        )
        assert.equal(otherRes.ok, false)
        assert.equal(otherRes.status, 403)
      }

      // 3b. Reviewer with record:verify ALONE must NEVER be allowed to delete another user's document (403)
      if (otherUser) {
        const reviewerRes = await deleteSingleDocumentForPrincipal(
          {
            userId: otherUser.id,
            institutionId: student.institutionId,
            roleId: 'role_coordinator',
            permissions: ['record:verify', 'document:read_own', 'document:upload'],
          },
          d1.id,
        )
        assert.equal(reviewerRes.ok, false)
        assert.equal(reviewerRes.status, 403)
      }

      // 4. Deleting d1 removes ONLY d1, preserving d2 and d3
      const del1 = await deleteSingleDocumentForPrincipal(ownerPrincipal, d1.id)
      assert.equal(del1.ok, true)
      assert.equal(del1.status, 200)
      assert.equal(
        await prisma.document.findUnique({ where: { institutionId_id: { institutionId: student.institutionId, id: d1.id } } }),
        null,
      )
      assert.ok(
        await prisma.document.findUnique({ where: { institutionId_id: { institutionId: student.institutionId, id: d2.id } } }),
      )

      // 5. Stale entityId (no actual active record) must NOT block deletion
      const del3 = await deleteSingleDocumentForPrincipal(ownerPrincipal, d3.id)
      assert.equal(del3.ok, true)
      assert.equal(del3.status, 200)

      // 6. Attached document must be blocked with 409 and clear reason
      const cert = await prisma.studentCertification.create({
        data: {
          institutionId: student.institutionId,
          studentProfileId: student.id,
          name: `Sprint917 Attached Cert ${suffix}`,
          fileUrl: d2.pathname,
        },
      })
      certId = cert.id
      const blocked = await deleteSingleDocumentForPrincipal(ownerPrincipal, d2.id)
      assert.equal(blocked.ok, false)
      assert.equal(blocked.status, 409)
      assert.match(blocked.error ?? '', /certification/i)

      // 7. After detaching/deleting the certification, d2 deletes cleanly
      await prisma.studentCertification.deleteMany({ where: { institutionId: student.institutionId, id: cert.id } })
      certId = null
      const del2 = await deleteSingleDocumentForPrincipal(ownerPrincipal, d2.id)
      assert.equal(del2.ok, true)
      assert.equal(del2.status, 200)
    } finally {
      if (certId) {
        await prisma.studentCertification.deleteMany({ where: { institutionId: student.institutionId, id: certId } })
      }
      await prisma.document.deleteMany({ where: { institutionId: student.institutionId, id: { in: createdDocIds } } })
      await prisma.$disconnect()
    }
  })
})
