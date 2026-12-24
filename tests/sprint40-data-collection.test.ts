import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from 'pg'
import { prisma } from '../lib/server/db'
import {
  isFieldVisible,
  validateDynamicAnswers,
  type RequestDefinition,
} from '../lib/data-collection/dynamic-fields'
import {
  completeMyDataRequest,
  createDataCollectionRequests,
  exportAdminDataRequestsCsv,
  getAdminDataRequestTrackingSummary,
  reviewDataCollectionRequest,
} from '../lib/server/services/data-requests'

test('Sprint 4.0 dynamic fields: validates all 10 field types, URL safety, and conditional visibility', () => {
  const def: RequestDefinition = {
    version: 1,
    fields: [
      { key: 'title', label: 'Title', type: 'SHORT_TEXT', required: true, maxLength: 60 },
      { key: 'summary', label: 'Summary', type: 'LONG_TEXT', required: false },
      { key: 'score', label: 'Score', type: 'NUMBER', required: true, min: 0, max: 100 },
      { key: 'eventDate', label: 'Event Date', type: 'DATE', required: true },
      { key: 'level', label: 'Level', type: 'SINGLE_SELECT', required: true, options: ['College', 'National'] },
      { key: 'tags', label: 'Tags', type: 'MULTI_SELECT', required: false, options: ['AI', 'Cloud', 'Web'] },
      { key: 'hasAward', label: 'Won Award', type: 'BOOLEAN', required: true },
      {
        key: 'awardUrl',
        label: 'Award Proof URL',
        type: 'URL',
        required: true,
        visibleWhen: { fieldKey: 'hasAward', operator: 'eq', value: true },
      },
      { key: 'docId', label: 'Document', type: 'DOCUMENT', required: false },
      { key: 'achId', label: 'Achievement', type: 'PORTFOLIO_RECORD', required: false },
    ],
  }

  // Hidden conditional required field (hasAward=false) passes without awardUrl
  const okHidden = validateDynamicAnswers(def, {
    title: 'Hackathon Participation',
    score: '85',
    eventDate: '2026-10-15',
    level: 'National',
    tags: ['AI'],
    hasAward: false,
  })
  assert.equal(okHidden.ok, true)
  assert.equal(okHidden.sanitizedAnswers.score, 85)
  assert.equal(okHidden.sanitizedAnswers.awardUrl, undefined)

  // Visible conditional required field rejects missing or javascript: URL
  assert.equal(isFieldVisible(def.fields[7], { hasAward: true }), true)
  const badUrl = validateDynamicAnswers(def, {
    title: 'Hackathon Winner',
    score: 120,
    eventDate: 'not-a-date',
    level: 'Global',
    hasAward: true,
    awardUrl: 'javascript:alert(1)',
  })
  assert.equal(badUrl.ok, false)
  assert.ok(badUrl.errors.score)
  assert.ok(badUrl.errors.eventDate)
  assert.ok(badUrl.errors.level)
  assert.ok(badUrl.errors.awardUrl)
})

const ADMIN_URL = process.env.ATTAINLY_PG17_ADMIN_URL
test(
  'Sprint 4.0 PG17 end-to-end: create, block forged record ref, submit own record, tracking summary, review, CSV export',
  { skip: !ADMIN_URL ? 'ATTAINLY_PG17_ADMIN_URL not set' : false },
  async () => {
    const inst = await prisma.institution.findFirst({
      where: { slug: 'dypsem-kolhapur-demo' },
      select: { id: true },
    })
    assert.ok(inst)

    const students = await prisma.studentProfile.findMany({
      where: {
        institutionId: inst.id,
        achievements: { some: {} },
      },
      select: {
        userId: true,
        departmentId: true,
        achievements: { select: { id: true }, take: 1 },
      },
      take: 2,
    })
    if (students.length < 2) return

    const [s1, s2] = students
    const adminPrincipal = {
      userId: 's40_admin',
      institutionId: inst.id,
      email: 's40@example.test',
      name: 'Admin',
      roleKey: 'INSTITUTION_ADMIN' as const,
      permissions: ['institution:manage', 'user:manage', 'report:view', 'record:verify'] as const,
      sessionId: 's40_sess',
      mustChangePassword: false,
      isActive: true,
    }
    const studentPrincipal = {
      userId: s1.userId,
      institutionId: inst.id,
      email: 's1@example.test',
      name: 'Student 1',
      roleKey: 'STUDENT' as const,
      permissions: [] as const,
      sessionId: 's40_s1',
      mustChangePassword: false,
      isActive: true,
    }

    const title = `Sprint 4.0 E2E Request ${Date.now()}`
    let createdId = ''
    try {
      const created = await createDataCollectionRequests(adminPrincipal as never, {
        title,
        targetType: 'ACHIEVEMENT',
        targetUserIds: [s1.userId],
        departmentId: s1.departmentId,
        requireEvidence: true,
      })
      assert.equal(created.createdCount, 1)

      const row = await prisma.dataCollectionRequest.findFirst({
        where: { institutionId: inst.id, title, targetUserId: s1.userId },
      })
      assert.ok(row)
      createdId = row.id

      // Forged reference to another student's achievement MUST be denied
      await assert.rejects(
        () =>
          completeMyDataRequest(studentPrincipal as never, {
            requestId: createdId,
            linkedEntityType: 'ACHIEVEMENT',
            linkedEntityId: s2.achievements[0].id,
            responseNote: 'Trying forged ref',
          }),
        /does not belong/i,
      )

      // Own achievement reference succeeds -> SUBMITTED
      const submitted = await completeMyDataRequest(studentPrincipal as never, {
        requestId: createdId,
        linkedEntityType: 'ACHIEVEMENT',
        linkedEntityId: s1.achievements[0].id,
        responseNote: '=SUM(1,2) verified submission',
      })
      assert.equal(submitted.status, 'SUBMITTED')

      const beforeReview = await getAdminDataRequestTrackingSummary(adminPrincipal as never)
      assert.ok(beforeReview.submittedCount >= 1)

      const verified = await reviewDataCollectionRequest(adminPrincipal as never, {
        requestId: createdId,
        status: 'COMPLETED',
      })
      assert.equal(verified.status, 'COMPLETED')

      const csv = await exportAdminDataRequestsCsv(adminPrincipal as never)
      assert.ok(csv.includes(title))
      assert.ok(csv.includes("'=SUM(1,2)"), 'Expected CSV formula-injection escaping')
    } finally {
      if (createdId && ADMIN_URL) {
        const adminClient = new Client({ connectionString: ADMIN_URL })
        await adminClient.connect()
        try {
          await adminClient.query(
            'DELETE FROM "DataCollectionRequest" WHERE institution_id = $1 AND id = $2',
            [inst.id, createdId],
          )
        } finally {
          await adminClient.end()
        }
      }
    }
  },
)
