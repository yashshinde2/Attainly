import 'server-only'
import { once } from 'node:events'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdtemp, rmdir, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { finished } from 'node:stream/promises'
import type { ReportTableResult } from '@/lib/report-types'

type Row = ReportTableResult['rows'][number]
type Entry = { row: Row; index: number }

export async function createReportRowSorter(compare: (a: Row, b: Row) => number) {
  const directory = await mkdtemp(join(tmpdir(), 'attainly-sort-'))
  const files = new Set<string>()
  const runs: Array<string | undefined> = []
  let sequence = 0
  let fileIndex = 0
  const order = (a: Entry, b: Entry) => compare(a.row, b.row) || a.index - b.index

  async function* read(path: string): AsyncGenerator<Entry> {
    const input = createReadStream(path, { encoding: 'utf8' })
    const lines = createInterface({ input, crlfDelay: Infinity })
    try {
      for await (const line of lines) yield JSON.parse(line) as Entry
    } finally {
      lines.close()
      input.destroy()
    }
  }

  async function write(entries: Iterable<Entry> | AsyncIterable<Entry>) {
    const path = join(directory, String(fileIndex++))
    files.add(path)
    const output = createWriteStream(path)
    const done = finished(output, { cleanup: true })
    void done.catch(() => {})
    try {
      for await (const entry of entries) {
        if (!output.write(JSON.stringify(entry) + '\n')) await once(output, 'drain')
      }
      output.end()
      await done
      return path
    } finally {
      output.destroy()
      await done.catch(() => {})
    }
  }

  async function* merge(left: string, right: string) {
    const a = read(left)
    const b = read(right)
    try {
      let x = await a.next()
      let y = await b.next()
      while (!x.done || !y.done) {
        if (!x.done && (y.done || order(x.value, y.value) <= 0)) {
          yield x.value
          x = await a.next()
        } else if (!y.done) {
          yield y.value
          y = await b.next()
        }
      }
    } finally {
      await Promise.all([a.return(undefined), b.return(undefined)])
    }
  }

  async function remove(path: string) {
    await unlink(path)
    files.delete(path)
  }

  async function mergeRuns(left: string, right: string) {
    const path = await write(merge(left, right))
    await Promise.all([remove(left), remove(right)])
    return path
  }

  return {
    async add(rows: Row[]) {
      if (!rows.length) return
      let path = await write(rows.map((row) => ({ row, index: sequence++ })).sort(order))
      let level = 0
      while (runs[level]) {
        path = await mergeRuns(runs[level]!, path)
        runs[level++] = undefined
      }
      runs[level] = path
    },
    async *entries() {
      let final: string | undefined
      for (const run of runs) if (run) final = final ? await mergeRuns(run, final) : run
      if (final) yield* read(final)
    },
    async cleanup() {
      await Promise.allSettled([...files].map(remove))
      await rmdir(directory).catch(console.error)
    },
  }
}
