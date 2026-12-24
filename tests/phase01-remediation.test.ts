import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import ExcelJS from 'exceljs'
import { buildNativeXlsxBuffer } from '../lib/server/xlsx-export'

test('Phase 01 XLSX matrix: exact round-trip across 0..10,000 rows, Unicode/Marathi, XML chars, formulas, and concurrency', async () => {
  const sizes = [0, 1, 25, 80, 250, 499, 500, 501, 1200, 3600, 5000, 10000]
  const sampleSpecial = {
    studentName: 'आरोही पाटील <script>&"quote"\'line1\nline2',
    enrollmentNumber: '00012345',
    formula: '=CMD("evil")',
    score: 9.75,
    active: true,
    note: '',
  }

  for (const size of sizes) {
    const rows =
      size === 0
        ? []
        : Array.from({ length: size }, (_, i) =>
            i === 0
              ? sampleSpecial
              : {
                  studentName: `Student ${i}`,
                  enrollmentNumber: `EN${String(i).padStart(6, '0')}`,
                  formula: i % 2 === 0 ? '+1+1' : '@SUM(A1)',
                  score: i,
                  active: i % 2 === 0,
                  note: i === size - 1 ? 'LAST_ROW' : '',
                },
          )

    const buf = await buildNativeXlsxBuffer({
      entityType: 'STUDENT_ACADEMICS',
      title: `Matrix ${size}`,
      subtitle: 'Phase 01 Regression',
      generatedAt: '2026-12-24T00:00:00.000Z',
      totalRows: size,
      truncated: size === 100,
      columns: [
        { key: 'studentName', label: 'Student Name' },
        { key: 'enrollmentNumber', label: 'Enrollment' },
        { key: 'formula', label: 'Formula Safe' },
        { key: 'score', label: 'Score' },
        { key: 'active', label: 'Active' },
        { key: 'note', label: 'Note' },
      ],
      rows,
    })

    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(buf as never)
    const sheet = wb.getWorksheet('Report Data')
    assert.ok(sheet, `Missing Report Data worksheet for size=${size}`)
    assert.equal(sheet.rowCount - 1, size, `Row count mismatch for size=${size}`)
    if (size > 0) {
      assert.equal(sheet.getRow(2).getCell(1).value, sampleSpecial.studentName)
      assert.equal(sheet.getRow(2).getCell(2).value, '00012345')
      assert.equal(sheet.getRow(2).getCell(3).value, `'=CMD("evil")`)
      assert.equal(sheet.getRow(2).getCell(4).value, 9.75)
      assert.equal(sheet.getRow(2).getCell(5).value, true)
      if (size > 1) {
        assert.equal(sheet.getRow(size + 1).getCell(6).value, 'LAST_ROW')
      }
    }
  }

  // Concurrent independent workbooks must never corrupt each other's shared ExcelJS xmlBuffer
  const concurrent = await Promise.all(
    [100, 250, 501, 100].map(async (n, idx) => {
      const buf = await buildNativeXlsxBuffer({
        entityType: 'PLACEMENTS',
        title: `Concurrent ${idx}`,
        subtitle: 'Test',
        generatedAt: '2026-12-24T00:00:00.000Z',
        totalRows: n,
        columns: [
          { key: 'name', label: 'Name' },
          { key: 'code', label: 'Code' },
        ],
        rows: Array.from({ length: n }, (_, i) => ({ name: `C${idx}-${i}`, code: `00${i}` })),
      })
      const wb = new ExcelJS.Workbook()
      await wb.xlsx.load(buf as never)
      return wb.getWorksheet('Report Data')!.rowCount - 1
    }),
  )
  assert.deepEqual(concurrent, [100, 250, 501, 100])
})

test('Phase 01 migration guard: delegation runtime RLS policies migration enforces least privilege', () => {
  const sql = readFileSync(
    join(
      process.cwd(),
      'prisma',
      'migrations',
      '20261224030000_phase01_delegation_runtime_rls_policies',
      'migration.sql',
    ),
    'utf8',
  )
  assert.match(sql, /ALTER TABLE "AccessGrant" ENABLE ROW LEVEL SECURITY/)
  assert.match(sql, /ALTER TABLE "AccessGrantCapability" ENABLE ROW LEVEL SECURITY/)
  assert.match(sql, /ALTER TABLE "AccessGrantAuditLog" ENABLE ROW LEVEL SECURITY/)
  assert.match(sql, /CREATE POLICY access_grant_runtime_select/)
  assert.match(sql, /CREATE POLICY access_grant_runtime_insert/)
  assert.match(sql, /CREATE POLICY access_grant_runtime_update/)
  assert.match(sql, /CREATE POLICY access_grant_cap_runtime_select/)
  assert.match(sql, /CREATE POLICY access_grant_cap_runtime_insert/)
  assert.match(sql, /CREATE POLICY access_grant_cap_runtime_update/)
  assert.match(sql, /CREATE POLICY access_grant_audit_runtime_select/)
  assert.match(sql, /CREATE POLICY access_grant_audit_runtime_insert/)
  assert.equal(/access_grant_audit_runtime_update/i.test(sql), false)
  assert.equal(/DELETE ON TABLE/i.test(sql), false)
  assert.equal(/\bBYPASSRLS\b/i.test(sql), false)
})
