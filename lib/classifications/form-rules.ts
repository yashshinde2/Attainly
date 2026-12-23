/**
 * Pure presentation rules keyed by stable classification codes (never editable labels).
 * Never hides required fields, never mutates business semantics, never clears user input.
 */
export interface AchievementFormRule {
  code: string
  titlePlaceholder: string
  guidance: string
  organizerPlaceholder: string
  resultPlaceholder: string
}

const GENERIC_ACHIEVEMENT_RULE: AchievementFormRule = {
  code: 'GENERIC',
  titlePlaceholder: 'e.g. Competition, Award, or Activity Title',
  guidance: 'Provide activity details, participation level, outcome, and supporting evidence for verification.',
  organizerPlaceholder: 'e.g. University / Professional Body',
  resultPlaceholder: 'e.g. 1st Place / Participation / Finalist',
}

const ACHIEVEMENT_RULES_BY_CODE: Record<string, AchievementFormRule> = {
  HACKATHON: {
    code: 'HACKATHON',
    titlePlaceholder: 'e.g. Smart India Hackathon Finalist',
    guidance: 'Emphasize competition name, team format, organizer, level, and final ranking.',
    organizerPlaceholder: 'e.g. Ministry of Education / IEEE / Devfolio',
    resultPlaceholder: 'e.g. Winner / Finalist / Top 5',
  },
  TECHNICAL: {
    code: 'TECHNICAL',
    titlePlaceholder: 'e.g. National Robotics Challenge / Code Sprint',
    guidance: 'Record the technical competition, coding challenge, or project expo with organizer and result.',
    organizerPlaceholder: 'e.g. ACM / IEEE / Host Institute',
    resultPlaceholder: 'e.g. 1st Place / Runner-up / Merit',
  },
  SPORTS: {
    code: 'SPORTS',
    titlePlaceholder: 'e.g. Inter-University Cricket Tournament',
    guidance: 'Specify the sport, individual or team format, competition level, and medal/rank.',
    organizerPlaceholder: 'e.g. AIU / State Sports Association',
    resultPlaceholder: 'e.g. Gold Medal / Semi-Finalist',
  },
  CULTURAL: {
    code: 'CULTURAL',
    titlePlaceholder: 'e.g. Youth Festival Classical Music',
    guidance: 'Highlight the cultural activity, organizer, participation format, and recognition.',
    organizerPlaceholder: 'e.g. University Cultural Committee',
    resultPlaceholder: 'e.g. Best Performer / 2nd Prize',
  },
  ACADEMIC: {
    code: 'ACADEMIC',
    titlePlaceholder: 'e.g. National Science Olympiad / Merit Scholar',
    guidance: 'Include assessment or competition details, awarding body, and rank or honor.',
    organizerPlaceholder: 'e.g. University / National Board',
    resultPlaceholder: 'e.g. Rank 1 / Distinction / Gold Scholar',
  },
  LEADERSHIP: {
    code: 'LEADERSHIP',
    titlePlaceholder: 'e.g. Student Council President / Club Lead',
    guidance: 'Describe the responsibility held, organization or club, and active duration.',
    organizerPlaceholder: 'e.g. Student Council / ACM Chapter',
    resultPlaceholder: 'e.g. President / Secretary / Lead',
  },
  SOCIAL_SERVICE: {
    code: 'SOCIAL_SERVICE',
    titlePlaceholder: 'e.g. NSS Rural Literacy Camp',
    guidance: 'Record the community activity, host organization, and measurable contribution.',
    organizerPlaceholder: 'e.g. NSS Unit / NGO Partner',
    resultPlaceholder: 'e.g. Volunteer / Coordinator / Certificate',
  },
}

/**
 * Looks up contextual presentation guidance by stable code; falls back to generic form for unknown custom codes.
 */
export function getAchievementFormRule(categoryCode: string | null | undefined): AchievementFormRule {
  const key = categoryCode?.trim().toUpperCase()
  if (!key) return GENERIC_ACHIEVEMENT_RULE
  return ACHIEVEMENT_RULES_BY_CODE[key] ?? GENERIC_ACHIEVEMENT_RULE
}

/**
 * Non-blocking free-text suggestions for common certificate issuers.
 * Users may enter any custom organization name.
 */
export const CERTIFICATE_ISSUER_SUGGESTIONS: readonly string[] = [
  'NPTEL / SWAYAM',
  'Coursera',
  'AWS Training & Certification',
  'Microsoft Learn',
  'Google Cloud',
  'IBM SkillsBuild',
  'Cisco Networking Academy',
  'Oracle Academy',
  'edX',
  'Udemy',
  'Meta',
  'DeepLearning.AI',
  'AICTE / ATAL',
  'IEEE',
  'ACM',
]

/**
 * Non-blocking free-text suggestions for faculty qualifications.
 * Preserves existing historical values untouched.
 */
export const FACULTY_QUALIFICATION_SUGGESTIONS: readonly string[] = [
  'Ph.D.',
  'Post-Doctoral Fellowship',
  'M.Tech',
  'M.E.',
  'M.Sc.',
  'M.Phil.',
  'MBA',
  'MCA',
  'B.Tech',
  'B.E.',
]
