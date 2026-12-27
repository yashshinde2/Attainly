export const PUBLIC_EVENT_RECORD_TYPES = [
  'ADMIN_EVENT_ANNOUNCEMENT',
  'ADMIN_EVENT_HIGHLIGHTS',
] as const

export type PublicEventRecordType = (typeof PUBLIC_EVENT_RECORD_TYPES)[number]

export type EventRegistrationState =
  | 'INSTITUTION_LOGIN_REQUIRED'
  | 'EXTERNAL_REGISTRATION'
  | 'DEADLINE_PASSED'
  | 'CAPACITY_REACHED'
  | 'CANCELLED'
  | 'CLOSED'

export type EventCaptionStyle = 'professional' | 'short' | 'celebratory'

export type EventCaptionTemplate =
  | 'announcement'
  | 'registrations_open'
  | 'registration_reminder'
  | 'closing_soon'
  | 'last_day'
  | 'completed'
  | 'winner_announcement'
  | 'highlights'
  | 'cancelled'

export interface PublicEventStats {
  registrations: number
  confirmedAttendance: number
  uniqueParticipants: number
  teams: number
  confirmedTeams: number
  winnersCount: number
}

export interface PublicEventMediaItem {
  id: string
  kind: 'POSTER' | 'PHOTO'
  mediaUrl: string
  isCover: boolean
  caption: string | null
  altText: string
}

export interface PublicEventWinnerItem {
  displayName: string
  position: string
  teamName: string | null
  departmentName: string | null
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
  externalRegistrationUrl: string | null
  venue: string | null
  description: string | null
  completionSummary: string | null
  departmentName: string | null
  institutionName: string | null
  eligibilitySummary: string
  stats: PublicEventStats | null
  poster: PublicEventMediaItem | null
  photos: PublicEventMediaItem[]
  winners: PublicEventWinnerItem[]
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
  showRecipientName: boolean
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

/**
 * Strict server-and-client HTTPS URL validator for approved external registration links.
 * Blocks javascript:, data:, http:, embedded credentials, localhost, and private IPv4 ranges.
 */
export function isSafeHttpsExternalUrl(raw: string | null | undefined): boolean {
  if (!raw) return false
  const trimmed = raw.trim()
  if (trimmed.length > 500) return false
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return false
  }
  if (parsed.protocol !== 'https:') return false
  if (parsed.username || parsed.password) return false
  const host = parsed.hostname.toLowerCase()
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    return false
  }
  return host.includes('.')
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
 * Deterministic event caption engine supporting all 9 Sprint 8.5B templates.
 * Never invents scarcity, participation counts, rankings, sponsors, or achievements.
 */
export function generateEventShareCaption(params: {
  recordType: PublicEventRecordType
  template?: EventCaptionTemplate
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
  winners?: PublicEventWinnerItem[]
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

  const effectiveTemplate: EventCaptionTemplate =
    params.eventStatus === 'CANCELLED'
      ? 'cancelled'
      : params.template ?? (params.recordType === 'ADMIN_EVENT_HIGHLIGHTS' ? 'highlights' : 'announcement')

  if (effectiveTemplate === 'cancelled') {
    return `Update: "${title}"${dateLabel ? ` scheduled for ${dateLabel}` : ''}${inst ? ` at ${inst}` : ''} has been cancelled.\n\nDetails: ${params.publicUrl}\n\n${tag}`
  }

  if (effectiveTemplate === 'winner_announcement') {
    const winList = (params.winners ?? []).slice(0, 5)
    const winText =
      winList.length > 0
        ? `\n${winList.map((w) => `- ${w.position}: ${w.displayName}${w.teamName ? ` (${w.teamName})` : ''}`).join('\n')}`
        : ''
    return `Congratulations to the winners of "${title}"${inst ? ` at ${inst}` : ''}!${winText}\n\nEvent highlights: ${params.publicUrl}\n\n${tag}`
  }

  if (effectiveTemplate === 'completed' || effectiveTemplate === 'highlights' || params.recordType === 'ADMIN_EVENT_HIGHLIGHTS') {
    const statsBit =
      params.showStats !== false && params.stats && params.stats.confirmedAttendance > 0
        ? ` Confirmed attendance: ${params.stats.confirmedAttendance} participant${params.stats.confirmedAttendance === 1 ? '' : 's'}${params.stats.confirmedTeams > 0 ? ` across ${params.stats.confirmedTeams} participating team${params.stats.confirmedTeams === 1 ? '' : 's'}` : ''}.`
        : ''
    if (params.style === 'short' || effectiveTemplate === 'completed') {
      return `Highlights from "${title}"${inst ? ` at ${inst}` : ''}.${statsBit}\n\nSummary: ${params.publicUrl}\n\n${tag}`
    }
    if (params.style === 'celebratory') {
      return `What a memorable edition of "${title}"${inst ? ` at ${inst}` : ''}!${statsBit} Thank you to all participants and coordinators.\n\nView highlights: ${params.publicUrl}\n\n${tag}`
    }
    return `We are pleased to share the highlights from "${title}"${dateLabel ? ` (${dateLabel})` : ''}${inst ? ` organized by ${inst}` : ''}.${statsBit}\n\nEvent summary: ${params.publicUrl}\n\n${tag}`
  }

  const whenWhere = [dateLabel, venue].filter(Boolean).join(' · ')
  const deadlineText = deadlineLabel ? ` Registration deadline: ${deadlineLabel}.` : ''

  if (effectiveTemplate === 'registrations_open') {
    return `Registrations are now open for "${title}"${whenWhere ? ` (${whenWhere})` : ''}.${deadlineText}\n\nRegister via event page: ${params.publicUrl}\n\n${tag}`
  }
  if (effectiveTemplate === 'registration_reminder') {
    return `Reminder: Don't miss "${title}"${whenWhere ? ` on ${whenWhere}` : ''}.${deadlineText}\n\nEvent details: ${params.publicUrl}\n\n${tag}`
  }
  if (effectiveTemplate === 'closing_soon') {
    return `Registration closing soon for "${title}"${deadlineLabel ? ` — deadline ${deadlineLabel}` : ''}.\n\nView details: ${params.publicUrl}\n\n${tag}`
  }
  if (effectiveTemplate === 'last_day') {
    return `Last day to register for "${title}"${deadlineLabel ? ` (${deadlineLabel})` : ''}${inst ? ` at ${inst}` : ''}.\n\nEvent page: ${params.publicUrl}\n\n${tag}`
  }

  if (params.style === 'short') {
    return `Upcoming: "${title}"${whenWhere ? ` (${whenWhere})` : ''}.${deadlineText}\n\nDetails: ${params.publicUrl}\n\n${tag}`
  }
  if (params.style === 'celebratory') {
    return `Excited to announce "${title}"${inst ? ` at ${inst}` : ''}!${whenWhere ? ` Join us: ${whenWhere}.` : ''}${deadlineText}\n\nEvent page: ${params.publicUrl}\n\n${tag}`
  }
  return `${inst ? `${inst} is` : 'We are'} pleased to announce "${title}"${whenWhere ? `, taking place ${whenWhere}` : ''}.${deadlineText}\n\nEvent details: ${params.publicUrl}\n\n${tag}`
}
