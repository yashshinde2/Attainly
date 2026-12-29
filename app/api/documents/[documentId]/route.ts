import { NextResponse, type NextRequest } from 'next/server'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { AuthenticationRequiredError } from '@/lib/server/action-guard'
import { AuthorizationError } from '@/lib/server/authorization'
import { prisma } from '@/lib/server/db'
import { canAccessDocument } from '@/lib/server/repositories/document-repository'
import { VercelBlobDocumentStorage } from '@/lib/server/repositories/blob-document-storage'
import { resolveDepartmentScope } from '@/lib/server/services/admin-command'

export const dynamic = 'force-dynamic'

const storage = new VercelBlobDocumentStorage()

function jsonContainsDocumentRef(raw: unknown, docId: string, pathname: string): boolean {
  if (!raw) return false
  const text = typeof raw === 'string' ? raw : JSON.stringify(raw)
  return text.includes(docId) || text.includes(pathname)
}

async function findActiveReferenceReason(input: {
  institutionId: string
  documentId: string
  pathname: string
  entityId: string | null
}): Promise<string | null> {
  const { institutionId, documentId, pathname, entityId } = input

  if (entityId) {
    return 'This document is linked to an existing record. Replace or remove it on that record first.'
  }

  const [
    childVersion,
    achEvidence,
    eventMedia,
    stuCert,
    stuAch,
    stuIntern,
    stuProject,
    facCert,
    facPaper,
    facPatent,
    facFdp,
    facContrib,
    drafts,
  ] = await Promise.all([
    prisma.document.findFirst({
      where: { institutionId, parentDocumentId: documentId },
      select: { id: true },
    }),
    prisma.achievementEvidence.findFirst({
      where: { institutionId, documentId },
      select: { id: true },
    }),
    prisma.eventPublicMedia.findFirst({
      where: { institutionId, OR: [{ documentId }, { mediaUrl: pathname }] },
      select: { id: true },
    }),
    prisma.studentCertification.findFirst({
      where: { institutionId, fileUrl: pathname },
      select: { id: true },
    }),
    prisma.achievement.findFirst({
      where: { institutionId, documentUrls: { has: pathname } },
      select: { id: true },
    }),
    prisma.studentInternship.findFirst({
      where: { institutionId, evidenceUrl: pathname },
      select: { id: true },
    }),
    prisma.studentProject.findFirst({
      where: { institutionId, evidenceUrl: pathname },
      select: { id: true },
    }),
    prisma.facultyCertification.findFirst({
      where: { institutionId, fileUrl: pathname },
      select: { id: true },
    }),
    prisma.facultyResearchPaper.findFirst({
      where: { institutionId, fileUrl: pathname },
      select: { id: true },
    }),
    prisma.facultyPatent.findFirst({
      where: { institutionId, fileUrl: pathname },
      select: { id: true },
    }),
    prisma.facultyDevelopmentProgram.findFirst({
      where: { institutionId, documentUrl: pathname },
      select: { id: true },
    }),
    prisma.facultyContribution.findFirst({
      where: { institutionId, documentUrl: pathname },
      select: { id: true },
    }),
    prisma.achievementDraft.findMany({
      where: { institutionId, workflowState: 'DRAFT' },
      select: {
        id: true,
        primaryCertificateDocumentId: true,
        eventPhotosJson: true,
        supportingDocsJson: true,
      },
      take: 200,
    }),
  ])

  if (childVersion) return 'This document has newer replacement versions linked to it and cannot be deleted.'
  if (achEvidence) return 'This document is attached as achievement evidence and cannot be deleted.'
  if (eventMedia) return 'This document is linked to event media and cannot be deleted.'
  if (stuCert || facCert) return 'This document is attached to a certification record and cannot be deleted.'
  if (stuAch) return 'This document is attached to an achievement record and cannot be deleted.'
  if (stuIntern) return 'This document is attached to an internship record and cannot be deleted.'
  if (stuProject) return 'This document is attached to a project record and cannot be deleted.'
  if (facPaper) return 'This document is attached to a research paper and cannot be deleted.'
  if (facPatent) return 'This document is attached to a patent record and cannot be deleted.'
  if (facFdp) return 'This document is attached to a faculty development record and cannot be deleted.'
  if (facContrib) return 'This document is attached to a faculty contribution record and cannot be deleted.'

  const usedInDraft = drafts.some(
    (d) =>
      d.primaryCertificateDocumentId === documentId ||
      jsonContainsDocumentRef(d.eventPhotosJson, documentId, pathname) ||
      jsonContainsDocumentRef(d.supportingDocsJson, documentId, pathname),
  )
  if (usedInDraft) return 'This document is currently used in a saved achievement draft. Remove it from the draft first.'

  return null
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ documentId: string }> },
) {
  try {
    const principal = await getCurrentPrincipal()
    const { documentId } = await context.params
    if (!documentId?.trim()) {
      return NextResponse.json({ error: 'Missing document ID.' }, { status: 400 })
    }

    const docRecord = await prisma.document.findUnique({
      where: {
        institutionId_id: {
          institutionId: principal.institutionId,
          id: documentId,
        },
      },
    })

    if (!docRecord) {
      return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
    }

    const allowedDepartmentIds = await resolveDepartmentScope(principal)
    let docDepartmentId: string | null = null
    if (Array.isArray(allowedDepartmentIds)) {
      if (docRecord.entityType?.startsWith('EVENT') && docRecord.entityId) {
        const evt = await prisma.event.findUnique({
          where: { institutionId_id: { institutionId: docRecord.institutionId, id: docRecord.entityId } },
          select: { departmentId: true },
        })
        docDepartmentId = evt?.departmentId ?? null
      } else {
        const owner = await prisma.user.findUnique({
          where: { institutionId_id: { institutionId: docRecord.institutionId, id: docRecord.ownerUserId } },
          select: {
            student: { select: { departmentId: true } },
            faculty: { select: { departmentId: true } },
          },
        })
        docDepartmentId = owner?.student?.departmentId ?? owner?.faculty?.departmentId ?? null
      }
    }

    if (
      !canAccessDocument({
        principal,
        docInstitutionId: docRecord.institutionId,
        docOwnerUserId: docRecord.ownerUserId,
        allowedDepartmentIds,
        docDepartmentId,
      })
    ) {
      return NextResponse.json({ error: 'You do not have permission to delete this document.' }, { status: 403 })
    }

    const blockedReason = await findActiveReferenceReason({
      institutionId: principal.institutionId,
      documentId: docRecord.id,
      pathname: docRecord.pathname,
      entityId: docRecord.entityId,
    })
    if (blockedReason) {
      return NextResponse.json({ error: blockedReason }, { status: 409 })
    }

    const deleted = await prisma.document.deleteMany({
      where: {
        institutionId: principal.institutionId,
        id: docRecord.id,
        ownerUserId: docRecord.ownerUserId,
      },
    })

    if (deleted.count !== 1) {
      return NextResponse.json({ error: 'Document could not be deleted or was already removed.' }, { status: 409 })
    }

    // Delete underlying blob bytes only after the DB row deletion succeeds
    let blobWarning: string | undefined
    try {
      await storage.delete(docRecord.pathname)
    } catch {
      blobWarning = 'Document record removed, but storage cleanup will complete later.'
    }

    return NextResponse.json(
      { deleted: true, documentId: docRecord.id, warning: blobWarning },
      { status: 200 },
    )
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) {
      return NextResponse.json({ error: 'Sign in required.' }, { status: 401 })
    }
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: 'You do not have permission to delete this document.' }, { status: 403 })
    }
    return NextResponse.json({ error: 'Unable to delete document.' }, { status: 500 })
  }
}
