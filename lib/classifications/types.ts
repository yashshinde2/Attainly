export type ClassificationDomain =
  | 'INSTITUTION_CONFIGURABLE'
  | 'SYSTEM_BUSINESS_TYPE'
  | 'DIRECTORY'
  | 'WORKFLOW_STATUS'
  | 'REPORT_DEFINITION'
  | 'PERMISSION_CAPABILITY'

export interface ClassificationGroup {
  code: string
  label: string
  description?: string
  sortOrder: number
}

export interface ClassificationOption {
  /** Stable identifier within its domain/namespace */
  id: string
  /** Existing persisted business code (never mutated for display grouping) */
  code: string
  /** Human-readable display label */
  label: string
  description?: string
  domain: ClassificationDomain
  /** Discovery/display group code (may differ from persisted enum/value) */
  groupCode?: string
  groupLabel?: string
  /** Parent classification code for hierarchical options (e.g. subcategory -> category) */
  parentCode?: string
  /** Available child subcategories when sourced from institution config */
  subcategories?: string[]
  /** Deterministic search aliases */
  aliases: readonly string[]
  sortOrder: number
  isActive: boolean
  isSystemManaged: boolean
  /** Exact value stored in the database / submitted to server actions */
  businessValue: string
  /** True when option is preserved solely for viewing/editing a historical record */
  isLegacy?: boolean
  /** Reporting counting unit disclosure (for report discovery options) */
  countingUnit?: string
}

export type ReportFilterControlType =
  | 'select'
  | 'multi-select'
  | 'date-range'
  | 'checkbox'
  | 'number'

export interface ReportFilterDefinition {
  key: string
  label: string
  controlType: ReportFilterControlType
  optionProvider:
    | 'academicYears'
    | 'departments'
    | 'courses'
    | 'batchYears'
    | 'semesters'
    | 'achievementCategories'
    | 'eventTypes'
    | 'participationLevels'
    | 'achievementResults'
    | 'verificationStatuses'
    | 'none'
  resetValue: Record<string, string | number | boolean | undefined>
  dependencies?: readonly string[]
  description?: string
  applicablePresets: readonly string[]
  formatSelectedLabel: (value: unknown) => string | null
}
