import { Writable } from 'node:stream'
import { createReportRowSorter } from '../../lib/server/services/report-row-sort'
import type { ReportTableResult } from '../../lib/report-types'
import { writeNativeXlsx } from '../../lib/server/xlsx-export'

async function main() {
  const rowCount = Number(process.argv[2] ?? 25000)
  if (!Number.isInteger(rowCount) || rowCount < 1 || rowCount > 100000) {
    throw new Error('Choose a row count between 1 and 100000.')
  }
  const columns = Array.from({ length: 12 }, (_, i) => ({ key: 'c' + i, label: 'Column ' + i }))
  const baseline = process.memoryUsage().rss
  const start = performance.now()
  let bytes = 0
  const sink = new Writable({
    write(chunk: Buffer, _encoding, done) { bytes += chunk.length; done() },
  })
  await writeNativeXlsx(sink, async (writeBatch) => {
    const sorter = process.argv.includes('--sorted')
      ? await createReportRowSorter((a, b) => String(b.c0).localeCompare(String(a.c0)))
      : undefined
    try {
      for (let offset = 0; offset < rowCount; offset += 1000) {
        const rows = Array.from({ length: Math.min(1000, rowCount - offset) }, (_, i) =>
          Object.fromEntries(columns.map(({ key }) => [key, key + ' student record ' + (offset + i)])))
        if (sorter) await sorter.add(rows)
        else await writeBatch(columns, rows)
      }
      if (sorter) {
        let rows: ReportTableResult['rows'] = []
        for await (const { row } of sorter.entries()) {
          rows.push(row)
          if (rows.length === 1000) {
            await writeBatch(columns, rows)
            rows = []
          }
        }
        await writeBatch(columns, rows)
      }
    } finally {
      await sorter?.cleanup()
    }
    return { entityType: 'ACHIEVEMENTS', title: 'QA export', subtitle: '', generatedAt: new Date().toISOString(), columns, rows: [], totalRows: rowCount }
  })
  console.log(JSON.stringify({ rows: rowCount, bytes, elapsedMs: Math.round(performance.now() - start), baselineMiB: Math.round(baseline / 1048576), peakMiB: Math.round(process.resourceUsage().maxRSS / 1024) }))

}
void main()
