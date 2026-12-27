import type { PublicVerificationRecordType } from './contracts'

export type CaptionStyle = 'professional' | 'short' | 'celebratory'

export type CaptionTemplateKey =
  | 'CERTIFICATION'
  | 'HACKATHON_WINNER'
  | 'HACKATHON_PARTICIPATION'
  | 'TECHNICAL_COMPETITION'
  | 'SPORTS'
  | 'CULTURAL'
  | 'WORKSHOP'
  | 'INTERNSHIP'
  | 'RESEARCH'
  | 'GENERAL'

export interface CaptionInput {
  recordType: PublicVerificationRecordType
  title: string
  issuingOrganization?: string | null
  categoryLabel?: string | null
  statusBadge?: string | null
  institutionName?: string | null
  showInstitutionName?: boolean
  publicUrl: string
  style: CaptionStyle
}

export function resolveCaptionTemplateKey(input: CaptionInput): CaptionTemplateKey {
  if (input.recordType === 'STUDENT_CERTIFICATION') return 'CERTIFICATION'
  const cat = (input.categoryLabel ?? '').toLowerCase()
  const title = input.title.toLowerCase()
  const status = (input.statusBadge ?? '').toLowerCase()
  const combined = `${cat} ${title}`

  if (/hackathon/.test(combined)) {
    if (/winner|1st|first|second|2nd|third|3rd|finalist|prize|rank/.test(status)) {
      return 'HACKATHON_WINNER'
    }
    return 'HACKATHON_PARTICIPATION'
  }
  if (/sport|athlet|tournament|cricket|football|badminton|chess/.test(combined)) return 'SPORTS'
  if (/cultural|music|dance|drama|art|debate|fest/.test(combined)) return 'CULTURAL'
  if (/workshop|bootcamp|seminar|webinar|fdp|training/.test(combined)) return 'WORKSHOP'
  if (/intern/.test(combined)) return 'INTERNSHIP'
  if (/research|paper|journal|conference|patent/.test(combined)) return 'RESEARCH'
  if (/tech|coding|robot|competition|olympiad|contest/.test(combined)) return 'TECHNICAL_COMPETITION'
  return 'GENERAL'
}

const HASHTAGS_BY_TEMPLATE: Record<CaptionTemplateKey, string[]> = {
  CERTIFICATION: ['#Certification', '#ContinuousLearning', '#VerifiedCredential'],
  HACKATHON_WINNER: ['#Hackathon', '#Innovation', '#Achievement'],
  HACKATHON_PARTICIPATION: ['#Hackathon', '#LearningByBuilding', '#TechCommunity'],
  TECHNICAL_COMPETITION: ['#Engineering', '#Competition', '#Achievement'],
  SPORTS: ['#Sports', '#Teamwork', '#StudentAchievement'],
  CULTURAL: ['#CulturalEvent', '#Creativity', '#CampusLife'],
  WORKSHOP: ['#Workshop', '#SkillDevelopment', '#LifelongLearning'],
  INTERNSHIP: ['#Internship', '#CareerGrowth', '#Experience'],
  RESEARCH: ['#Research', '#Academia', '#Innovation'],
  GENERAL: ['#Achievement', '#VerifiedCredential', '#Growth'],
}

/**
 * Deterministic template-based caption generator (no AI APIs).
 * Uses ONLY approved public record fields — never invents outcomes, skills, rankings, or endorsements.
 */
export function generateShareCaption(input: CaptionInput): string {
  const key = resolveCaptionTemplateKey(input)
  const title = input.title.trim()
  const issuer = input.issuingOrganization?.trim()
  const inst = input.showInstitutionName !== false ? input.institutionName?.trim() : ''
  const issuerPhrase = issuer ? ` from ${issuer}` : ''
  const verifiedPhrase = inst ? ` Verified by ${inst}.` : ''
  const statusPhrase = input.statusBadge?.trim() ? ` (${input.statusBadge.trim()})` : ''
  const tags = HASHTAGS_BY_TEMPLATE[key].join(' ')

  if (input.style === 'short') {
    const core =
      key === 'CERTIFICATION'
        ? `Completed "${title}"${issuerPhrase}.`
        : key === 'HACKATHON_WINNER'
          ? `Honored to be recognized at "${title}"${statusPhrase}${issuerPhrase}.`
          : `Earned verified recognition for "${title}"${issuerPhrase}.`
    return `${core}${verifiedPhrase}\n\nVerify: ${input.publicUrl}\n\n${tags}`
  }

  if (input.style === 'celebratory') {
    const opener =
      key === 'CERTIFICATION'
        ? `Excited to share that I completed "${title}"${issuerPhrase}!`
        : key === 'HACKATHON_WINNER'
          ? `Thrilled to share our recognition at "${title}"${statusPhrase}${issuerPhrase}!`
          : key === 'HACKATHON_PARTICIPATION'
            ? `Had a great experience participating in "${title}"${issuerPhrase}!`
            : key === 'SPORTS'
              ? `Proud to share this sports milestone: "${title}"${statusPhrase}${issuerPhrase}!`
              : key === 'CULTURAL'
                ? `Happy to share this cultural highlight: "${title}"${statusPhrase}${issuerPhrase}!`
                : key === 'WORKSHOP'
                  ? `Wrapped up "${title}"${issuerPhrase} and grateful for the learning experience!`
                  : key === 'INTERNSHIP'
                    ? `Grateful to share the completion of my internship: "${title}"${issuerPhrase}!`
                    : key === 'RESEARCH'
                      ? `Proud to share this research milestone: "${title}"${issuerPhrase}!`
                      : `Proud to share a new verified milestone: "${title}"${statusPhrase}${issuerPhrase}!`
    return `${opener}${verifiedPhrase}\n\nView verified credential: ${input.publicUrl}\n\n${tags}`
  }

  // Professional (default)
  const body =
    key === 'CERTIFICATION'
      ? `I am pleased to share that I have completed the certification "${title}"${issuerPhrase}.`
      : key === 'HACKATHON_WINNER'
        ? `I am pleased to share that I earned recognition at "${title}"${statusPhrase}${issuerPhrase}.`
        : key === 'HACKATHON_PARTICIPATION'
          ? `I participated in "${title}"${issuerPhrase}, collaborating on technical problem-solving and practical execution.`
          : key === 'WORKSHOP'
            ? `I have completed the workshop "${title}"${issuerPhrase}.`
            : key === 'INTERNSHIP'
              ? `I have completed my internship experience: "${title}"${issuerPhrase}.`
              : key === 'RESEARCH'
                ? `I am sharing my verified research milestone: "${title}"${issuerPhrase}.`
                : `I am pleased to share this verified achievement: "${title}"${statusPhrase}${issuerPhrase}.`
  return `${body}${verifiedPhrase}\n\nCredential verification: ${input.publicUrl}\n\n${tags}`
}
