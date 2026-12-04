import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { get } from '@vercel/blob'
import { NextResponse, type NextRequest } from 'next/server'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { resolveLocalBlobPath, VercelBlobDocumentStorage } from '@/lib/server/repositories/blob-document-storage'
import { resolveBlobReadWriteToken } from '@/lib/server/env'
import { canAccessDocument, PrismaDocumentRepository } from '@/lib/server/repositories/document-repository'
import { uploadDocument } from '@/lib/server/services/uploads'
import { findOwnDocumentBySha256 } from '@/lib/server/services/document-intelligence'
import { AuthorizationError } from '@/lib/server/authorization'
import { AuthenticationRequiredError } from '@/lib/server/action-guard'
import { apiErrorResponse } from '@/lib/server/api-error'
import { isDocumentDownloadAllowed } from '@/lib/server/services/malware-scanner'
import { resolveDepartmentScope } from '@/lib/server/services/admin-command'
import { prisma } from '@/lib/server/db'

const storage = new VercelBlobDocumentStorage()
const documentRepository = new PrismaDocumentRepository()

const SAFE_INLINE_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png'])

function extractLegacyOwnerUserId(pathname: string, institutionId: string): string | null {
  const prefix = `institutions/${institutionId}/users/`
  if (!pathname.startsWith(prefix)) return null
  const rest = pathname.slice(prefix.length)
  const slashIdx = rest.indexOf('/')
  if (slashIdx <= 0) return null
  return rest.slice(0, slashIdx)
}

export async function POST(request: NextRequest) {
  try {
    const principal = await getCurrentPrincipal()
    const isProdOrLive = process.env.NODE_ENV === 'production' || process.env.ATTAINLY_ENV === 'production'
    if (
      isProdOrLive &&
      process.env.ATTAINLY_ENABLE_CLAMAV !== 'true' &&
      process.env.ATTAINLY_ALLOW_UNSCANNED_UPLOADS !== 'true'
    ) {
      return NextResponse.json(
        { error: 'Document uploads are disabled in controlled live demo until malware scanning is active.' },
        { status: 503 },
      )
    }
    const formData = await request.formData()
    const file = formData.get('file')
    const allowDuplicate = formData.get('allowDuplicate') === 'true'
    if (!(file instanceof File)) return NextResponse.json({ error: 'Choose a document to upload.' }, { status: 400 })

    // AUD-13: Check duplicate checksum before uploading to storage to avoid orphan blobs
    if (!allowDuplicate) {
      const { createHash } = await import('node:crypto')
      const preBuf = Buffer.from(await file.arrayBuffer())
      const preSha = createHash('sha256').update(preBuf).digest('hex')
      const existing = await findOwnDocumentBySha256({
        institutionId: principal.institutionId,
        ownerUserId: principal.userId,
        sha256: preSha,
      })
      if (existing) {
        return NextResponse.json(
          {
            duplicateDetected: true,
            existingDocument: {
              id: existing.id,
              fileUrl: existing.pathname,
              originalFilename: existing.originalFilename,
              mimeType: existing.mimeType,
              sizeBytes: existing.sizeBytes,
              version: existing.version,
              createdAt: existing.createdAt,
            },
          },
          { status: 200 },
        )
      }
    }

    const uploaded = await uploadDocument({ principal, storage, file })

    const doc = await documentRepository.createDocument({
      institutionId: principal.institutionId,
      ownerUserId: principal.userId,
      pathname: uploaded.fileUrl,
      originalFilename: uploaded.originalFilename,
      mimeType: uploaded.mimeType,
      sizeBytes: uploaded.sizeBytes,
      sha256: uploaded.sha256,
      scanStatus: uploaded.scanStatus,
    })

    return NextResponse.json(
      {
        fileUrl: uploaded.fileUrl,
        documentId: doc.id,
        originalFilename: doc.originalFilename,
        mimeType: doc.mimeType,
        sizeBytes: doc.sizeBytes,
        scanStatus: uploaded.scanStatus,
      },
      { status: 201 },
    )
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: 'Sign in required.' }, { status: 401 })
    if (error instanceof AuthorizationError) return NextResponse.json({ error: 'You do not have permission to upload documents.' }, { status: 403 })
    return apiErrorResponse(error, 'Upload failed.')
  }
}

export async function GET(request: NextRequest) {
  try {
    const principal = await getCurrentPrincipal()
    const idParam = request.nextUrl.searchParams.get('id')
    let pathname = request.nextUrl.searchParams.get('pathname')

    let docRecord = pathname
      ? await documentRepository.findByPathname({
          institutionId: principal.institutionId,
          pathname,
        })
      : null

    if (!pathname && idParam) {
      docRecord = await prisma.document.findUnique({
        where: { institutionId_id: { institutionId: principal.institutionId, id: idParam } },
      })
      pathname = docRecord?.pathname ?? null
    }

    if (!pathname) return NextResponse.json({ error: 'Missing document path.' }, { status: 400 })

    if (!docRecord) {
      return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
    }

    const docInstitutionId = docRecord.institutionId
    const docOwnerUserId = docRecord.ownerUserId

    const allowedDepartmentIds = await resolveDepartmentScope(principal)
    let docDepartmentId: string | null = null
    if (Array.isArray(allowedDepartmentIds)) {
      if (docRecord?.entityType?.startsWith('EVENT') && docRecord.entityId) {
        const evt = await prisma.event.findUnique({
          where: { institutionId_id: { institutionId: docInstitutionId, id: docRecord.entityId } },
          select: { departmentId: true },
        })
        docDepartmentId = evt?.departmentId ?? null
      } else {
        const owner = await prisma.user.findUnique({
          where: { institutionId_id: { institutionId: docInstitutionId, id: docOwnerUserId } },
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
        docInstitutionId,
        docOwnerUserId,
        allowedDepartmentIds,
        docDepartmentId,
      })
    ) {
      return NextResponse.json({ error: 'You do not have permission to access this document.' }, { status: 403 })
    }

    const requireScanned =
      process.env.NODE_ENV === 'production' ||
      process.env.ATTAINLY_ENV === 'production' ||
      process.env.ATTAINLY_REQUIRE_SCANNED_DOWNLOADS === 'true'
    if (!isDocumentDownloadAllowed(docRecord.scanStatus, requireScanned)) {
      return NextResponse.json(
        { error: 'This document is quarantined pending security review and cannot be downloaded.' },
        { status: 403 },
      )
    }

    const blobToken = resolveBlobReadWriteToken()
    if (!blobToken) {
      const localPath = resolveLocalBlobPath(pathname)
      try {
        await stat(localPath)
      } catch {
        return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
      }
      const contentType = docRecord?.mimeType ?? (pathname.endsWith('.png') ? 'image/png' : pathname.endsWith('.jpg') ? 'image/jpeg' : 'application/pdf')
      const requestedInline = request.nextUrl.searchParams.get('disposition') === 'inline'
      const disposition = requestedInline && SAFE_INLINE_TYPES.has(contentType) ? 'inline' : 'attachment'
      const filename = (docRecord?.originalFilename ?? pathname.split('/').pop() ?? 'document').replace(/[\r\n"\\]/g, '')
      const stream = Readable.toWeb(createReadStream(localPath)) as unknown as ReadableStream<Uint8Array>
      return new NextResponse(stream, {
        headers: {
          'Content-Type': contentType,
          'Content-Disposition': `${disposition}; filename="${filename}"`,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      })
    }

    const result = await get(pathname, {
      access: 'private',
      ifNoneMatch: request.headers.get('if-none-match') ?? undefined,
      token: blobToken,
    })
    if (!result) return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
    if (result.statusCode === 304) {
      return new NextResponse(null, {
        status: 304,
        headers: { ETag: result.blob.etag, 'Cache-Control': 'private, no-store' },
      })
    }

    const requestedInline = request.nextUrl.searchParams.get('disposition') === 'inline'
    const disposition = requestedInline && SAFE_INLINE_TYPES.has(result.blob.contentType)
      ? 'inline'
      : 'attachment'

    const filename = (docRecord?.originalFilename ?? pathname.split('/').pop() ?? 'document').replace(/[\r\n"\\]/g, '')
    return new NextResponse(result.stream, {
      headers: {
        'Content-Type': result.blob.contentType,
        'Content-Disposition': `${disposition}; filename="${filename}"`,
        ETag: result.blob.etag,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: 'Sign in required.' }, { status: 401 })
    if (error instanceof AuthorizationError) return NextResponse.json({ error: 'You do not have permission to read this document.' }, { status: 403 })
    return NextResponse.json({ error: 'Could not retrieve document.' }, { status: 500 })
  }
}
