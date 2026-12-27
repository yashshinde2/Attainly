import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/server/db'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { AuthenticationRequiredError } from '@/lib/server/action-guard'
import { AuthorizationError } from '@/lib/server/authorization'
import { ClientError } from '@/lib/server/api-error'
import { resolveDepartmentScope } from '@/lib/server/services/admin-command'
import { isAchievementEvidenceEnabled } from '@/lib/server/achievement-evidence/config'
import { hasAchievementEvidenceSchema } from '@/lib/server/achievement-evidence/schema'
import {
  addAchievementEventPhoto,
  attachOrReplaceAchievementCertificate,
  classifyAchievementEvidenceState,
  detectDuplicateEvidenceWarnings,
  listAchievementEvidenceForRecord,
  removeAchievementEventPhoto,
  updateAchievementEventPhoto,
} from '@/lib/server/achievement-evidence/service'

export const dynamic = 'force-dynamic'

const mutateEvidenceSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('REPLACE_CERTIFICATE'),
    documentId: z.string().trim().min(1).max(120),
    expectedVersion: z.number().int().positive(),
    isResubmission: z.boolean().optional(),
  }),
  z.object({
    action: z.literal('ADD_PHOTO'),
    documentId: z.string().trim().min(1).max(120),
    caption: z.string().trim().max(240).nullable().optional(),
    isCover: z.boolean().optional(),
    expectedVersion: z.number().int().positive().optional(),
  }),
  z.object({
    action: z.literal('REMOVE_PHOTO'),
    evidenceId: z.string().trim().min(1).max(120),
    expectedVersion: z.number().int().positive().optional(),
  }),
  z.object({
    action: z.literal('UPDATE_PHOTO'),
    evidenceId: z.string().trim().min(1).max(120),
    caption: z.string().trim().max(240).nullable().optional(),
    isCover: z.boolean().optional(),
    displayOrder: z.number().int().min(0).max(100).optional(),
    expectedVersion: z.number().int().positive(),
  }),
])

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ achievementId: string }> },
) {
  try {
    const { achievementId } = await context.params
    const principal = await getCurrentPrincipal()

    const ach = await prisma.achievement.findUnique({
      where: {
        institutionId_id: {
          institutionId: principal.institutionId,
          id: achievementId,
        },
      },
      include: {
        studentProfile: {
          select: {
            id: true,
            userId: true,
            departmentId: true,
            enrollmentNumber: true,
            department: { select: { name: true } },
            course: { select: { name: true } },
            user: { select: { firstName: true, lastName: true, email: true } },
          },
        },
      },
    })
    if (!ach) {
      return NextResponse.json({ error: 'Achievement not found.' }, { status: 404 })
    }

    const isOwner = ach.studentProfile.userId === principal.userId
    const isReviewer = principal.permissions.includes('record:verify')
    if (!isOwner && !isReviewer) {
      return NextResponse.json({ error: 'Forbidden.' }, { status: 403 })
    }

    let allowedDepartmentIds: string[] | null = null
    if (!isOwner && isReviewer) {
      allowedDepartmentIds = await resolveDepartmentScope(principal)
      if (
        Array.isArray(allowedDepartmentIds) &&
        (!ach.studentProfile.departmentId ||
          !allowedDepartmentIds.includes(ach.studentProfile.departmentId))
      ) {
        return NextResponse.json({ error: 'Forbidden.' }, { status: 403 })
      }
    }

    const evidence = await listAchievementEvidenceForRecord({
      institutionId: principal.institutionId,
      achievementId: ach.id,
      includeArchived: isReviewer && !isOwner,
    })

    const activeCert = evidence.find(
      (e) => e.evidenceType === 'CERTIFICATE' && !e.archivedAt,
    )
    const evidenceStatus = classifyAchievementEvidenceState({
      sourceEventId: ach.sourceEventId,
      hasActiveCertificate: Boolean(activeCert),
      certificateScanStatus: activeCert?.scanStatus ?? null,
      legacyDocumentUrls: ach.documentUrls,
    })

    const duplicateWarnings = await detectDuplicateEvidenceWarnings({
      principal,
      studentProfileId: ach.studentProfile.id,
      title: ach.title,
      organizer: ach.organizer,
      certificateSha256: activeCert?.sha256 ?? null,
      excludeAchievementId: ach.id,
      isReviewerContext: isReviewer && !isOwner,
      allowedDepartmentIds,
    })

    const auditHistory =
      (await hasAchievementEvidenceSchema())
        ? await prisma.achievementEvidenceAuditLog.findMany({
            where: { institutionId: principal.institutionId, achievementId: ach.id },
            orderBy: { createdAt: 'desc' },
            take: 25,
            select: {
              id: true,
              action: true,
              actorUserId: true,
              metadata: true,
              createdAt: true,
            },
          })
        : []

    return NextResponse.json(
      {
        achievement: {
          id: ach.id,
          title: ach.title,
          category: ach.category,
          categoryCode: ach.categoryCode,
          subcategory: ach.subcategory,
          status: ach.status,
          participationLevel: ach.participationLevel,
          teamType: ach.teamType,
          teamName: ach.teamName,
          result: ach.result,
          organizer: ach.organizer,
          description: ach.description,
          awardedAt: ach.awardedAt ? ach.awardedAt.toISOString() : null,
          version: ach.version,
          verificationStatus: ach.verificationStatus,
          rejectionReason: ach.rejectionReason,
          legacyDocumentUrls: ach.documentUrls,
          studentName: `${ach.studentProfile.user.firstName} ${ach.studentProfile.user.lastName}`.trim(),
          studentEmail: ach.studentProfile.user.email,
          enrollmentNumber: ach.studentProfile.enrollmentNumber,
          departmentName: ach.studentProfile.department?.name ?? null,
          courseName: ach.studentProfile.course?.name ?? null,
        },
        evidenceStatus,
        evidence,
        duplicateWarnings,
        auditHistory: auditHistory.map((a) => ({
          ...a,
          createdAt: a.createdAt.toISOString(),
        })),
      },
      { status: 200, headers: { 'Cache-Control': 'private, no-store' } },
    )
  } catch (err) {
    if (err instanceof AuthenticationRequiredError) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 })
    }
    if (err instanceof AuthorizationError) {
      return NextResponse.json({ error: 'Forbidden.' }, { status: 403 })
    }
    if (err instanceof ClientError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode })
    }
    return NextResponse.json({ error: 'Unable to load achievement evidence.' }, { status: 500 })
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ achievementId: string }> },
) {
  try {
    if (!isAchievementEvidenceEnabled()) {
      return NextResponse.json(
        { error: 'Achievement evidence editing is currently disabled.' },
        { status: 403 },
      )
    }
    const { achievementId } = await context.params
    const principal = await getCurrentPrincipal()
    const body = mutateEvidenceSchema.parse(await request.json())

    if (body.action === 'REPLACE_CERTIFICATE') {
      const res = await attachOrReplaceAchievementCertificate({
        principal,
        achievementId,
        documentId: body.documentId,
        expectedVersion: body.expectedVersion,
        isResubmission: body.isResubmission,
      })
      return NextResponse.json(res, {
        status: 200,
        headers: { 'Cache-Control': 'private, no-store' },
      })
    }

    if (body.action === 'ADD_PHOTO') {
      const res = await addAchievementEventPhoto({
        principal,
        achievementId,
        documentId: body.documentId,
        caption: body.caption,
        isCover: body.isCover,
        expectedVersion: body.expectedVersion,
      })
      return NextResponse.json(res, {
        status: 200,
        headers: { 'Cache-Control': 'private, no-store' },
      })
    }

    if (body.action === 'UPDATE_PHOTO') {
      const res = await updateAchievementEventPhoto({
        principal,
        achievementId,
        evidenceId: body.evidenceId,
        caption: body.caption,
        isCover: body.isCover,
        displayOrder: body.displayOrder,
        expectedVersion: body.expectedVersion,
      })
      return NextResponse.json(res, {
        status: 200,
        headers: { 'Cache-Control': 'private, no-store' },
      })
    }

    const res = await removeAchievementEventPhoto({
      principal,
      achievementId,
      evidenceId: body.evidenceId,
      expectedVersion: body.expectedVersion,
    })
    return NextResponse.json(res, {
      status: 200,
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } catch (err) {
    if (err instanceof AuthenticationRequiredError) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 })
    }
    if (err instanceof AuthorizationError) {
      return NextResponse.json({ error: 'Forbidden.' }, { status: 403 })
    }
    if (err instanceof ClientError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode })
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: 'Invalid evidence mutation payload.' }, { status: 400 })
    }
    return NextResponse.json({ error: 'Unable to update achievement evidence.' }, { status: 500 })
  }
}
