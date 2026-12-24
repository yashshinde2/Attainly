import { REPORT_PRESETS_LIST, type ReportEntityType } from '@/lib/reporting-registry'

export interface ReportCompatibilityRow {
  id: ReportEntityType
  label: string
  category: string
  countingUnit: string
  dateFieldSemantics: string
  allowedFilters: string[]
  columnCount: number
  supportsGrouping: boolean
  supportsDrillDown: boolean
  exportFormats: Array<'CSV' | 'XLSX' | 'PDF'>
}

/**
 * Pure registry-derived compatibility matrix across all 20 Report Studio presets.
 * Used by governance audits and automated tests to guarantee zero metadata drift.
 */
export function getReportCompatibilityMatrix(): ReportCompatibilityRow[] {
  return REPORT_PRESETS_LIST.map((entry) => ({
    id: entry.id,
    label: entry.label,
    category: entry.category,
    countingUnit: entry.countingUnit,
    dateFieldSemantics: entry.dateFieldSemantics,
    allowedFilters: [...entry.allowedFilters],
    columnCount: entry.columns.length,
    supportsGrouping: entry.groupingDimensions.length > 0,
    supportsDrillDown: entry.supportsDrillDown,
    exportFormats: ['CSV', 'XLSX', 'PDF'],
  }))
}
