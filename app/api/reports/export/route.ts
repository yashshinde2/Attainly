import { createReadStream, createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { finished } from 'node:stream/promises'
import { NextResponse } from 'next/server'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { AuthenticationRequiredError } from '@/lib/server/action-guard'
import { AuthorizationError, requirePermission } from '@/lib/server/authorization'
import { getReportSnapshotPayload, runStudioReport } from '@/lib/server/services/report-studio'
import { writeNativeXlsx } from '@/lib/server/xlsx-export'
import type { ReportEntityType } from '@/lib/reporting-registry'
import type { ReportFilterValues, ReportTableResult } from '@/lib/report-types'
import { ClientError } from '@/lib/server/api-error'

export async function POST(request: Request) {
  let directory: string | undefined
  try {
    const principal = await getCurrentPrincipal()
    requirePermission(principal, 'report:view')

    const body = (request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')
      ? JSON.parse(String((await request.formData()).get('report')))
      : await request.json()) as {
      snapshotId?: string
      entityType?: ReportEntityType
      filters?: ReportFilterValues
    }

    const outputDirectory = await mkdtemp(join(tmpdir(), 'attainly-xlsx-'))
    directory = outputDirectory
    const path = join(outputDirectory, 'report.xlsx')
    const output = createWriteStream(path, { signal: request.signal })
    const outputDone = finished(output, { cleanup: true })
    // Keep cleanup attached even if the report query fails before the stream finishes.
    void outputDone.catch(() => {})
    let report: ReportTableResult
    try {
      if (body.snapshotId) {
        // A04: Immutable snapshot export path — ALWAYS read stored payload server-side,
        // never regenerate from live tables and never trust client-supplied rows.
        const snap = await getReportSnapshotPayload(principal, String(body.snapshotId))
        if (!snap) {
          throw new ClientError('Report snapshot not found or outside your authorized scope.', 404)
        }
        const stored = snap.payload as unknown as ReportTableResult & { isPackageSnapshot?: boolean }
        if (!stored || typeof stored !== 'object' || stored.isPackageSnapshot || !Array.isArray(stored.columns) || !Array.isArray(stored.rows)) {
          throw new ClientError('This snapshot does not contain a tabular report payload for Excel export.', 400)
        }
        report = await writeNativeXlsx(output, async (writeBatch) => {
          for (let i = 0; i < stored.rows.length; i += 500) {
            await writeBatch(stored.columns, stored.rows.slice(i, i + 500))
          }
          // A02: Return rows: [] because all stored rows were already streamed via writeBatch above;
          // writeNativeXlsx calls writeBatch(result.columns, result.rows) once more after loadReport.
          return {
            ...stored,
            rows: [],
            totalRows: stored.totalRows ?? stored.rows.length,
          }
        })
      } else {
        if (!body.entityType) {
          throw new ClientError('Report type is required.', 400)
        }
        report = await writeNativeXlsx(output, (writeBatch) => runStudioReport(
          principal, body.entityType!, { ...(body.filters ?? {}), exportAll: true }, writeBatch,
        ))
      }
      await outputDone
    } finally {
      output.destroy()
      await outputDone.catch(() => {})
    }

    const filename = body.snapshotId
      ? `attainly-snapshot-${report.entityType.toLowerCase()}.xlsx`
      : `attainly-${report.entityType.toLowerCase()}.xlsx`
    const download = createReadStream(path, { signal: request.signal })
    download.once('close', () => {
      void rm(outputDirectory, { recursive: true, force: true }).catch(console.error)
    })
    directory = undefined
    return new NextResponse(Readable.toWeb(download) as ReadableStream<Uint8Array>, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
        ...(report.truncated ? { 'X-Attainly-Export-Truncated': 'true' } : {}),
      },
    })
  } catch (error) {
    if (directory) await rm(directory, { recursive: true, force: true }).catch(console.error)
    if (error instanceof AuthenticationRequiredError) {
      return NextResponse.json({ error: 'Sign in required.' }, { status: 401 })
    }
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: error.message }, { status: 403 })
    }
    return NextResponse.json({ error: 'XLSX export failed.' }, { status: 400 })
  }
}
