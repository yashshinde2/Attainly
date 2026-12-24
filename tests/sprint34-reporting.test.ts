import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import {
  buildDirectoryHref,
  buildReportStudioHref,
  buildVerificationQueueHref,
} from '../lib/report-links'
import { getReportCompatibilityMatrix } from '../lib/report-compatibility'
import {
  buildNativeXlsxBuffer,
  sanitizeSpreadsheetCell,
} from '../lib/server/xlsx-export'

test('buildReportStudioHref preserves supported filters and drops unsupported ones', () => {
  const placements = buildReportStudioHref({
    type: 'PLACEMENTS',
    departmentId: 'dept_cse',
    academicYear: '2025-26',
    verificationMode: 'ALL_STATUSES',
  })
  assert.ok(placements.includes('type=PLACEMENTS'))
  assert.ok(placements.includes('departmentId=dept_cse'))
  assert.ok(placements.includes('academicYear=2025-26'))
  assert.ok(placements.includes('includeUnverified=1'))

  const criterion = buildReportStudioHref({
    type: 'CRITERION_COVERAGE',
    departmentId: 'dept_cse',
    academicYear: '2025-26',
    verificationMode: 'ALL_STATUSES',
  })
  assert.equal(criterion, '/admin/reports?type=CRITERION_COVERAGE')

  assert.equal(
    buildVerificationQueueHref({ departmentId: 'dept_cse', overdueOnly: true }),
    '/admin/verifications?departmentId=dept_cse&overdueOnly=1',
  )
  assert.equal(buildDirectoryHref('students', 'dept_cse'), '/admin/students?departmentId=dept_cse')
})

test('getReportCompatibilityMatrix covers all 20 registered report presets', () => {
  const matrix = getReportCompatibilityMatrix()
  assert.equal(matrix.length, 20)
  for (const row of matrix) {
    assert.ok(row.id.length > 0)
    assert.ok(row.columnCount > 0)
    assert.deepEqual(row.exportFormats, ['CSV', 'XLSX', 'PDF'])
  }
})

test('sanitizeSpreadsheetCell neutralizes formula injection while preserving numbers and booleans', () => {
  assert.equal(sanitizeSpreadsheetCell('=CMD()'), "'=CMD()")
  assert.equal(sanitizeSpreadsheetCell('+1+1'), "'+1+1")
  assert.equal(sanitizeSpreadsheetCell('-2+3'), "'-2+3")
  assert.equal(sanitizeSpreadsheetCell('@SUM(A1)'), "'@SUM(A1)")
  assert.equal(sanitizeSpreadsheetCell(42.5), 42.5)
  assert.equal(sanitizeSpreadsheetCell(true), true)
  assert.equal(sanitizeSpreadsheetCell('Normal text'), 'Normal text')
  assert.equal(sanitizeSpreadsheetCell(null), '')
})

test('buildNativeXlsxBuffer writes formula-safe populated and empty workbooks parseable by ExcelJS', async () => {
  const populatedBuf = await buildNativeXlsxBuffer({
    entityType: 'PLACEMENTS',
    title: 'Placement Report',
    subtitle: 'Verified offers',
    institutionName: 'DYPSEM Demo',
    countingUnit: 'offer',
    verificationScope: 'Verified only',
    generatedAt: '2026-12-24T12:00:00.000Z',
    totalRows: 2,
    summaryMetrics: [{ label: 'Unique Placed', value: 2 }],
    columns: [
      { key: 'studentName', label: 'Student Name' },
      { key: 'enrollmentNumber', label: 'Enrollment No' },
      { key: 'score', label: 'Score' },
    ],
    rows: [
      { studentName: '=HYPERLINK("https://evil.example")', enrollmentNumber: '00123', score: 9.2 },
      { studentName: 'Aarav Patil', enrollmentNumber: '00124', score: 8.5 },
    ],
  })

  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(populatedBuf as never)
  const dataSheet = wb.getWorksheet('Report Data')
  assert.ok(dataSheet, 'Expected Report Data worksheet')
  assert.equal(dataSheet.getRow(2).getCell(1).value, `'=HYPERLINK("https://evil.example")`)
  assert.equal(dataSheet.getRow(2).getCell(2).value, '00123')
  assert.equal(dataSheet.getRow(2).getCell(3).value, 9.2)
  assert.ok(dataSheet.autoFilter, 'Expected autoFilter on populated sheet')

  const metaSheet = wb.getWorksheet('Metadata & Audit')
  assert.ok(metaSheet, 'Expected Metadata & Audit worksheet')

  const emptyBuf = await buildNativeXlsxBuffer({
    entityType: 'PLACEMENTS',
    title: 'Empty Placement Report',
    subtitle: 'No rows',
    generatedAt: '2026-12-24T12:00:00.000Z',
    totalRows: 0,
    columns: [{ key: 'studentName', label: 'Student Name' }],
    rows: [],
  })
  const emptyWb = new ExcelJS.Workbook()
  await emptyWb.xlsx.load(emptyBuf as never)
  const emptySheet = emptyWb.getWorksheet('Report Data')
  assert.ok(emptySheet)
  assert.equal(emptySheet.getRow(1).getCell(1).value, 'Student Name')
  assert.equal(emptySheet.rowCount, 1, 'Empty Report Data sheet must stay header-only (0 data rows)')
  const emptyMeta = emptyWb.getWorksheet('Metadata & Audit')
  assert.ok(emptyMeta)
})
