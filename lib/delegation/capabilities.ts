export const DELEGATED_RESOURCE_TYPES = ['EVENT', 'DEPARTMENT_REPORT'] as const
export type DelegatedResourceType = (typeof DELEGATED_RESOURCE_TYPES)[number]

export const DELEGATED_DEPT_REPORT_PRESETS = [
  'PLACEMENTS',
  'INTERNSHIPS',
  'HACKATHONS',
  'SPORTS_CULTURAL',
] as const
export type DelegatedDeptReportPreset = (typeof DELEGATED_DEPT_REPORT_PRESETS)[number]

export const DELEGATED_EVENT_CAPABILITIES = [
  'EVENT_SUMMARY_VIEW',
  'EVENT_PARTICIPANTS_VIEW',
  'EVENT_ATTENDANCE_MARK',
  'EVENT_REPORT_VIEW',
  'EVENT_REPORT_EXPORT',
] as const

export const DELEGATED_DEPT_REPORT_CAPABILITIES = [
  'DEPARTMENT_REPORT_VIEW',
  'DEPARTMENT_REPORT_EXPORT',
] as const

export const ALL_DELEGATED_CAPABILITIES = [
  ...DELEGATED_EVENT_CAPABILITIES,
  ...DELEGATED_DEPT_REPORT_CAPABILITIES,
] as const

export type DelegatedCapabilityKey = (typeof ALL_DELEGATED_CAPABILITIES)[number]

export type DelegationEffectiveState = 'SCHEDULED' | 'ACTIVE' | 'EXPIRED' | 'REVOKED'
export type RecipientRoleCategory = 'FACULTY' | 'STUDENT'

export interface DelegatedCapabilitySpec {
  key: DelegatedCapabilityKey
  label: string
  description: string
  resourceType: DelegatedResourceType
  eligibleRecipientRoles: readonly RecipientRoleCategory[]
  sensitivity: 'LOW' | 'MEDIUM' | 'HIGH'
  requiresCapabilities: readonly DelegatedCapabilityKey[]
  allowsExport: boolean
  mutatesData: boolean
}

/**
 * Authoritative allowlist of delegatable capabilities (Sprint 3.0 + Sprint 3.1.1).
 * Arbitrary permission strings, wildcards, route grants, and SQL scopes are strictly forbidden.
 */
export const DELEGATED_CAPABILITY_REGISTRY: Record<DelegatedCapabilityKey, DelegatedCapabilitySpec> = {
  EVENT_SUMMARY_VIEW: {
    key: 'EVENT_SUMMARY_VIEW',
    label: 'View Event Summary',
    description: 'Read basic event title, schedule, venue, mode, and status.',
    resourceType: 'EVENT',
    eligibleRecipientRoles: ['FACULTY', 'STUDENT'],
    sensitivity: 'LOW',
    requiresCapabilities: [],
    allowsExport: false,
    mutatesData: false,
  },
  EVENT_PARTICIPANTS_VIEW: {
    key: 'EVENT_PARTICIPANTS_VIEW',
    label: 'View Event Participants',
    description: 'Read authorized participant roster for this single event (strictly minimal projection for students).',
    resourceType: 'EVENT',
    eligibleRecipientRoles: ['FACULTY', 'STUDENT'],
    sensitivity: 'MEDIUM',
    requiresCapabilities: ['EVENT_SUMMARY_VIEW'],
    allowsExport: false,
    mutatesData: false,
  },
  EVENT_ATTENDANCE_MARK: {
    key: 'EVENT_ATTENDANCE_MARK',
    label: 'Mark Event Attendance',
    description: 'Record PRESENT/ABSENT attendance on eligible unfinalized registrations (no confirmation, certificates, or sync).',
    resourceType: 'EVENT',
    eligibleRecipientRoles: ['FACULTY', 'STUDENT'],
    sensitivity: 'HIGH',
    requiresCapabilities: ['EVENT_PARTICIPANTS_VIEW'],
    allowsExport: false,
    mutatesData: true,
  },
  EVENT_REPORT_VIEW: {
    key: 'EVENT_REPORT_VIEW',
    label: 'View Event Report',
    description: 'View aggregate participation and attendance metrics for this single event.',
    resourceType: 'EVENT',
    eligibleRecipientRoles: ['FACULTY'],
    sensitivity: 'MEDIUM',
    requiresCapabilities: ['EVENT_SUMMARY_VIEW'],
    allowsExport: false,
    mutatesData: false,
  },
  EVENT_REPORT_EXPORT: {
    key: 'EVENT_REPORT_EXPORT',
    label: 'Export Event Report',
    description: 'Export aggregate single-event report CSV (explicitly separated from report viewing).',
    resourceType: 'EVENT',
    eligibleRecipientRoles: ['FACULTY'],
    sensitivity: 'HIGH',
    requiresCapabilities: ['EVENT_REPORT_VIEW'],
    allowsExport: true,
    mutatesData: false,
  },
  DEPARTMENT_REPORT_VIEW: {
    key: 'DEPARTMENT_REPORT_VIEW',
    label: 'View Department Report',
    description: 'View aggregate-only statistics for one assigned department, academic year, and report preset (no PII).',
    resourceType: 'DEPARTMENT_REPORT',
    eligibleRecipientRoles: ['FACULTY'],
    sensitivity: 'MEDIUM',
    requiresCapabilities: [],
    allowsExport: false,
    mutatesData: false,
  },
  DEPARTMENT_REPORT_EXPORT: {
    key: 'DEPARTMENT_REPORT_EXPORT',
    label: 'Export Department Report',
    description: 'Export aggregate-only CSV for the assigned department report (no PII; requires view capability).',
    resourceType: 'DEPARTMENT_REPORT',
    eligibleRecipientRoles: ['FACULTY'],
    sensitivity: 'HIGH',
    requiresCapabilities: ['DEPARTMENT_REPORT_VIEW'],
    allowsExport: true,
    mutatesData: false,
  },
}

export function isDelegatedCapabilityKey(value: unknown): value is DelegatedCapabilityKey {
  return typeof value === 'string' && value in DELEGATED_CAPABILITY_REGISTRY
}

export function isDelegatedDeptReportPreset(value: unknown): value is DelegatedDeptReportPreset {
  return (
    typeof value === 'string' &&
    (DELEGATED_DEPT_REPORT_PRESETS as readonly string[]).includes(value)
  )
}

/**
 * Deterministic time-based effective state derivation.
 * Exact expiry instant (`now >= expiresAt`) is strictly EXPIRED (denied).
 */
export function deriveGrantEffectiveState(
  grant: { validFrom: Date; expiresAt: Date; revokedAt: Date | null },
  now: Date = new Date(),
): DelegationEffectiveState {
  if (grant.revokedAt !== null) return 'REVOKED'
  const t = now.getTime()
  if (t < grant.validFrom.getTime()) return 'SCHEDULED'
  if (t >= grant.expiresAt.getTime()) return 'EXPIRED'
  return 'ACTIVE'
}

export function isGrantActiveNow(
  grant: { validFrom: Date; expiresAt: Date; revokedAt: Date | null },
  now: Date = new Date(),
): boolean {
  return deriveGrantEffectiveState(grant, now) === 'ACTIVE'
}

export type DelegationAuditAction =
  | 'GRANT_CREATED'
  | 'GRANT_UPDATED'
  | 'GRANT_REVOKED'
  | 'GRANT_RENEWED'
  | 'DELEGATED_ATTENDANCE_UPDATED'
  | 'DELEGATED_REPORT_VIEWED'
  | 'DELEGATED_REPORT_EXPORTED'

export interface DelegationTemplateSpec {
  id: string
  label: string
  description: string
  resourceType: DelegatedResourceType
  defaultReportPreset?: DelegatedDeptReportPreset
  capabilities: readonly DelegatedCapabilityKey[]
  eligibleRecipientRoles: readonly RecipientRoleCategory[]
}

/**
 * Presentation shortcuts only — every template resolves strictly to allowlisted capabilities
 * and never introduces permanent roles or bypasses recipient eligibility.
 */
export const DELEGATION_TEMPLATES: readonly DelegationTemplateSpec[] = [
  // Event responsibilities
  {
    id: 'event_observer',
    label: 'Event Observer',
    description: 'View event schedule, venue, and basic status only.',
    resourceType: 'EVENT',
    capabilities: ['EVENT_SUMMARY_VIEW'],
    eligibleRecipientRoles: ['FACULTY', 'STUDENT'],
  },
  {
    id: 'registration_desk',
    label: 'Registration Desk',
    description: 'View event summary and authorized participant roster.',
    resourceType: 'EVENT',
    capabilities: ['EVENT_SUMMARY_VIEW', 'EVENT_PARTICIPANTS_VIEW'],
    eligibleRecipientRoles: ['FACULTY', 'STUDENT'],
  },
  {
    id: 'attendance_operator',
    label: 'Attendance Operator',
    description: 'View roster and mark eligible unfinalized attendance (no confirmation or certificates).',
    resourceType: 'EVENT',
    capabilities: ['EVENT_SUMMARY_VIEW', 'EVENT_PARTICIPANTS_VIEW', 'EVENT_ATTENDANCE_MARK'],
    eligibleRecipientRoles: ['FACULTY', 'STUDENT'],
  },
  {
    id: 'event_report_coordinator',
    label: 'Event Report Coordinator',
    description: 'View aggregate event participation and attendance report.',
    resourceType: 'EVENT',
    capabilities: ['EVENT_SUMMARY_VIEW', 'EVENT_REPORT_VIEW'],
    eligibleRecipientRoles: ['FACULTY'],
  },
  {
    id: 'report_export_coordinator',
    label: 'Report Export Coordinator',
    description: 'View and export aggregate single-event report CSV.',
    resourceType: 'EVENT',
    capabilities: ['EVENT_SUMMARY_VIEW', 'EVENT_REPORT_VIEW', 'EVENT_REPORT_EXPORT'],
    eligibleRecipientRoles: ['FACULTY'],
  },
  // Department report responsibilities (FACULTY only, aggregate-only)
  {
    id: 'dept_placement_viewer',
    label: 'Placement Report Viewer',
    description: 'View aggregate placement statistics for one department and academic year.',
    resourceType: 'DEPARTMENT_REPORT',
    defaultReportPreset: 'PLACEMENTS',
    capabilities: ['DEPARTMENT_REPORT_VIEW'],
    eligibleRecipientRoles: ['FACULTY'],
  },
  {
    id: 'dept_internship_viewer',
    label: 'Internship Report Viewer',
    description: 'View aggregate internship statistics for one department and academic year.',
    resourceType: 'DEPARTMENT_REPORT',
    defaultReportPreset: 'INTERNSHIPS',
    capabilities: ['DEPARTMENT_REPORT_VIEW'],
    eligibleRecipientRoles: ['FACULTY'],
  },
  {
    id: 'dept_hackathon_stats',
    label: 'Hackathon Statistics Coordinator',
    description: 'View aggregate hackathon participation statistics for one department and academic year.',
    resourceType: 'DEPARTMENT_REPORT',
    defaultReportPreset: 'HACKATHONS',
    capabilities: ['DEPARTMENT_REPORT_VIEW'],
    eligibleRecipientRoles: ['FACULTY'],
  },
  {
    id: 'dept_sports_cultural_stats',
    label: 'Sports and Cultural Statistics Coordinator',
    description: 'View aggregate sports and cultural statistics for one department and academic year.',
    resourceType: 'DEPARTMENT_REPORT',
    defaultReportPreset: 'SPORTS_CULTURAL',
    capabilities: ['DEPARTMENT_REPORT_VIEW'],
    eligibleRecipientRoles: ['FACULTY'],
  },
  {
    id: 'dept_report_export',
    label: 'Department Report Export Coordinator',
    description: 'View and export aggregate-only CSV for one assigned department report.',
    resourceType: 'DEPARTMENT_REPORT',
    capabilities: ['DEPARTMENT_REPORT_VIEW', 'DEPARTMENT_REPORT_EXPORT'],
    eligibleRecipientRoles: ['FACULTY'],
  },
]
