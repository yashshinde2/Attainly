import 'server-only'
import { Transform, Writable } from 'node:stream'
import { once } from 'node:events'
import ExcelJS from 'exceljs'
import type { ReportTableResult } from '@/lib/report-types'

type BatchWriter = (columns: ReportTableResult['columns'], rows: ReportTableResult['rows']) => Promise<void>

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) while preserving real
 * numeric and boolean values so calculations and sorting remain intact in Excel.
 */
export function sanitizeSpreadsheetCell(value: unknown): string | number | boolean {
  if (value === null || value === undefined) return ''
  if (typeof value === 'number') return Number.isFinite(value) ? value : ''
  if (typeof value === 'boolean') return value
  const str = String(value)
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`
  }
  return str
}

function styleDarkHeaderRow(row: ExcelJS.Row) {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  row.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1E293B' },
  }
  row.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true }
  row.height = 24
}

export async function writeNativeXlsx(
  stream: Writable,
  loadReport: (writeBatch: BatchWriter) => Promise<ReportTableResult>,
) {
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream, useStyles: true })
  // ExcelJS uses a worksheet stream that does not propagate ZIP backpressure.
  const writer = workbook as typeof workbook & {
    zip: { append(source: Transform, options: { name: string }): void }
    _openStream(name: string): Transform
  }
  writer._openStream = (name) => {
    const sheet = new Transform({
      writableObjectMode: true,
      transform(chunk: string | Buffer | { toBuffer(): Buffer }, _encoding, callback) {
        callback(null, typeof chunk === 'string' || Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk.toBuffer()))
      },
    })
    // ExcelJS WorksheetWriter shares a single module-level mutable `xmlBuffer` (StringBuf)
    // and calls `stream.write(xmlBuffer)` followed immediately by `xmlBuffer.reset()`.
    // Snapshot to an immutable Buffer SYNCHRONOUSLY inside `write()` BEFORE Node queues it,
    // preventing later writes (e.g. `</worksheet>`) from overwriting earlier ones (`</sheetData>`).
    const origWrite = sheet.write.bind(sheet)
    sheet.write = ((chunk: unknown, encoding?: unknown, cb?: unknown) => {
      const snapshot =
        chunk && typeof chunk === 'object' && 'toBuffer' in chunk && typeof (chunk as { toBuffer: () => Buffer }).toBuffer === 'function'
          ? Buffer.from((chunk as { toBuffer: () => Buffer }).toBuffer())
          : Buffer.isBuffer(chunk)
            ? Buffer.from(chunk)
            : chunk
      return origWrite(snapshot as string | Buffer, encoding as BufferEncoding, cb as (error?: Error | null) => void)
    }) as typeof sheet.write
    writer.zip.append(sheet, { name })
    sheet.on('error', () => {})
    sheet.on('finish', () => sheet.emit('zipped'))
    return sheet
  }
  // Wake up a producer waiting on a worksheet if the file sink fails or is cancelled.
  stream.once('error', (error) => {
    const worksheetStream = (sheet as { stream: Transform } | undefined)?.stream
    worksheetStream?.destroy(error)
  })
  let sheet: ReturnType<typeof workbook.addWorksheet> | undefined
  let rowCount = 0

  const writeBatch: BatchWriter = async (columns, rows) => {
    if (stream.destroyed) throw stream.errored ?? new Error('Export output closed')
    if (!sheet) {
      sheet = workbook.addWorksheet('Report Data', {
        views: [{ state: 'frozen', ySplit: 1 }],
        pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
      })
      sheet.columns = columns.map(({ key, label }) => ({
        key,
        header: label,
        width: Math.min(48, Math.max(16, label.length + 5)),
      }))
      const headerRow = sheet.getRow(1)
      styleDarkHeaderRow(headerRow)
      if (columns.length > 0) {
        sheet.autoFilter = {
          from: { row: 1, column: 1 },
          to: { row: 1, column: columns.length },
        }
      }
      headerRow.commit()
    }
    const worksheetStream = (sheet as typeof sheet & { stream: Transform }).stream
    for (const row of rows) {
      const added = sheet.addRow(columns.map(({ key }) => sanitizeSpreadsheetCell(row[key])))
      added.alignment = { vertical: 'top', wrapText: true }
      added.commit()
      if (worksheetStream.writableNeedDrain) await once(worksheetStream, 'drain')
      rowCount++
    }
  }

  const result = await loadReport(writeBatch)
  workbook.creator = result.institutionName ?? 'Attainly'
  workbook.created = new Date(result.generatedAt)
  await writeBatch(result.columns, result.rows)
  if (!sheet) {
    // Ensure header-only worksheet + explicit empty-state note for 0-row exports/snapshots
    sheet = workbook.addWorksheet('Report Data', {
      views: [{ state: 'frozen', ySplit: 1 }],
      pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    })
    sheet.columns = result.columns.map(({ key, label }) => ({
      key,
      header: label,
      width: Math.min(48, Math.max(16, label.length + 5)),
    }))
    const headerRow = sheet.getRow(1)
    styleDarkHeaderRow(headerRow)
    headerRow.commit()
  }
  if (rowCount === 0 && result.columns.length > 0) {
    // Keep Report Data strictly header-only for 0-row machine-readable exports;
    // record the empty-state message in Metadata & Audit.
  }
  sheet.commit()

  const metaSheet = workbook.addWorksheet('Metadata & Audit', {
    views: [{ state: 'frozen', ySplit: 1 }],
    pageSetup: { orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  })
  metaSheet.columns = [
    { header: 'Field', key: 'field', width: 28 },
    { header: 'Value', key: 'value', width: 68 },
  ]
  const metaHeader = metaSheet.getRow(1)
  styleDarkHeaderRow(metaHeader)
  metaHeader.commit()

  const metaEntries: Array<[string, string]> = [
    ['Institution', result.institutionName ?? 'Attainly Institution'],
    ['Report Title', result.title],
    ['Report Type', result.entityType],
    ['Metric / Counting Unit', result.countingUnit ?? result.subtitle],
    ['Date Field Semantics', result.dateFieldSemantics ?? 'Activity Date'],
    ['Verification Scope', result.verificationScope ?? 'Verified records only'],
    ['Generated At', result.generatedAt],
    ['Total Rows', String(result.totalRows ?? rowCount)],
    ['Exported Rows', String(rowCount)],
    ...(rowCount === 0
      ? [['Empty Result Note', 'No records matched the selected filters and authorized scope.'] as [string, string]]
      : []),
    ...(typeof result.excludedMissingDateCount === 'number' && result.excludedMissingDateCount > 0
      ? [['Excluded (Missing Activity Date)', String(result.excludedMissingDateCount)] as [string, string]]
      : []),
    ...(result.truncated
      ? [['Truncation Warning', `Export truncated at ${rowCount} of ${result.totalRows ?? rowCount} total rows.`] as [string, string]]
      : []),
    [
      'Applied Filters',
      result.appliedFilters && Object.keys(result.appliedFilters).length > 0
        ? JSON.stringify(result.appliedFilters)
        : 'None',
    ],
  ]

  for (const [field, value] of metaEntries) {
    const r = metaSheet.addRow({ field, value: sanitizeSpreadsheetCell(value) })
    r.alignment = { vertical: 'top', wrapText: true }
    r.commit()
  }

  if (result.summaryMetrics && result.summaryMetrics.length > 0) {
    metaSheet.addRow({ field: '', value: '' }).commit()
    const sumHeader = metaSheet.addRow({ field: 'Summary Metric', value: 'Value' })
    sumHeader.font = { bold: true }
    sumHeader.commit()
    for (const m of result.summaryMetrics) {
      metaSheet.addRow({ field: m.label, value: sanitizeSpreadsheetCell(m.value) }).commit()
    }
  }

  metaSheet.commit()
  await workbook.commit()
  return result
}

export async function buildNativeXlsxBuffer(result: ReportTableResult): Promise<Buffer> {
  const chunks: Buffer[] = []
  await writeNativeXlsx(new Writable({
    write(chunk: Buffer, _encoding, done) {
      chunks.push(chunk)
      done()
    },
  }), async () => result)
  return Buffer.concat(chunks)
}
