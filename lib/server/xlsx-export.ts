import 'server-only'
import { Transform, Writable } from 'node:stream'
import { once } from 'node:events'
import ExcelJS from 'exceljs'
import type { ReportTableResult } from '@/lib/report-types'

type BatchWriter = (columns: ReportTableResult['columns'], rows: ReportTableResult['rows']) => Promise<void>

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
        callback(null, typeof chunk === 'string' || Buffer.isBuffer(chunk) ? chunk : chunk.toBuffer())
      },
    })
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
      sheet = workbook.addWorksheet('Report Data', { views: [{ state: 'frozen', ySplit: 1 }] })
      sheet.columns = columns.map(({ key, label }) => ({
        key, header: label, width: Math.max(16, label.length + 4),
      }))
      const dataSheet = sheet
      const headerRow = dataSheet.getRow(1)
      headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } }
      headerRow.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF1E293B' },
      }
      headerRow.alignment = { vertical: 'middle', horizontal: 'left' }
      headerRow.height = 24

      headerRow.commit()
    }
    const worksheetStream = (sheet as typeof sheet & { stream: Transform }).stream
    for (const row of rows) {
      sheet.addRow(columns.map(({ key }) => row[key] ?? '')).commit()
      if (worksheetStream.writableNeedDrain) await once(worksheetStream, 'drain')
      rowCount++
    }
  }

  const result = await loadReport(writeBatch)
  workbook.creator = result.institutionName ?? 'Attainly'
  workbook.created = new Date(result.generatedAt)
  await writeBatch(result.columns, result.rows)
  if (!sheet) {
    // Ensure header-only worksheet is initialized cleanly for 0-row exports/snapshots
    sheet = workbook.addWorksheet('Report Data', { views: [{ state: 'frozen', ySplit: 1 }] })
    sheet.columns = result.columns.map(({ key, label }) => ({
      key, header: label, width: Math.max(16, label.length + 4),
    }))
    sheet.getRow(1).commit()
  }
  sheet.commit()

  const metaSheet = workbook.addWorksheet('Metadata & Audit')
  metaSheet.columns = [
    { header: 'Field', key: 'field', width: 28 },
    { header: 'Value', key: 'value', width: 64 },
  ]
  metaSheet.getRow(1).font = { bold: true }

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
    metaSheet.addRow({ field, value }).commit()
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
