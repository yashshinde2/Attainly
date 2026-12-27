import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { describe, it } from 'node:test'
import { prisma } from '../lib/server/db'
import { saveAchievementDraftService } from '../lib/server/achievement-evidence/service'
import type { AuthenticatedPrincipal } from '../lib/server/authorization'
import { assertSafeDisposablePgTargets } from './helpers/safe-db-guard'

describe('Sprint 7.3.1 — Draft Creation Idempotency & Isolation', () => {
  it('deduplicates repeated and concurrent creates with the same clientDraftId, preserves separate drafts, and enforces owner isolation', async () => {
    const runtimeUrl = process.env.ATTAINLY_PG17_TEST_URL ?? process.env.DATABASE_URL ?? ''
    const adminUrl = process.env.ATTAINLY_PG17_ADMIN_URL ?? process.env.DIRECT_URL ?? ''
    await assertSafeDisposablePgTargets(runtimeUrl, adminUrl)

    // Draft IDs are unique within one institution. A cross-tenant pair
    // can legally create two independent drafts with the same ID.
    const [tenant] = await prisma.studentProfile.groupBy({
      by: ['institutionId'],
      having: { id: { _count: { gte: 2 } } },
      orderBy: { institutionId: 'asc' },
      take: 1,
    })
    assert.ok(tenant, 'Need two students at the same institution in the isolated DB')
    const students = await prisma.studentProfile.findMany({
      where: { institutionId: tenant.institutionId },
      orderBy: { id: 'asc' },
      take: 2,
      select: { id: true, userId: true, institutionId: true },
    })
    assert.ok(students.length >= 2, 'Need at least 2 students in isolated DB')
    const [stuA, stuB] = students

    const principalA: AuthenticatedPrincipal = {
      userId: stuA.userId,
      institutionId: stuA.institutionId,
      roleId: 'role_student',
      permissions: ['achievement:create_own', 'achievement:read_own'],
    }
    const principalB: AuthenticatedPrincipal = {
      userId: stuB.userId,
      institutionId: stuB.institutionId,
      roleId: 'role_student',
      permissions: ['achievement:create_own', 'achievement:read_own'],
    }

    const clientId1 = `draft_${randomUUID().replace(/-/g, '')}`
    const clientId2 = `draft_${randomUUID().replace(/-/g, '')}`
    const createdIds: Array<{ institutionId: string; id: string }> = []

    try {
      // 1. Repeated create (simulates timeout-after-commit retry) returns exact same draft
      const first = await saveAchievementDraftService(principalA, {
        clientDraftId: clientId1,
        title: 'Sprint 7.3.1 Idempotent Draft',
        category: 'TECHNICAL',
      })
      createdIds.push({ institutionId: stuA.institutionId, id: first.id })
      assert.equal(first.id, clientId1)

      const second = await saveAchievementDraftService(principalA, {
        clientDraftId: clientId1,
        title: 'Sprint 7.3.1 Idempotent Draft',
        category: 'TECHNICAL',
      })
      assert.equal(second.id, first.id)

      // 2. Concurrent create burst with same clientDraftId produces exactly 1 row
      const burst = await Promise.all([
        saveAchievementDraftService(principalA, {
          clientDraftId: clientId2,
          title: 'Sprint 7.3.1 Concurrent Draft',
          category: 'TECHNICAL',
        }),
        saveAchievementDraftService(principalA, {
          clientDraftId: clientId2,
          title: 'Sprint 7.3.1 Concurrent Draft',
          category: 'TECHNICAL',
        }),
      ])
      createdIds.push({ institutionId: stuA.institutionId, id: clientId2 })
      assert.equal(burst[0].id, clientId2)
      assert.equal(burst[1].id, clientId2)

      // 3. Separate logical operations create 2 distinct rows
      const count = await prisma.achievementDraft.count({
        where: {
          institutionId: stuA.institutionId,
          id: { in: [clientId1, clientId2] },
        },
      })
      assert.equal(count, 2)

      // 4. Another student cannot reuse Student A's clientDraftId (409 conflict)
      await assert.rejects(
        () =>
          saveAchievementDraftService(principalB, {
            clientDraftId: clientId1,
            title: 'Collision Attempt',
            category: 'TECHNICAL',
          }),
        (err: unknown) =>
          typeof err === 'object' && err !== null && 'statusCode' in err && (err as { statusCode: number }).statusCode === 409,
      )
    } finally {
      for (const row of createdIds) {
        await prisma.achievementDraft.deleteMany({
          where: { institutionId: row.institutionId, id: row.id },
        })
      }
      await prisma.$disconnect()
    }
  })
})
