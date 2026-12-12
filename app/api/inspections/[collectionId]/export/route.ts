import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { NextResponse } from 'next/server'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { apiErrorResponse } from '@/lib/server/api-error'
import { generateInspectionZipFile } from '@/lib/server/services/inspection'
import { enqueueInspectionExportJob, preflightInspectionExport } from '@/lib/server/services/export-jobs'

export async function GET(
  request: Request,
  context: { params: Promise<{ collectionId: string }> },
) {
  try {
    const principal = await getCurrentPrincipal()
    const { collectionId } = await context.params
    const forceAsync = new URL(request.url).searchParams.get('async') === '1'
    const preflight = await preflightInspectionExport(principal, collectionId)

    if (forceAsync || preflight.requiresBackground) {
      const job = await enqueueInspectionExportJob(principal, collectionId)
      return NextResponse.json(
        {
          queued: true,
          reason: preflight.reason ?? 'Background export requested.',
          job,
        },
        { status: 202, headers: { 'Cache-Control': 'no-store' } },
      )
    }

    const { filename, archive } = await generateInspectionZipFile(principal, collectionId)

    const download = createReadStream(archive.filePath, { signal: request.signal })
    download.once('close', () => { void archive.cleanup().catch(console.error) })
    return new NextResponse(Readable.toWeb(download) as ReadableStream<Uint8Array>, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (error) {
    return apiErrorResponse(error, 'Failed to generate inspection package.')
  }
}
