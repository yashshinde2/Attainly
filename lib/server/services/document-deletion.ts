import 'server-only'
import { prisma } from '@/lib/server/db'
import type { AuthenticatedPrincipal } from '@/lib/server/authorization'
import { canDeleteDocument } from '@/lib/server/repositories/document-repository'
import { VercelBlobDocumentStorage } from '@/lib/server/repositories/blob-document-storage'
import { resolveDepartmentScope } from '@/lib/server/services/admin-command'

const storage = new VercelBlobDocumentStorage()

function jsonContainsDocumentRef(raw: unknown, docId: string, pathname: string): boolean {
  if (!raw) return false
  const text = typeof raw === 'string' ? raw : JSON.stringify(raw)
  return text.includes(docId) || text.includes(pathname)
}

export interface DocumentDeleteResult {
  documentId: string
  originalFilename: string
  ok: boolean
  status: number
  error?: string
  linkedRecord?: string
  warning?: string
}

export async function findActiveDocumentReference(input: {
  institutionId: string
  documentId: string
  pathname: string
}): Promise<{ reason: string; linkedRecord: string } | null> {
  const { institutionId, documentId, pathname } = input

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

  if (childVersion) {
    return { reason: 'This document has newer replacement versions linked to it and cannot be deleted.', linkedRecord: 'Document version history' }
  }
  if (achEvidence) {
    return { reason: 'This document is attached as achievement evidence. Remove or replace the attachment before deleting it.', linkedRecord: 'Achievement evidence' }
  }
  if (eventMedia) {
    return { reason: 'This document is linked to event media. Remove it from the event before deleting it.', linkedRecord: 'Event media' }
  }
  if (stuCert || facCert) {
    return { reason: 'This document is attached to a certification. Remove or replace the attachment before deleting it.', linkedRecord: 'Certification' }
  }
  if (stuAch) {
    return { reason: 'This document is attached to an achievement. Remove or replace the attachment before deleting it.', linkedRecord: 'Achievement' }
  }
  if (stuIntern) {
    return { reason: 'This document is attached to an internship. Remove or replace the attachment before deleting it.', linkedRecord: 'Internship' }
  }
  if (stuProject) {
    return { reason: 'This document is attached to a project. Remove or replace the attachment before deleting it.', linkedRecord: 'Project' }
  }
  if (facPaper) {
    return { reason: 'This document is attached to a research publication. Remove or replace the attachment before deleting it.', linkedRecord: 'Research publication' }
  }
  if (facPatent) {
    return { reason: 'This document is attached to a patent. Remove or replace the attachment before deleting it.', linkedRecord: 'Patent' }
  }
  if (facFdp) {
    return { reason: 'This document is attached to a faculty development program. Remove or replace the attachment before deleting it.', linkedRecord: 'Faculty development program' }
  }
  if (facContrib) {
    return { reason: 'This document is attached to a faculty contribution. Remove or replace the attachment before deleting it.', linkedRecord: 'Faculty contribution' }
  }

  const usedInDraft = drafts.some(
    (d) =>
      d.primaryCertificateDocumentId === documentId ||
      jsonContainsDocumentRef(d.eventPhotosJson, documentId, pathname) ||
      jsonContainsDocumentRef(d.supportingDocsJson, documentId, pathname),
  )
  if (usedInDraft) {
    return { reason: 'This document is used in a saved achievement draft. Remove it from the draft before deleting it.', linkedRecord: 'Achievement draft' }
  }

  return null
}

function classifyDeleteError(error: unknown): { status: number; message: string } {
  const err = error as { code?: string; message?: string; name?: string } | null
  const code = err?.code ?? ''
  const msg = err?.message ?? ''
  console.error('[documents.delete]', { name: err?.name ?? 'Error', code })

  if (code === '42501' || /permission denied for table/i.test(msg)) {
    return {
      status: 500,
      message: 'Document deletion is pending a required database permission update (DELETE on Document).',
    }
  }
  if (code === 'P2003' || code === '23503') {
    return {
      status: 409,
      message: 'This document is still referenced by another record and cannot be deleted.',
    }
  }
  return { status: 500, message: 'Unable to delete document.' }
}

export async function deleteSingleDocumentForPrincipal(
  principal: AuthenticatedPrincipal,
  documentId: string,
): Promise<DocumentDeleteResult> {
  const docRecord = await prisma.document.findUnique({
    where: {
      institutionId_id: {
        institutionId: principal.institutionId,
        id: documentId,
      },
    },
  })

  if (!docRecord) {
    return { documentId, originalFilename: '', ok: false, status: 404, error: 'Document not found.' }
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
    !canDeleteDocument({
      principal,
      docInstitutionId: docRecord.institutionId,
      docOwnerUserId: docRecord.ownerUserId,
      allowedDepartmentIds,
      docDepartmentId,
    })
  ) {
    return {
      documentId,
      originalFilename: docRecord.originalFilename,
      ok: false,
      status: 403,
      error: 'You do not have permission to delete this document.',
    }
  }

  // Note: intentionally ignores stale docRecord.entityId when no active record references the document
  const ref = await findActiveDocumentReference({
    institutionId: principal.institutionId,
    documentId: docRecord.id,
    pathname: docRecord.pathname,
  })
  if (ref) {
    return {
      documentId,
      originalFilename: docRecord.originalFilename,
      ok: false,
      status: 409,
      error: ref.reason,
      linkedRecord: ref.linkedRecord,
    }
  }

  try {
    const deleted = await prisma.document.deleteMany({
      where: {
        institutionId: principal.institutionId,
        id: docRecord.id,
        ownerUserId: docRecord.ownerUserId,
      },
    })
    if (deleted.count !== 1) {
      return {
        documentId,
        originalFilename: docRecord.originalFilename,
        ok: false,
        status: 409,
        error: 'Document was already deleted or changed.',
      }
    }
  } catch (error) {
    const classified = classifyDeleteError(error)
    return {
      documentId,
      originalFilename: docRecord.originalFilename,
      ok: false,
      status: classified.status,
      error: classified.message,
    }
  }

  // Only remove underlying Blob bytes if no other Document row shares the pathname
  let warning: string | undefined
  try {
    const otherRef = await prisma.document.findFirst({
      where: { institutionId: principal.institutionId, pathname: docRecord.pathname },
      select: { id: true },
    })
    if (!otherRef) {
      await storage.delete(docRecord.pathname)
    }
  } catch (err) {
    console.error('[documents.delete.blob]', { name: err instanceof Error ? err.name : 'Error' })
    warning = 'Document record removed, but storage cleanup encountered an error.'
  }

  return {
    documentId: docRecord.id,
    originalFilename: docRecord.originalFilename,
    ok: true,
    status: 200,
    warning,
  }
}
