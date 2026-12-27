import { z } from 'zod'

export const PUBLIC_SHARING_POLICY_CATEGORIES = [
  'studentAchievements',
  'studentCertifications',
  'facultyPublications',
  'facultyPatents',
  'facultyDevelopment',
  'facultyCertifications',
  'facultyContributions',
  'eventAnnouncements',
  'eventHighlights',
] as const

export type PublicSharingPolicyCategory = (typeof PUBLIC_SHARING_POLICY_CATEGORIES)[number]

export interface PublicSharingPolicy {
  emergencySuspended: boolean
  categories: Record<PublicSharingPolicyCategory, boolean>
  showInstitutionName: boolean
  showInstitutionLogo: boolean
  defaultLinkExpirationDays: number | null
  maxLinkExpirationDays: number | null
  // Sprint 8.5B publicity governance flags — default strictly FALSE until institution opts in.
  futureControls: {
    approvedEventPhotos: boolean
    winnerNameDisclosure: boolean
    externalRegistrationUrls: boolean
  }
  updatedAt: string | null
  updatedByUserId: string | null
}

export const DEFAULT_PUBLIC_SHARING_POLICY: PublicSharingPolicy = {
  emergencySuspended: false,
  categories: {
    studentAchievements: true,
    studentCertifications: true,
    facultyPublications: true,
    facultyPatents: true,
    facultyDevelopment: true,
    facultyCertifications: true,
    facultyContributions: true,
    eventAnnouncements: true,
    eventHighlights: true,
  },
  showInstitutionName: true,
  showInstitutionLogo: true,
  defaultLinkExpirationDays: null,
  maxLinkExpirationDays: null,
  futureControls: {
    approvedEventPhotos: false,
    winnerNameDisclosure: false,
    externalRegistrationUrls: false,
  },
  updatedAt: null,
  updatedByUserId: null,
}

export const publicSharingPolicyPatchSchema = z.object({
  emergencySuspended: z.boolean().optional(),
  categories: z
    .object({
      studentAchievements: z.boolean().optional(),
      studentCertifications: z.boolean().optional(),
      facultyPublications: z.boolean().optional(),
      facultyPatents: z.boolean().optional(),
      facultyDevelopment: z.boolean().optional(),
      facultyCertifications: z.boolean().optional(),
      facultyContributions: z.boolean().optional(),
      eventAnnouncements: z.boolean().optional(),
      eventHighlights: z.boolean().optional(),
    })
    .optional(),
  showInstitutionName: z.boolean().optional(),
  showInstitutionLogo: z.boolean().optional(),
  defaultLinkExpirationDays: z.number().int().min(1).max(3650).nullable().optional(),
  maxLinkExpirationDays: z.number().int().min(1).max(3650).nullable().optional(),
  futureControls: z
    .object({
      approvedEventPhotos: z.boolean().optional(),
      winnerNameDisclosure: z.boolean().optional(),
      externalRegistrationUrls: z.boolean().optional(),
    })
    .optional(),
})

export type PublicSharingPolicyPatch = z.infer<typeof publicSharingPolicyPatchSchema>

export const PUBLIC_SHARING_CATEGORY_META: Array<{
  key: PublicSharingPolicyCategory
  group: 'Student' | 'Faculty' | 'Events'
  label: string
  description: string
}> = [
  { key: 'studentAchievements', group: 'Student', label: 'Student achievement sharing', description: 'Allow verified student achievements to be shared via public links.' },
  { key: 'studentCertifications', group: 'Student', label: 'Student certification sharing', description: 'Allow verified student certifications and Add to LinkedIn Profile.' },
  { key: 'facultyPublications', group: 'Faculty', label: 'Faculty publication sharing', description: 'Allow verified journal and conference publications to be shared.' },
  { key: 'facultyPatents', group: 'Faculty', label: 'Faculty patent sharing', description: 'Allow verified published or granted patents (filed patents remain blocked).' },
  { key: 'facultyDevelopment', group: 'Faculty', label: 'Faculty development sharing', description: 'Allow verified FDPs and training programmes to be shared.' },
  { key: 'facultyCertifications', group: 'Faculty', label: 'Faculty certification sharing', description: 'Allow verified professional certifications for faculty.' },
  { key: 'facultyContributions', group: 'Faculty', label: 'Faculty contribution sharing', description: 'Allow verified academic contributions and awards.' },
  { key: 'eventAnnouncements', group: 'Events', label: 'Institutional event announcements', description: 'Allow published upcoming events to have public announcement pages.' },
  { key: 'eventHighlights', group: 'Events', label: 'Completed event highlights', description: 'Allow completed events to share approved aggregate highlights.' },
]

export function recordTypeToPolicyCategory(recordType: string): PublicSharingPolicyCategory | null {
  switch (recordType) {
    case 'STUDENT_ACHIEVEMENT':
      return 'studentAchievements'
    case 'STUDENT_CERTIFICATION':
      return 'studentCertifications'
    case 'FACULTY_RESEARCH_PAPER':
      return 'facultyPublications'
    case 'FACULTY_PATENT':
      return 'facultyPatents'
    case 'FACULTY_FDP':
      return 'facultyDevelopment'
    case 'FACULTY_CERTIFICATION':
      return 'facultyCertifications'
    case 'FACULTY_CONTRIBUTION':
      return 'facultyContributions'
    case 'ADMIN_EVENT_ANNOUNCEMENT':
      return 'eventAnnouncements'
    case 'ADMIN_EVENT_HIGHLIGHTS':
      return 'eventHighlights'
    default:
      return null
  }
}

export function normalizePublicSharingPolicy(raw: unknown): PublicSharingPolicy {
  if (!raw || typeof raw !== 'object') return DEFAULT_PUBLIC_SHARING_POLICY
  const obj = raw as Record<string, unknown>
  const rawCats = obj.categories && typeof obj.categories === 'object' ? (obj.categories as Record<string, unknown>) : {}
  const categories = { ...DEFAULT_PUBLIC_SHARING_POLICY.categories }
  for (const key of PUBLIC_SHARING_POLICY_CATEGORIES) {
    if (typeof rawCats[key] === 'boolean') categories[key] = rawCats[key] as boolean
  }
  const numOrNull = (v: unknown): number | null =>
    typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 3650 ? v : null
  const defaultDays = numOrNull(obj.defaultLinkExpirationDays)
  const maxDays = numOrNull(obj.maxLinkExpirationDays)
  return {
    emergencySuspended: obj.emergencySuspended === true,
    categories,
    showInstitutionName: obj.showInstitutionName !== false,
    showInstitutionLogo: obj.showInstitutionLogo !== false,
    defaultLinkExpirationDays: maxDays && defaultDays ? Math.min(defaultDays, maxDays) : defaultDays,
    maxLinkExpirationDays: maxDays,
    futureControls: {
      approvedEventPhotos:
        typeof obj.futureControls === 'object' && obj.futureControls !== null
          ? (obj.futureControls as Record<string, unknown>).approvedEventPhotos === true
          : false,
      winnerNameDisclosure:
        typeof obj.futureControls === 'object' && obj.futureControls !== null
          ? (obj.futureControls as Record<string, unknown>).winnerNameDisclosure === true
          : false,
      externalRegistrationUrls:
        typeof obj.futureControls === 'object' && obj.futureControls !== null
          ? (obj.futureControls as Record<string, unknown>).externalRegistrationUrls === true
          : false,
    },
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : null,
    updatedByUserId: typeof obj.updatedByUserId === 'string' ? obj.updatedByUserId : null,
  }
}

export interface PolicyEvaluationResult {
  allowed: boolean
  reason: string | null
  institutionSuspended: boolean
  categoryDisabled: boolean
  showInstitutionName: boolean
  showInstitutionLogo: boolean
  category: PublicSharingPolicyCategory | null
}

export function evaluatePublicSharingPolicy(
  policy: PublicSharingPolicy,
  recordType: string,
): PolicyEvaluationResult {
  const category = recordTypeToPolicyCategory(recordType)
  if (policy.emergencySuspended) {
    return {
      allowed: false,
      reason: 'Public sharing is currently suspended by your institution.',
      institutionSuspended: true,
      categoryDisabled: false,
      showInstitutionName: policy.showInstitutionName,
      showInstitutionLogo: policy.showInstitutionLogo,
      category,
    }
  }
  if (category && !policy.categories[category]) {
    const label = PUBLIC_SHARING_CATEGORY_META.find((m) => m.key === category)?.label || 'This sharing category'
    return {
      allowed: false,
      reason: `${label} is currently disabled by your institution.`,
      institutionSuspended: false,
      categoryDisabled: true,
      showInstitutionName: policy.showInstitutionName,
      showInstitutionLogo: policy.showInstitutionLogo,
      category,
    }
  }
  return {
    allowed: true,
    reason: null,
    institutionSuspended: false,
    categoryDisabled: false,
    showInstitutionName: policy.showInstitutionName,
    showInstitutionLogo: policy.showInstitutionLogo,
    category,
  }
}

export function computeEffectiveExpirationDate(
  policy: PublicSharingPolicy,
  requestedDays?: number | null,
  now = new Date(),
): Date | null {
  const candidate = requestedDays !== undefined ? requestedDays : policy.defaultLinkExpirationDays
  const capped =
    policy.maxLinkExpirationDays !== null
      ? candidate === null
        ? policy.maxLinkExpirationDays
        : Math.min(candidate, policy.maxLinkExpirationDays)
      : candidate
  if (!capped || capped < 1) return null
  return new Date(now.getTime() + capped * 24 * 60 * 60 * 1000)
}
