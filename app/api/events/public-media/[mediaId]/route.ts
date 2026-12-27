import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { get } from '@vercel/blob'
import { NextResponse, type NextRequest } from 'next/server'
import { prisma } from '@/lib/server/db'
import { resolveLocalBlobPath } from '@/lib/server/repositories/blob-document-storage'
import { resolveBlobReadWriteToken } from '@/lib/server/env'
import { getInstitutionSharingPolicy } from '@/lib/server/public-verification/policy-service'
import { evaluatePublicSharingPolicy } from '@/lib/public-verification/policy'
import { PUBLIC_EVENT_RECORD_TYPES } from '@/lib/public-verification/event-sharing'

export const dynamic = 'force-dynamic'

const NO_STORE = {
  'Cache-Control': 'private, no-store, no-cache, must-revalidate',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
}

/**
 * Revocable public event media endpoint.
 * Rechecks media approval status, event status, and live institutional policy on EVERY request.
 */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ mediaId: string }> },
) {
  try {
    const { mediaId } = await context.params
    const media = await prisma.eventPublicMedia.findFirst({
      where: { id: mediaId, approvalStatus: 'APPROVED' },
      select: { institutionId: true, eventId: true, mediaUrl: true, documentId: true },
    })
    if (!media) {
      return NextResponse.json({ error: 'Media unavailable.' }, { status: 404, headers: NO_STORE })
    }

    const [policy, event] = await Promise.all([
      getInstitutionSharingPolicy(media.institutionId),
      prisma.event.findFirst({
        where: { institutionId: media.institutionId, id: media.eventId },
        select: { status: true },
      }),
    ])
    if (!event || event.status === 'DRAFT') {
      return NextResponse.json({ error: 'Media unavailable.' }, { status: 404, headers: NO_STORE })
    }
    if (policy.emergencySuspended || !policy.futureControls.approvedEventPhotos) {
      return NextResponse.json({ error: 'Public event media is currently disabled.' }, { status: 403, headers: NO_STORE })
    }

    // Require an active, non-expired, non-revoked public event publication whose category is enabled.
    const now = new Date()
    const activeLinks = await prisma.publicVerification.findMany({
      where: {
        institutionId: media.institutionId,
        recordId: media.eventId,
        recordType: { in: [...PUBLIC_EVENT_RECORD_TYPES] },
        status: 'ACTIVE',
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      select: { recordType: true },
    })
    const hasAllowedActiveLink = activeLinks.some(
      (link) => evaluatePublicSharingPolicy(policy, link.recordType).allowed,
    )
    if (!hasAllowedActiveLink) {
      return NextResponse.json({ error: 'Media unavailable.' }, { status: 403, headers: NO_STORE })
    }

    // If backed by a Document record, stream bytes securely from storage without exposing storage URLs.
    if (media.documentId) {
      const doc = await prisma.document.findFirst({
        where: { institutionId: media.institutionId, id: media.documentId },
        select: { pathname: true, mimeType: true },
      })
      if (!doc || !doc.mimeType.startsWith('image/')) {
        return NextResponse.json({ error: 'Media unavailable.' }, { status: 404, headers: NO_STORE })
      }
      const localPath = resolveLocalBlobPath(doc.pathname)
      if (localPath) {
        const st = await stat(localPath).catch(() => null)
        if (!st || !st.isFile()) {
          return NextResponse.json({ error: 'Media unavailable.' }, { status: 404, headers: NO_STORE })
        }
        const stream = Readable.toWeb(createReadStream(localPath)) as ReadableStream
        return new NextResponse(stream, {
          status: 200,
          headers: { ...NO_STORE, 'Content-Type': doc.mimeType, 'Content-Length': String(st.size) },
        })
      }
      const token = resolveBlobReadWriteToken()
      if (!token) {
        return NextResponse.json({ error: 'Media storage unavailable.' }, { status: 503, headers: NO_STORE })
      }
      const blob = await get(doc.pathname, { access: 'private', token })
      if (!blob || blob.statusCode !== 200) {
        return NextResponse.json({ error: 'Media unavailable.' }, { status: 404, headers: NO_STORE })
      }
      return new NextResponse(blob.stream, {
        status: 200,
        headers: { ...NO_STORE, 'Content-Type': doc.mimeType },
      })
    }

    if (media.mediaUrl.startsWith('/') || media.mediaUrl.startsWith('https://')) {
      return NextResponse.redirect(media.mediaUrl, { status: 307, headers: NO_STORE })
    }
    return NextResponse.json({ error: 'Media unavailable.' }, { status: 404, headers: NO_STORE })
  } catch {
    return NextResponse.json({ error: 'Media unavailable.' }, { status: 500, headers: NO_STORE })
  }
}
