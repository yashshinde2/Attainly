export const PUBLIC_EVENT_RECORD_TYPES = [
  'ADMIN_EVENT_ANNOUNCEMENT',
  'ADMIN_EVENT_HIGHLIGHTS',
] as const

export type PublicEventRecordType = (typeof PUBLIC_EVENT_RECORD_TYPES)[number]

export type EventRegistrationState =
  | 'INSTITUTION_LOGIN_REQUIRED'
  | 'DEADLINE_PASSED'
  | 'CAPACITY_REACHED'
  | 'CANCELLED'
  | 'CLOSED'

export type EventCaptionStyle = 'professional' | 'short' | 'celebratory'

export interface PublicEventStats {
  registrations: number
  confirmedAttendance: number
  uniqueParticipants: number
  teams: number          // registered teams (at least 1 non-cancelled registration)
  confirmedTeams: number // participating teams (at least 1 confirmed/present attendee)
  winnersCount: number
}

export interface PublicEventProjection {
  state: 'VALID' | 'REVOKED' | 'DISABLED' | 'EXPIRED' | 'NOT_FOUND' | 'UNAVAILABLE'
  recordType: PublicEventRecordType
  verificationRef: string
  eventStatus: string
  title: string
  categoryLabel: string
  mode: string
  level: string
  startsAtIso: string
  endsAtIso: string
  registrationDeadlineIso: string | null
  registrationState: EventRegistrationState
  venue: string | null
  description: string | null
  completionSummary: string | null
  departmentName: string | null
  institutionName: string | null
  eligibilitySummary: string
  stats: PublicEventStats | null
}

export interface AdminEventShareDTO {
  id: string
  recordType: PublicEventRecordType
  eventId: string
  publicToken: string
  publicUrl: string
  verificationRef: string
  status: 'ACTIVE' | 'DISABLED' | 'REVOKED'
  showInstitutionName: boolean
  showDescription: boolean
  showRecipientName: boolean // reused as "showStats" for completed event highlights
  consentedAt: string
}

export interface AdminEventSharePreviewDTO {
  eligible: boolean
  ineligibilityReason: string | null
  recordType: PublicEventRecordType
  eventId: string
  eventStatus: string
  title: string
  categoryLabel: string
  startsAtIso: string
  endsAtIso: string
  registrationDeadlineIso: string | null
  venue: string | null
  mode: string
  description: string | null
  completionSummary: string | null
  departmentName: string | null
  institutionName: string
  registrationState: EventRegistrationState
  stats: PublicEventStats
}

function cleanText(raw: string | null | undefined): string {
  if (!raw) return ''
  return raw.replace(/\s+([,.;:!?])/g, '$1').replace(/\s{2,}/g, ' ').trim()
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  })
}

/**
 * Deterministic event caption generator (zero AI APIs).
 * Never invents participant counts, rankings, guest details, or sponsors.
 */
export function generateEventShareCaption(params: {
  recordType: PublicEventRecordType
  title: string
  categoryLabel: string
  eventStatus: string
  startsAtIso: string
  registrationDeadlineIso?: string | null
  venue?: string | null
  institutionName?: string | null
  departmentName?: string | null
  showInstitutionName?: boolean
  showStats?: boolean
  stats?: PublicEventStats | null
  publicUrl: string
  style: EventCaptionStyle
}): string {
  const title = cleanText(params.title)
  const inst = params.showInstitutionName !== false ? cleanText(params.institutionName) : ''
  const venue = cleanText(params.venue)
  const dateLabel = formatShortDate(params.startsAtIso)
  const deadlineLabel = formatShortDate(params.registrationDeadlineIso)
  const catLower = `${params.categoryLabel} ${title}`.toLowerCase()
  const tag = /hackathon/.test(catLower)
    ? '#Hackathon #Innovation #CampusEvents'
    : /workshop|bootcamp|fdp/.test(catLower)
      ? '#Workshop #SkillDevelopment #HigherEducation'
      : /sport/.test(catLower)
        ? '#Sports #CampusLife #Athletics'
        : /cultural|fest/.test(catLower)
          ? '#CulturalEvent #CampusLife #Creativity'
          : /seminar|conference/.test(catLower)
            ? '#Conference #Academia #KnowledgeSharing'
            : /industrial/.test(catLower)
              ? '#IndustrialVisit #ExperientialLearning #Engineering'
              : '#CampusEvents #HigherEducation #Community'

  if (params.eventStatus === 'CANCELLED') {
    return `Update: "${title}"${dateLabel ? ` scheduled for ${dateLabel}` : ''}${inst ? ` at ${inst}` : ''} has been cancelled.\n\nDetails: ${params.publicUrl}\n\n${tag}`
  }

  if (params.recordType === 'ADMIN_EVENT_HIGHLIGHTS') {
    const statsBit =
      params.showStats !== false && params.stats && params.stats.confirmedAttendance > 0
        ? ` Confirmed attendance: ${params.stats.confirmedAttendance} participant${params.stats.confirmedAttendance === 1 ? '' : 's'}${params.stats.teams > 0 ? ` across ${params.stats.teams} team${params.stats.teams === 1 ? '' : 's'}` : ''}.`
        : ''
    if (params.style === 'short') {
      return `Highlights from "${title}"${inst ? ` at ${inst}` : ''}.${statsBit}\n\nSummary: ${params.publicUrl}\n\n${tag}`
    }
    if (params.style === 'celebratory') {
      return `What a memorable edition of "${title}"${inst ? ` at ${inst}` : ''}!${statsBit} Thank you to all participants and coordinators.\n\nView highlights: ${params.publicUrl}\n\n${tag}`
    }
    return `We are pleased to share the highlights from "${title}"${dateLabel ? ` (${dateLabel})` : ''}${inst ? ` organized by ${inst}` : ''}.${statsBit}\n\nEvent summary: ${params.publicUrl}\n\n${tag}`
  }

  // Upcoming event announcement
  const whenWhere = [dateLabel, venue].filter(Boolean).join(' · ')
  const deadlineText = deadlineLabel ? ` Registration deadline: ${deadlineLabel}.` : ''
  if (params.style === 'short') {
    return `Upcoming: "${title}"${whenWhere ? ` (${whenWhere})` : ''}.${deadlineText}\n\nDetails: ${params.publicUrl}\n\n${tag}`
  }
  if (params.style === 'celebratory') {
    return `Excited to announce "${title}"${inst ? ` at ${inst}` : ''}!${whenWhere ? ` Join us: ${whenWhere}.` : ''}${deadlineText}\n\nEvent page: ${params.publicUrl}\n\n${tag}`
  }
  return `${inst ? `${inst} is` : 'We are'} pleased to announce "${title}"${whenWhere ? `, taking place ${whenWhere}` : ''}.${deadlineText}\n\nEvent details: ${params.publicUrl}\n\n${tag}`
}
