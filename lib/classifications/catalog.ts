import { REPORT_REGISTRY, type ReportEntityType, type ReportFilterKey } from '@/lib/reporting-registry'
import { REPORT_PACKAGES, REPORT_PACKAGE_KEYS } from '@/lib/report-packages'
import type {
  ClassificationGroup,
  ClassificationOption,
  ReportFilterDefinition,
} from './types'

// ────────────────────────────────────────────────────────────
// 1. ACHIEVEMENTS (derived from AchievementCategoryConfig)
// ────────────────────────────────────────────────────────────

export const ACHIEVEMENT_DISCOVERY_GROUPS: readonly ClassificationGroup[] = [
  { code: 'TECHNICAL_INNOVATION', label: 'Technical and Innovation', sortOrder: 10 },
  { code: 'SPORTS_ATHLETICS', label: 'Sports and Athletics', sortOrder: 20 },
  { code: 'CULTURAL_CREATIVE', label: 'Cultural and Creative Activities', sortOrder: 30 },
  { code: 'ACADEMIC_EXCELLENCE', label: 'Academic Excellence', sortOrder: 40 },
  { code: 'RESEARCH_INNOVATION', label: 'Research and Innovation', sortOrder: 50 },
  { code: 'SOCIAL_COMMUNITY', label: 'Social and Community Service', sortOrder: 60 },
  { code: 'ENTREPRENEURSHIP', label: 'Entrepreneurship', sortOrder: 70 },
  { code: 'LEADERSHIP', label: 'Leadership and Responsibilities', sortOrder: 80 },
  { code: 'PROFESSIONAL_DEV', label: 'Professional Development', sortOrder: 90 },
  { code: 'OTHER', label: 'Other Categories', sortOrder: 100 },
]

const EXPLICIT_ACHIEVEMENT_GROUP_BY_CODE: Record<string, { code: string; label: string }> = {
  TECHNICAL: { code: 'TECHNICAL_INNOVATION', label: 'Technical and Innovation' },
  HACKATHON: { code: 'TECHNICAL_INNOVATION', label: 'Technical and Innovation' },
  CODING: { code: 'TECHNICAL_INNOVATION', label: 'Technical and Innovation' },
  ROBOTICS: { code: 'TECHNICAL_INNOVATION', label: 'Technical and Innovation' },
  SPORTS: { code: 'SPORTS_ATHLETICS', label: 'Sports and Athletics' },
  CULTURAL: { code: 'CULTURAL_CREATIVE', label: 'Cultural and Creative Activities' },
  ACADEMIC: { code: 'ACADEMIC_EXCELLENCE', label: 'Academic Excellence' },
  RESEARCH: { code: 'RESEARCH_INNOVATION', label: 'Research and Innovation' },
  PATENT: { code: 'RESEARCH_INNOVATION', label: 'Research and Innovation' },
  SOCIAL_SERVICE: { code: 'SOCIAL_COMMUNITY', label: 'Social and Community Service' },
  NSS: { code: 'SOCIAL_COMMUNITY', label: 'Social and Community Service' },
  NCC: { code: 'SOCIAL_COMMUNITY', label: 'Social and Community Service' },
  ENTREPRENEURSHIP: { code: 'ENTREPRENEURSHIP', label: 'Entrepreneurship' },
  STARTUP: { code: 'ENTREPRENEURSHIP', label: 'Entrepreneurship' },
  LEADERSHIP: { code: 'LEADERSHIP', label: 'Leadership and Responsibilities' },
  PROFESSIONAL: { code: 'PROFESSIONAL_DEV', label: 'Professional Development' },
  NON_TECHNICAL: { code: 'OTHER', label: 'Other Categories' },
}

export function inferAchievementGroup(code: string, name: string): { code: string; label: string } {
  const upperCode = code.trim().toUpperCase()
  const explicit = EXPLICIT_ACHIEVEMENT_GROUP_BY_CODE[upperCode]
  if (explicit) return explicit

  const token = `${code} ${name}`.toUpperCase().replace(/[_-]+/g, ' ')
  // Check NON_TECHNICAL / STARTUP / ENTREPRENEURSHIP BEFORE broad technical/cultural checks
  if (/\bNON\s+TECHNICAL\b/.test(token)) {
    return { code: 'OTHER', label: 'Other Categories' }
  }
  if (/\b(ENTREPRENEUR|ENTREPRENEURSHIP|STARTUP|STARTUPS|VENTURE|INCUBATION|BUSINESS)\b/.test(token)) {
    return { code: 'ENTREPRENEURSHIP', label: 'Entrepreneurship' }
  }
  if (/\b(HACKATHON|HACKATHONS|TECHNICAL|CODING|ROBOT|ROBOTICS|INNOVATION|IDEATHON|BUILDATHON)\b/.test(token)) {
    return { code: 'TECHNICAL_INNOVATION', label: 'Technical and Innovation' }
  }
  if (/\b(SPORT|SPORTS|ATHLETIC|ATHLETICS|CRICKET|FOOTBALL|CHESS|BADMINTON|VOLLEYBALL)\b/.test(token)) {
    return { code: 'SPORTS_ATHLETICS', label: 'Sports and Athletics' }
  }
  if (/\b(CULTURAL|MUSIC|DANCE|DRAMA|THEATRE|ART|ARTS|CREATIVE|DEBATE|LITERARY)\b/.test(token)) {
    return { code: 'CULTURAL_CREATIVE', label: 'Cultural and Creative Activities' }
  }
  if (/\b(ACADEMIC|ACADEMICS|SCHOLARSHIP|RANK|MERIT|QUIZ|OLYMPIAD)\b/.test(token)) {
    return { code: 'ACADEMIC_EXCELLENCE', label: 'Academic Excellence' }
  }
  if (/\b(RESEARCH|PAPER|PATENT|PUBLICATION|PUBLICATIONS)\b/.test(token)) {
    return { code: 'RESEARCH_INNOVATION', label: 'Research and Innovation' }
  }
  if (/\b(SOCIAL|NSS|NCC|COMMUNITY|VOLUNTEER|OUTREACH)\b/.test(token)) {
    return { code: 'SOCIAL_COMMUNITY', label: 'Social and Community Service' }
  }
  if (/\b(LEADERSHIP|COUNCIL|COMMITTEE|RESPONSIBILITY|RESPONSIBILITIES)\b/.test(token)) {
    return { code: 'LEADERSHIP', label: 'Leadership and Responsibilities' }
  }
  if (/\b(PROFESSIONAL|CERTIFICATION|TRAINING|WORKSHOP|MENTORSHIP)\b/.test(token)) {
    return { code: 'PROFESSIONAL_DEV', label: 'Professional Development' }
  }
  return { code: 'OTHER', label: 'Other Categories' }
}

const ACHIEVEMENT_ALIASES: Record<string, readonly string[]> = {
  TECHNICAL: ['tech', 'coding', 'hackathon', 'engineering', 'project competition', 'robotics'],
  HACKATHON: ['hack', 'ideathon', 'code sprint', 'smart india hackathon', 'sih'],
  SPORTS: ['sport', 'athletics', 'cricket', 'football', 'badminton', 'volleyball', 'chess'],
  CULTURAL: ['culture', 'music', 'dance', 'drama', 'fine arts', 'literary', 'fest'],
  ACADEMIC: ['academics', 'scholarship', 'merit', 'rank', 'olympiad', 'quiz'],
  NON_TECHNICAL: ['non technical', 'extra curricular', 'co curricular', 'leadership', 'social service'],
}

export interface AchievementCategoryConfigLike {
  id?: string
  code: string
  name: string
  subcategories: string[]
  isActive?: boolean
  sortOrder?: number
}

/**
 * Builds shared ClassificationOption DTOs directly from institution AchievementCategoryConfig rows.
 * - Never mutates persisted codes.
 * - Preserves `legacyCode` visibly when editing historical records (even if inactive or removed).
 * - Filters inactive categories out when `forNewRecord` is true.
 */
export function buildAchievementCategoryOptions(
  configs: readonly AchievementCategoryConfigLike[],
  options: { forNewRecord?: boolean; legacyCode?: string | null } = {},
): ClassificationOption[] {
  const result: ClassificationOption[] = []
  const seen = new Set<string>()
  const legacyUpper = options.legacyCode?.trim().toUpperCase() || null

  for (const cfg of configs) {
    const isActive = cfg.isActive !== false
    const codeUpper = cfg.code.trim().toUpperCase()
    const isSelectedLegacy = Boolean(legacyUpper && codeUpper === legacyUpper && !isActive)
    if (options.forNewRecord && !isActive && !isSelectedLegacy) continue
    if (seen.has(cfg.code)) continue
    seen.add(cfg.code)

    const group = inferAchievementGroup(cfg.code, cfg.name)
    result.push({
      id: cfg.id ?? `ach_cat:${cfg.code}`,
      code: cfg.code,
      label: isSelectedLegacy ? `${cfg.name} (Inactive / Legacy)` : cfg.name,
      domain: 'INSTITUTION_CONFIGURABLE',
      groupCode: group.code,
      groupLabel: group.label,
      subcategories: [...cfg.subcategories],
      aliases: ACHIEVEMENT_ALIASES[codeUpper] ?? [cfg.name],
      sortOrder: cfg.sortOrder ?? 100,
      isActive,
      isSystemManaged: false,
      businessValue: cfg.code,
      ...(isSelectedLegacy ? { isLegacy: true } : {}),
    })
  }

  if (options.legacyCode?.trim() && !configs.some((c) => c.code.trim().toUpperCase() === legacyUpper)) {
    const code = options.legacyCode.trim()
    const group = inferAchievementGroup(code, code)
    result.push({
      id: `ach_cat_legacy:${code}`,
      code,
      label: `${code} (Legacy)`,
      domain: 'INSTITUTION_CONFIGURABLE',
      groupCode: group.code,
      groupLabel: group.label,
      subcategories: [],
      aliases: [code],
      sortOrder: 999,
      isActive: false,
      isSystemManaged: false,
      businessValue: code,
      isLegacy: true,
    })
  }

  return result.sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label))
}

export const PARTICIPATION_LEVEL_OPTIONS: readonly ClassificationOption[] = [
  { id: 'lvl:INSTITUTIONAL', code: 'INSTITUTIONAL', label: 'Institutional', domain: 'SYSTEM_BUSINESS_TYPE', aliases: ['college', 'campus', 'internal'], sortOrder: 10, isActive: true, isSystemManaged: true, businessValue: 'INSTITUTIONAL' },
  { id: 'lvl:STATE', code: 'STATE', label: 'State / Regional', domain: 'SYSTEM_BUSINESS_TYPE', aliases: ['state', 'regional', 'zonal', 'university'], sortOrder: 20, isActive: true, isSystemManaged: true, businessValue: 'STATE' },
  { id: 'lvl:NATIONAL', code: 'NATIONAL', label: 'National', domain: 'SYSTEM_BUSINESS_TYPE', aliases: ['india', 'national', 'sih'], sortOrder: 30, isActive: true, isSystemManaged: true, businessValue: 'NATIONAL' },
  { id: 'lvl:INTERNATIONAL', code: 'INTERNATIONAL', label: 'International', domain: 'SYSTEM_BUSINESS_TYPE', aliases: ['global', 'world', 'international'], sortOrder: 40, isActive: true, isSystemManaged: true, businessValue: 'INTERNATIONAL' },
]

export const ACHIEVEMENT_RESULT_OPTIONS: readonly ClassificationOption[] = [
  { id: 'res:PARTICIPATION', code: 'PARTICIPATION', label: 'Participation', domain: 'SYSTEM_BUSINESS_TYPE', aliases: ['participant', 'attended', 'certificate'], sortOrder: 10, isActive: true, isSystemManaged: true, businessValue: 'PARTICIPATION' },
  { id: 'res:WINNER', code: 'WINNER', label: 'Winner', domain: 'SYSTEM_BUSINESS_TYPE', aliases: ['won', 'first', 'rank', 'award', 'prize', 'finalist'], sortOrder: 20, isActive: true, isSystemManaged: true, businessValue: 'WINNER' },
]

// ────────────────────────────────────────────────────────────
// 2. EVENT CATEGORIES (derived from EventCategoryConfig)
// ────────────────────────────────────────────────────────────

export interface EventCategoryConfigLike {
  id?: string
  code: string
  label: string
  subcategories: string[]
  isActive?: boolean
}

export function buildEventCategoryOptions(
  configs: readonly EventCategoryConfigLike[],
  options: { forNewRecord?: boolean; legacyCode?: string | null } = {},
): ClassificationOption[] {
  const result: ClassificationOption[] = []
  const seen = new Set<string>()
  const legacyUpper = options.legacyCode?.trim().toUpperCase() || null

  configs.forEach((cfg, idx) => {
    const isActive = cfg.isActive !== false
    const codeUpper = cfg.code.trim().toUpperCase()
    const isSelectedLegacy = Boolean(legacyUpper && codeUpper === legacyUpper && !isActive)
    if (options.forNewRecord && !isActive && !isSelectedLegacy) return
    if (seen.has(cfg.code)) return
    seen.add(cfg.code)

    result.push({
      id: cfg.id ?? `evt_cat:${cfg.code}`,
      code: cfg.code,
      label: isSelectedLegacy ? `${cfg.label} (Inactive / Legacy)` : cfg.label,
      domain: 'INSTITUTION_CONFIGURABLE',
      subcategories: [...cfg.subcategories],
      aliases: [cfg.label, cfg.code, ...(ACHIEVEMENT_ALIASES[codeUpper] ?? [])],
      sortOrder: (idx + 1) * 10,
      isActive,
      isSystemManaged: false,
      businessValue: cfg.code,
      ...(isSelectedLegacy ? { isLegacy: true } : {}),
    })
  })

  if (options.legacyCode?.trim() && !configs.some((c) => c.code.trim().toUpperCase() === legacyUpper)) {
    const code = options.legacyCode.trim()
    result.push({
      id: `evt_cat_legacy:${code}`,
      code,
      label: `${code} (Legacy)`,
      domain: 'INSTITUTION_CONFIGURABLE',
      subcategories: [],
      aliases: [code],
      sortOrder: 999,
      isActive: false,
      isSystemManaged: false,
      businessValue: code,
      isLegacy: true,
    })
  }

  return result
}

// ────────────────────────────────────────────────────────────
// 3. FACULTY DEVELOPMENT PROGRAM TYPES & MODES (Pilot #5)
// ────────────────────────────────────────────────────────────

export const FACULTY_FDP_PROGRAM_TYPE_OPTIONS: readonly ClassificationOption[] = [
  { id: 'fdp_type:FDP', code: 'FDP', label: 'FDP (Faculty Development Program)', domain: 'SYSTEM_BUSINESS_TYPE', groupCode: 'PROFESSIONAL_DEV', groupLabel: 'Faculty Development', aliases: ['fdp', 'faculty development programme', 'aicte fdp'], sortOrder: 10, isActive: true, isSystemManaged: true, businessValue: 'FDP' },
  { id: 'fdp_type:STTP', code: 'STTP', label: 'STTP (Short Term Training)', domain: 'SYSTEM_BUSINESS_TYPE', groupCode: 'PROFESSIONAL_DEV', groupLabel: 'Faculty Development', aliases: ['sttp', 'short term training programme'], sortOrder: 20, isActive: true, isSystemManaged: true, businessValue: 'STTP' },
  { id: 'fdp_type:WORKSHOP', code: 'WORKSHOP', label: 'Workshop', domain: 'SYSTEM_BUSINESS_TYPE', groupCode: 'PROFESSIONAL_DEV', groupLabel: 'Faculty Development', aliases: ['hands on', 'bootcamp', 'lab workshop'], sortOrder: 30, isActive: true, isSystemManaged: true, businessValue: 'WORKSHOP' },
  { id: 'fdp_type:SEMINAR', code: 'SEMINAR', label: 'Seminar', domain: 'SYSTEM_BUSINESS_TYPE', groupCode: 'PROFESSIONAL_DEV', groupLabel: 'Faculty Development', aliases: ['webinar', 'symposium', 'colloquium'], sortOrder: 40, isActive: true, isSystemManaged: true, businessValue: 'SEMINAR' },
  { id: 'fdp_type:CONFERENCE', code: 'CONFERENCE', label: 'Conference', domain: 'SYSTEM_BUSINESS_TYPE', groupCode: 'RESEARCH_INNOVATION', groupLabel: 'Research & Academic Events', aliases: ['conf', 'ieee', 'national conference', 'international conference'], sortOrder: 50, isActive: true, isSystemManaged: true, businessValue: 'CONFERENCE' },
  { id: 'fdp_type:TRAINING', code: 'TRAINING', label: 'Professional Training', domain: 'SYSTEM_BUSINESS_TYPE', groupCode: 'PROFESSIONAL_DEV', groupLabel: 'Faculty Development', aliases: ['industrial training', 'certification training', 'upskilling'], sortOrder: 60, isActive: true, isSystemManaged: true, businessValue: 'TRAINING' },
]

export const FACULTY_FDP_MODE_OPTIONS: readonly ClassificationOption[] = [
  { id: 'fdp_mode:ONLINE', code: 'ONLINE', label: 'Online', domain: 'SYSTEM_BUSINESS_TYPE', aliases: ['virtual', 'remote', 'webinar'], sortOrder: 10, isActive: true, isSystemManaged: true, businessValue: 'ONLINE' },
  { id: 'fdp_mode:OFFLINE', code: 'OFFLINE', label: 'Offline', domain: 'SYSTEM_BUSINESS_TYPE', aliases: ['in person', 'onsite', 'physical'], sortOrder: 20, isActive: true, isSystemManaged: true, businessValue: 'OFFLINE' },
  { id: 'fdp_mode:HYBRID', code: 'HYBRID', label: 'Hybrid', domain: 'SYSTEM_BUSINESS_TYPE', aliases: ['blended', 'mixed'], sortOrder: 30, isActive: true, isSystemManaged: true, businessValue: 'HYBRID' },
]

export function buildFacultyFdpProgramTypeOptions(legacyCode?: string | null): ClassificationOption[] {
  const code = legacyCode?.trim()
  if (!code || FACULTY_FDP_PROGRAM_TYPE_OPTIONS.some((o) => o.code === code)) {
    return [...FACULTY_FDP_PROGRAM_TYPE_OPTIONS]
  }
  return [
    ...FACULTY_FDP_PROGRAM_TYPE_OPTIONS,
    {
      id: `fdp_type_legacy:${code}`,
      code,
      label: `${code} (Legacy)`,
      domain: 'SYSTEM_BUSINESS_TYPE',
      groupCode: 'PROFESSIONAL_DEV',
      groupLabel: 'Faculty Development',
      aliases: [code],
      sortOrder: 999,
      isActive: false,
      isSystemManaged: true,
      businessValue: code,
      isLegacy: true,
    },
  ]
}

// ────────────────────────────────────────────────────────────
// 4. ADMIN VERIFICATION ENTITY REGISTRY & GROUPS (15 types)
// ────────────────────────────────────────────────────────────

export const VERIFICATION_ENTITY_GROUPS: readonly ClassificationGroup[] = [
  { code: 'STUDENT_RECORDS', label: 'Student Records', sortOrder: 10 },
  { code: 'CAREER_PLACEMENTS', label: 'Career and Placements', sortOrder: 20 },
  { code: 'FACULTY_RECORDS', label: 'Faculty Records', sortOrder: 30 },
  { code: 'RESEARCH_IP', label: 'Research and Intellectual Property', sortOrder: 40 },
  { code: 'INSTITUTIONAL_ACTIVITIES', label: 'Institutional Activities', sortOrder: 50 },
]

export const VERIFICATION_ENTITY_OPTIONS: readonly ClassificationOption[] = [
  { id: 'ver:ACHIEVEMENT', code: 'ACHIEVEMENT', label: 'Student Achievements', domain: 'SYSTEM_BUSINESS_TYPE', groupCode: 'STUDENT_RECORDS', groupLabel: 'Student Records', aliases: ['student achievement', 'hackathon', 'sports', 'cultural', 'award'], sortOrder: 10, isActive: true, isSystemManaged: true, businessValue: 'ACHIEVEMENT' },
  { id: 'ver:CERTIFICATION', code: 'CERTIFICATION', label: 'Student Certifications', domain: 'SYSTEM_BUSINESS_TYPE', groupCode: 'STUDENT_RECORDS', groupLabel: 'Student Records', aliases: ['student certificate', 'certification', 'course certificate'], sortOrder: 20, isActive: true, isSystemManaged: true, businessValue: 'CERTIFICATION' },
  { id: 'ver:INTERNSHIP', code: 'INTERNSHIP', label: 'Student Internships', domain: 'SYSTEM_BUSINESS_TYPE', groupCode: 'STUDENT_RECORDS', groupLabel: 'Student Records', aliases: ['internship', 'ppo', 'training', 'industry'], sortOrder: 30, isActive: true, isSystemManaged: true, businessValue: 'INTERNSHIP' },
  { id: 'ver:PLACEMENT_OFFER', code: 'PLACEMENT_OFFER', label: 'Placement Offers', domain: 'SYSTEM_BUSINESS_TYPE', groupCode: 'CAREER_PLACEMENTS', groupLabel: 'Career and Placements', aliases: ['placement', 'job offer', 'campus recruitment', 'package'], sortOrder: 40, isActive: true, isSystemManaged: true, businessValue: 'PLACEMENT_OFFER' },
  { id: 'ver:GRADUATE_OUTCOME', code: 'GRADUATE_OUTCOME', label: 'Graduate Outcomes', domain: 'SYSTEM_BUSINESS_TYPE', groupCode: 'CAREER_PLACEMENTS', groupLabel: 'Career and Placements', aliases: ['higher studies', 'placement outcome', 'alumni', 'entrepreneurship'], sortOrder: 50, isActive: true, isSystemManaged: true, businessValue: 'GRADUATE_OUTCOME' },
  { id: 'ver:FACULTY_FDP', code: 'FACULTY_FDP', label: 'Faculty FDPs', domain: 'SYSTEM_BUSINESS_TYPE', groupCode: 'FACULTY_RECORDS', groupLabel: 'Faculty Records', aliases: ['fdp', 'sttp', 'workshop', 'seminar', 'professional development'], sortOrder: 60, isActive: true, isSystemManaged: true, businessValue: 'FACULTY_FDP' },
  { id: 'ver:FACULTY_CERTIFICATION', code: 'FACULTY_CERTIFICATION', label: 'Faculty Certifications', domain: 'SYSTEM_BUSINESS_TYPE', groupCode: 'FACULTY_RECORDS', groupLabel: 'Faculty Records', aliases: ['faculty certificate', 'certification', 'professional development'], sortOrder: 70, isActive: true, isSystemManaged: true, businessValue: 'FACULTY_CERTIFICATION' },
  { id: 'ver:RESEARCH_PAPER', code: 'RESEARCH_PAPER', label: 'Student Research Papers', domain: 'SYSTEM_BUSINESS_TYPE', groupCode: 'RESEARCH_IP', groupLabel: 'Research and Intellectual Property', aliases: ['student paper', 'publication', 'journal', 'conference paper'], sortOrder: 80, isActive: true, isSystemManaged: true, businessValue: 'RESEARCH_PAPER' },
  { id: 'ver:PATENT', code: 'PATENT', label: 'Student Patents', domain: 'SYSTEM_BUSINESS_TYPE', groupCode: 'RESEARCH_IP', groupLabel: 'Research and Intellectual Property', aliases: ['student patent', 'ip', 'invention', 'intellectual property'], sortOrder: 90, isActive: true, isSystemManaged: true, businessValue: 'PATENT' },
  { id: 'ver:FACULTY_RESEARCH_PAPER', code: 'FACULTY_RESEARCH_PAPER', label: 'Faculty Research Papers', domain: 'SYSTEM_BUSINESS_TYPE', groupCode: 'RESEARCH_IP', groupLabel: 'Research and Intellectual Property', aliases: ['faculty paper', 'publication', 'journal', 'scopus', 'wos'], sortOrder: 100, isActive: true, isSystemManaged: true, businessValue: 'FACULTY_RESEARCH_PAPER' },
  { id: 'ver:FACULTY_PATENT', code: 'FACULTY_PATENT', label: 'Faculty Patents', domain: 'SYSTEM_BUSINESS_TYPE', groupCode: 'RESEARCH_IP', groupLabel: 'Research and Intellectual Property', aliases: ['faculty patent', 'ip', 'invention', 'intellectual property'], sortOrder: 110, isActive: true, isSystemManaged: true, businessValue: 'FACULTY_PATENT' },
  { id: 'ver:CANONICAL_PUBLICATION', code: 'CANONICAL_PUBLICATION', label: 'Faculty Publications (Canonical)', domain: 'SYSTEM_BUSINESS_TYPE', groupCode: 'RESEARCH_IP', groupLabel: 'Research and Intellectual Property', aliases: ['canonical publication', 'doi', 'paper', 'research output'], sortOrder: 120, isActive: true, isSystemManaged: true, businessValue: 'CANONICAL_PUBLICATION' },
  { id: 'ver:FACULTY_GRANT', code: 'FACULTY_GRANT', label: 'Faculty Grants', domain: 'SYSTEM_BUSINESS_TYPE', groupCode: 'RESEARCH_IP', groupLabel: 'Research and Intellectual Property', aliases: ['grant', 'funding', 'sponsored research', 'aicte', 'dst'], sortOrder: 130, isActive: true, isSystemManaged: true, businessValue: 'FACULTY_GRANT' },
  { id: 'ver:FACULTY_CONSULTANCY', code: 'FACULTY_CONSULTANCY', label: 'Faculty Consultancy', domain: 'SYSTEM_BUSINESS_TYPE', groupCode: 'INSTITUTIONAL_ACTIVITIES', groupLabel: 'Institutional Activities', aliases: ['consultancy', 'industry project', 'advisory'], sortOrder: 140, isActive: true, isSystemManaged: true, businessValue: 'FACULTY_CONSULTANCY' },
  { id: 'ver:FACULTY_CONTRIBUTION', code: 'FACULTY_CONTRIBUTION', label: 'Faculty Contributions', domain: 'SYSTEM_BUSINESS_TYPE', groupCode: 'INSTITUTIONAL_ACTIVITIES', groupLabel: 'Institutional Activities', aliases: ['contribution', 'institutional activity', 'committee', 'outreach'], sortOrder: 150, isActive: true, isSystemManaged: true, businessValue: 'FACULTY_CONTRIBUTION' },
]

// ────────────────────────────────────────────────────────────
// 5. REPORT DISCOVERY CLASSIFICATION (derived from REPORT_REGISTRY)
// ────────────────────────────────────────────────────────────

export const REPORT_DISCOVERY_GROUPS: readonly ClassificationGroup[] = [
  { code: 'STUDENT_ACADEMICS', label: 'Student Academics', sortOrder: 10 },
  { code: 'ACHIEVEMENTS_ACTIVITIES', label: 'Achievements and Activities', sortOrder: 20 },
  { code: 'CAREER_PLACEMENTS', label: 'Career and Placements', sortOrder: 30 },
  { code: 'FACULTY_DEVELOPMENT', label: 'Faculty Development', sortOrder: 40 },
  { code: 'RESEARCH_INNOVATION', label: 'Research and Innovation', sortOrder: 50 },
  { code: 'EVENTS_PARTICIPATION', label: 'Events and Participation', sortOrder: 60 },
  { code: 'GOVERNANCE_QUALITY', label: 'Governance and Data Quality', sortOrder: 70 },
]

const REPORT_GROUP_MAP: Record<ReportEntityType, string> = {
  STUDENT_ACADEMICS: 'STUDENT_ACADEMICS',
  ACHIEVEMENTS: 'ACHIEVEMENTS_ACTIVITIES',
  SPORTS_CULTURAL: 'ACHIEVEMENTS_ACTIVITIES',
  HACKATHONS: 'ACHIEVEMENTS_ACTIVITIES',
  CERTIFICATIONS: 'ACHIEVEMENTS_ACTIVITIES',
  INTERNSHIPS: 'CAREER_PLACEMENTS',
  PLACEMENTS: 'CAREER_PLACEMENTS',
  HIGHER_EDUCATION: 'CAREER_PLACEMENTS',
  FACULTY_QUALIFICATIONS: 'FACULTY_DEVELOPMENT',
  FACULTY_EXPERIENCE: 'FACULTY_DEVELOPMENT',
  FACULTY_FDPS: 'FACULTY_DEVELOPMENT',
  FACULTY_WORKLOAD: 'FACULTY_DEVELOPMENT',
  RESEARCH_PUBLICATIONS: 'RESEARCH_INNOVATION',
  FACULTY_CONSULTANCY: 'RESEARCH_INNOVATION',
  CERT_RESEARCH_PATENT: 'RESEARCH_INNOVATION',
  EVENTS: 'EVENTS_PARTICIPATION',
  VERIFICATION_AGING: 'GOVERNANCE_QUALITY',
  COMPLETENESS_LAGGARDS: 'GOVERNANCE_QUALITY',
  CRITERION_COVERAGE: 'GOVERNANCE_QUALITY',
  DATA_QUALITY: 'GOVERNANCE_QUALITY',
}

const REPORT_ALIASES: Partial<Record<ReportEntityType, readonly string[]>> = {
  STUDENT_ACADEMICS: ['sgpa', 'cgpa', 'backlogs', 'semester grades', 'progression'],
  ACHIEVEMENTS: ['co curricular', 'awards', 'student awards', 'activities'],
  SPORTS_CULTURAL: ['sports', 'cultural', 'athletics', 'arts'],
  HACKATHONS: ['hackathon', 'technical competition', 'innovation participation', 'coding'],
  CERTIFICATIONS: ['certificate', 'certifications', 'courses', 'mooc'],
  INTERNSHIPS: ['internship', 'ppo', 'summer training', 'industry'],
  PLACEMENTS: ['placement offers', 'placed students', 'recruitment', 'career outcomes', 'package'],
  HIGHER_EDUCATION: ['higher studies', 'ms', 'mtech', 'gate', 'entrepreneurship', 'graduate outcome'],
  FACULTY_QUALIFICATIONS: ['phd', 'degrees', 'education', 'faculty qualification'],
  FACULTY_EXPERIENCE: ['teaching experience', 'industry experience', 'tenure'],
  RESEARCH_PUBLICATIONS: ['faculty publications', 'research output', 'research papers', 'doi', 'scopus'],
  FACULTY_FDPS: ['fdp', 'sttp', 'workshop', 'training', 'faculty development'],
  FACULTY_CONSULTANCY: ['consultancy', 'industry consultancy', 'grants'],
  FACULTY_WORKLOAD: ['teaching load', 'courses taught', 'hours per week'],
  EVENTS: ['event attendance', 'confirmed participants', 'workshops', 'seminars'],
  CERT_RESEARCH_PATENT: ['patent', 'certifications', 'research summary', 'ip'],
  VERIFICATION_AGING: ['pending queue', 'overdue', 'sla', 'verification backlog'],
  COMPLETENESS_LAGGARDS: ['profile completeness', 'missing fields', 'incomplete profiles'],
  CRITERION_COVERAGE: ['naac', 'nba', 'accreditation', 'criteria'],
  DATA_QUALITY: ['missing dates', 'duplicates', 'anomalies', 'quality audit'],
}

const groupLabelByCode = new Map(REPORT_DISCOVERY_GROUPS.map((g) => [g.code, g.label]))

export const REPORT_DISCOVERY_OPTIONS: readonly ClassificationOption[] = Object.values(REPORT_REGISTRY).map(
  (entry, idx) => {
    const groupCode = REPORT_GROUP_MAP[entry.id] ?? 'GOVERNANCE_QUALITY'
    return {
      id: `report:${entry.id}`,
      code: entry.id,
      label: entry.label,
      description: entry.description,
      domain: 'REPORT_DEFINITION',
      groupCode,
      groupLabel: groupLabelByCode.get(groupCode) ?? entry.category,
      aliases: REPORT_ALIASES[entry.id] ?? [entry.label, entry.category],
      sortOrder: (idx + 1) * 10,
      isActive: true,
      isSystemManaged: true,
      businessValue: entry.id,
      countingUnit: entry.countingUnit,
    }
  },
)

export const REPORT_PACKAGE_DISCOVERY_OPTIONS: readonly ClassificationOption[] = REPORT_PACKAGE_KEYS.map(
  (key, idx) => {
    const pkg = REPORT_PACKAGES[key]
    return {
      id: `report_pkg:${pkg.key}`,
      code: pkg.key,
      label: pkg.label,
      description: pkg.description,
      domain: 'REPORT_DEFINITION',
      groupCode: pkg.scopeType,
      groupLabel: pkg.category,
      aliases: [pkg.label, pkg.category, pkg.scopeType, ...pkg.sections.map((s) => s.label)],
      sortOrder: (idx + 1) * 10,
      isActive: true,
      isSystemManaged: true,
      businessValue: pkg.key,
    }
  },
)

// ────────────────────────────────────────────────────────────
// 6. REPORT FILTER DEFINITION FOUNDATION (derived from allowedFilters)
// ────────────────────────────────────────────────────────────

function presetsSupporting(filterKey: ReportFilterKey): ReportEntityType[] {
  return (Object.values(REPORT_REGISTRY)
    .filter((entry) => entry.allowedFilters.includes(filterKey))
    .map((entry) => entry.id))
}

export const REPORT_FILTER_DEFINITIONS: Record<ReportFilterKey, ReportFilterDefinition> = {
  academicYearId: {
    key: 'academicYearId',
    label: 'Academic Year',
    controlType: 'select',
    optionProvider: 'academicYears',
    resetValue: { academicYearId: undefined, academicYearIds: undefined },
    description: 'Intersect report activity dates with selected institution academic year(s).',
    applicablePresets: presetsSupporting('academicYearId'),
    formatSelectedLabel: (v) => (typeof v === 'string' && v.trim() ? `Academic Year: ${v}` : null),
  },
  dateRange: {
    key: 'dateRange',
    label: 'Date Range',
    controlType: 'date-range',
    optionProvider: 'none',
    resetValue: { dateFrom: undefined, dateTo: undefined },
    description: 'Explicit start/end date bounds intersected with any selected academic year.',
    applicablePresets: presetsSupporting('dateRange'),
    formatSelectedLabel: (v) => {
      if (!v || typeof v !== 'object') return null
      const { dateFrom, dateTo } = v as { dateFrom?: string; dateTo?: string }
      if (!dateFrom && !dateTo) return null
      return `${dateFrom || 'Start'} to ${dateTo || 'Present'}`
    },
  },
  departmentId: {
    key: 'departmentId',
    label: 'Department',
    controlType: 'select',
    optionProvider: 'departments',
    resetValue: { departmentId: undefined, departmentIds: undefined },
    description: 'Restrict records to authorized department(s).',
    applicablePresets: presetsSupporting('departmentId'),
    formatSelectedLabel: (v) => (typeof v === 'string' && v.trim() ? `Department: ${v}` : null),
  },
  courseId: {
    key: 'courseId',
    label: 'Course / Program',
    controlType: 'select',
    optionProvider: 'courses',
    resetValue: { courseId: undefined },
    dependencies: ['departmentId'],
    applicablePresets: presetsSupporting('courseId'),
    formatSelectedLabel: (v) => (typeof v === 'string' && v.trim() ? `Course: ${v}` : null),
  },
  batchYear: {
    key: 'batchYear',
    label: 'Batch Year',
    controlType: 'number',
    optionProvider: 'batchYears',
    resetValue: { batchYear: undefined },
    applicablePresets: presetsSupporting('batchYear'),
    formatSelectedLabel: (v) => (v !== undefined && v !== null && String(v).trim() ? `Batch: ${v}` : null),
  },
  semester: {
    key: 'semester',
    label: 'Semester',
    controlType: 'select',
    optionProvider: 'semesters',
    resetValue: { semester: undefined },
    applicablePresets: presetsSupporting('semester'),
    formatSelectedLabel: (v) => (v !== undefined && v !== null && String(v).trim() ? `Semester ${v}` : null),
  },
  categoryCode: {
    key: 'categoryCode',
    label: 'Category',
    controlType: 'select',
    optionProvider: 'achievementCategories',
    resetValue: { categoryCode: undefined },
    applicablePresets: presetsSupporting('categoryCode'),
    formatSelectedLabel: (v) => (typeof v === 'string' && v.trim() ? `Category: ${v}` : null),
  },
  eventType: {
    key: 'eventType',
    label: 'Event Type',
    controlType: 'select',
    optionProvider: 'eventTypes',
    resetValue: { eventType: undefined },
    applicablePresets: presetsSupporting('eventType'),
    formatSelectedLabel: (v) => (typeof v === 'string' && v.trim() ? `Event Type: ${v}` : null),
  },
  participationLevel: {
    key: 'participationLevel',
    label: 'Participation Level',
    controlType: 'select',
    optionProvider: 'participationLevels',
    resetValue: { participationLevel: undefined },
    applicablePresets: presetsSupporting('participationLevel'),
    formatSelectedLabel: (v) => (typeof v === 'string' && v.trim() ? `Level: ${v}` : null),
  },
  result: {
    key: 'result',
    label: 'Result / Outcome',
    controlType: 'select',
    optionProvider: 'achievementResults',
    resetValue: { result: undefined },
    applicablePresets: presetsSupporting('result'),
    formatSelectedLabel: (v) => (typeof v === 'string' && v.trim() ? `Result: ${v}` : null),
  },
  verificationStatus: {
    key: 'verificationStatus',
    label: 'Verification Status',
    controlType: 'select',
    optionProvider: 'verificationStatuses',
    resetValue: { verificationStatus: undefined },
    applicablePresets: presetsSupporting('verificationStatus'),
    formatSelectedLabel: (v) => (typeof v === 'string' && v.trim() ? `Status: ${v}` : null),
  },
  includeUnverified: {
    key: 'includeUnverified',
    label: 'Include Unverified (Provisional)',
    controlType: 'checkbox',
    optionProvider: 'none',
    resetValue: { includeUnverified: undefined },
    applicablePresets: presetsSupporting('includeUnverified'),
    formatSelectedLabel: (v) => (v === true ? 'Includes unverified records' : null),
  },
  threshold: {
    key: 'threshold',
    label: 'Completeness Threshold (%)',
    controlType: 'number',
    optionProvider: 'none',
    resetValue: { threshold: undefined },
    applicablePresets: presetsSupporting('threshold'),
    formatSelectedLabel: (v) => (typeof v === 'number' ? `Threshold: < ${v}%` : null),
  },
}

/**
 * Returns strictly the filter definitions supported by the specified report preset.
 */
export function getSupportedReportFilterDefs(entityType: ReportEntityType): ReportFilterDefinition[] {
  const entry = REPORT_REGISTRY[entityType]
  if (!entry) return []
  return entry.allowedFilters.map((key) => REPORT_FILTER_DEFINITIONS[key])
}
