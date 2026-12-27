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
  | 'PATENT_PUBLISHED'
  | 'PATENT_GRANTED'
  | 'FDP'
  | 'ACADEMIC_CONTRIBUTION'
  | 'GENERAL'

export function cleanCaptionText(raw: string | null | undefined): string {
  if (!raw) return ''
  return raw.replace(/\s+([,.;:!?])/g, '$1').replace(/\s{2,}/g, ' ').trim()
}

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
  if (input.recordType === 'STUDENT_CERTIFICATION' || input.recordType === 'FACULTY_CERTIFICATION') {
    return 'CERTIFICATION'
  }
  if (input.recordType === 'FACULTY_RESEARCH_PAPER') return 'RESEARCH'
  if (input.recordType === 'FACULTY_FDP') return 'FDP'
  if (input.recordType === 'FACULTY_CONTRIBUTION') return 'ACADEMIC_CONTRIBUTION'
  if (input.recordType === 'FACULTY_PATENT') {
    return /granted/i.test(input.statusBadge ?? '') ? 'PATENT_GRANTED' : 'PATENT_PUBLISHED'
  }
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
  PATENT_PUBLISHED: ['#Patent', '#Innovation', '#IntellectualProperty'],
  PATENT_GRANTED: ['#GrantedPatent', '#Innovation', '#Research'],
  FDP: ['#FacultyDevelopment', '#HigherEducation', '#LifelongLearning'],
  ACADEMIC_CONTRIBUTION: ['#Academia', '#Education', '#Service'],
  GENERAL: ['#Achievement', '#VerifiedCredential', '#Growth'],
}

/**
 * Deterministic template-based caption generator (no AI APIs).
 * Uses ONLY approved public record fields — never invents outcomes, skills, rankings, or endorsements.
 */
export function generateShareCaption(input: CaptionInput): string {
  const key = resolveCaptionTemplateKey(input)
  const title = cleanCaptionText(input.title)
  const issuer = cleanCaptionText(input.issuingOrganization)
  const inst = input.showInstitutionName !== false ? cleanCaptionText(input.institutionName) : ''
  const issuerPhrase = issuer ? ` from ${issuer}` : ''
  const venuePhrase = issuer ? ` in ${issuer}` : ''
  const verifiedPhrase = inst ? ` Verified by ${inst}.` : ''
  const statusPhrase = input.statusBadge?.trim() ? ` (${cleanCaptionText(input.statusBadge)})` : ''
  const tags = HASHTAGS_BY_TEMPLATE[key].join(' ')

  if (input.style === 'short') {
    const core =
      key === 'CERTIFICATION'
        ? `Completed "${title}"${issuerPhrase}.`
        : key === 'RESEARCH'
          ? `Published "${title}"${venuePhrase}.`
          : key === 'PATENT_GRANTED'
            ? `Patent granted: "${title}".`
            : key === 'PATENT_PUBLISHED'
              ? `Patent published: "${title}".`
              : key === 'FDP'
                ? `Completed FDP: "${title}"${issuerPhrase}.`
                : key === 'ACADEMIC_CONTRIBUTION'
                  ? `Contributed to "${title}"${issuerPhrase}.`
                  : key === 'HACKATHON_WINNER'
                    ? `Honored to be recognized at "${title}"${statusPhrase}${issuerPhrase}.`
                    : `Earned verified recognition for "${title}"${issuerPhrase}.`
    return `${core}${verifiedPhrase}\n\nVerify: ${input.publicUrl}\n\n${tags}`
  }

  if (input.style === 'celebratory') {
    const opener =
      key === 'CERTIFICATION'
        ? `Excited to share that I completed "${title}"${issuerPhrase}!`
        : key === 'RESEARCH'
          ? `Pleased to share the publication of "${title}"${venuePhrase}!`
          : key === 'PATENT_GRANTED'
            ? `Thrilled to share that our patent "${title}" has been granted!`
            : key === 'PATENT_PUBLISHED'
              ? `Happy to share that our patent application "${title}" has been published!`
              : key === 'FDP'
                ? `Wrapped up the Faculty Development Programme "${title}"${issuerPhrase}!`
                : key === 'ACADEMIC_CONTRIBUTION'
                  ? `Grateful to share my academic contribution: "${title}"${issuerPhrase}!`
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
                              : `Proud to share a new verified milestone: "${title}"${statusPhrase}${issuerPhrase}!`
    return `${opener}${verifiedPhrase}\n\nView verified credential: ${input.publicUrl}\n\n${tags}`
  }

  // Professional (default)
  const body =
    key === 'CERTIFICATION'
      ? `I am pleased to share that I have completed the certification "${title}"${issuerPhrase}.`
      : key === 'RESEARCH'
        ? `I am pleased to share my research publication "${title}"${venuePhrase}.`
        : key === 'PATENT_GRANTED'
          ? `I am pleased to announce that the patent "${title}" has been granted.`
          : key === 'PATENT_PUBLISHED'
            ? `I am sharing that the patent application "${title}" has been published.`
            : key === 'FDP'
              ? `I have completed the Faculty Development Programme "${title}"${issuerPhrase}.`
              : key === 'ACADEMIC_CONTRIBUTION'
                ? `I am sharing my verified academic contribution: "${title}"${issuerPhrase}.`
                : key === 'HACKATHON_WINNER'
                  ? `I am pleased to share that I earned recognition at "${title}"${statusPhrase}${issuerPhrase}.`
                  : key === 'HACKATHON_PARTICIPATION'
                    ? `I participated in "${title}"${issuerPhrase}, collaborating on technical problem-solving and practical execution.`
                    : key === 'WORKSHOP'
                      ? `I have completed the workshop "${title}"${issuerPhrase}.`
                      : key === 'INTERNSHIP'
                        ? `I have completed my internship experience: "${title}"${issuerPhrase}.`
                        : `I am pleased to share this verified achievement: "${title}"${statusPhrase}${issuerPhrase}.`
  return `${body}${verifiedPhrase}\n\nCredential verification: ${input.publicUrl}\n\n${tags}`
}
