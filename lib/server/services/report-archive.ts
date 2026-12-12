import 'server-only'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdtemp, unlink, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { finished } from 'node:stream/promises'
import { buildCsvHeader, buildCsvRow, type ReportEntityType, type ReportFilterValues } from '@/lib/report-types'
import type { AuthenticatedPrincipal } from '../authorization'
import type { StreamingZipWriter } from '../streaming-zip'
import { writeNativeXlsx } from '../xlsx-export'
import { runStudioReport } from './report-studio'

export async function addStudioReportToArchive(
  archive: StreamingZipWriter,
  principal: AuthenticatedPrincipal,
  entityType: ReportEntityType,
  filters: ReportFilterValues,
  csvPath: string,
  xlsxPath: string,
) {
  const directory = await mkdtemp(join(tmpdir(), 'attainly-report-'))
  const csvFile = join(directory, 'rows.csv')
  const xlsxFile = join(directory, 'report.xlsx')
  const csv = createWriteStream(csvFile)
  const xlsx = createWriteStream(xlsxFile)
  const completion = Promise.all([finished(csv), finished(xlsx)])
  void completion.catch(() => {})
  let exportedRows = 0
  try {
    const result = await writeNativeXlsx(xlsx, async (writeBatch) => {
      const addBatch: typeof writeBatch = async (columns, rows) => {
        for (let offset = 0; offset < rows.length; offset += 256) {
          const chunk = rows.slice(offset, offset + 256).map((row) => '\r\n' + buildCsvRow(columns, row)).join('')
          await new Promise<void>((resolve, reject) => {
            csv.write(chunk, (error) => error ? reject(error) : resolve())
          })
        }
        exportedRows += rows.length
        await writeBatch(columns, rows)
      }
      const report = await runStudioReport(principal, entityType, { ...filters, exportAll: true }, addBatch)
      await addBatch(report.columns, report.rows)
      csv.end()
      return { ...report, rows: [] }
    })
    await completion
    await archive.addStream(csvPath, Readable.from((async function* () {
      yield buildCsvHeader(result, exportedRows)
      yield* createReadStream(csvFile)
    })()))
    await archive.addStream(xlsxPath, createReadStream(xlsxFile))
    return { ...result, exportedRows }
  } finally {
    csv.destroy()
    xlsx.destroy()
    await Promise.allSettled([finished(csv), finished(xlsx)])
    await Promise.allSettled([unlink(csvFile), unlink(xlsxFile)])
    await rmdir(directory).catch(console.error)
  }
}
