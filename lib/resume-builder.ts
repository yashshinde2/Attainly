import type {
  Achievement,
  StudentCertification,
  StudentEducation,
  StudentInternship,
  StudentPatent,
  StudentProject,
  StudentResearchPaper,
  StudentSemesterRecord,
  StudentSkill,
} from '@/generated/prisma/client'
import type { EventParticipationWithEvent } from '@/lib/server/repositories/event-repository'
import type { StudentProfileWithDetails } from '@/lib/server/repositories/student-profile-repository'
import { resolveEffectiveCategoryCode } from './classification'

export type ResumeTemplateId = 'ats-classic' | 'modern-professional'

export type ResumeSectionKey =
  | 'summary'
  | 'education'
  | 'skills'
  | 'internships'
  | 'projects'
  | 'achievements'
  | 'certifications'
  | 'research'
  | 'patents'

export const DEFAULT_RESUME_SECTION_ORDER: ResumeSectionKey[] = [
  'summary',
  'education',
  'skills',
  'internships',
  'projects',
  'achievements',
  'certifications',
  'research',
  'patents',
]

export const RESUME_SECTION_LABELS: Record<ResumeSectionKey, string> = {
  summary: 'Professional Summary',
  education: 'Education',
  skills: 'Skills',
  internships: 'Internships & Experience',
  projects: 'Projects',
  achievements: 'Achievements & Co-Curricular',
  certifications: 'Certifications',
  research: 'Research Publications',
  patents: 'Patents & IP',
}

export interface ResumeContactVisibility {
  showEmail: boolean
  showPhone: boolean
  showLocation: boolean
  showEnrollmentNumber: boolean
  showLinks: boolean
  showPhoto: boolean
}

export const DEFAULT_CONTACT_VISIBILITY: ResumeContactVisibility = {
  showEmail: true,
  showPhone: false,
  showLocation: false,
  showEnrollmentNumber: false,
  showLinks: true,
  showPhoto: false,
}

export interface CanonicalResumeLink {
  label: string
  url: string
}

export interface CanonicalResumeEducationItem {
  id: string
  institution: string
  degree: string
  fieldOfStudy: string | null
  period: string
  score: string | null
}

export interface CanonicalResumeExperienceItem {
  id: string
  title: string
  organization: string
  period: string
  location: string | null
  description: string | null
  url: string | null
}

export interface CanonicalResumeAchievementItem {
  id: string
  title: string
  categoryCode: string
  subtitle: string
  dateLabel: string | null
  description: string | null
}

export interface CanonicalResumeCertificationItem {
  id: string
  title: string
  issuer: string
  dateLabel: string | null
  credentialId: string | null
  url: string | null
}

export interface CanonicalResumePublicationItem {
  id: string
  title: string
  venue: string
  dateLabel: string | null
  identifier: string | null
  url: string | null
}

export interface CanonicalResumeData {
  template: ResumeTemplateId
  header: {
    name: string
    headline: string | null
    department: string | null
    course: string | null
    enrollmentNumber: string | null
    email: string | null
    phone: string | null
    location: string | null
    photoUrl: string | null
    links: CanonicalResumeLink[]
  }
  summary: string | null
  sectionOrder: ResumeSectionKey[]
  education: CanonicalResumeEducationItem[]
  semestersSummary: string | null
  skills: string[]
  internships: CanonicalResumeExperienceItem[]
  projects: CanonicalResumeExperienceItem[]
  achievements: CanonicalResumeAchievementItem[]
  certifications: CanonicalResumeCertificationItem[]
  research: CanonicalResumePublicationItem[]
  patents: CanonicalResumePublicationItem[]
}

export interface CanonicalResumeInput {
  studentName: string
  email: string
  profile: StudentProfileWithDetails | null
  education: StudentEducation[]
  achievements: Achievement[]
  certifications: StudentCertification[]
  researchPapers: StudentResearchPaper[]
  patents: StudentPatent[]
  projects: StudentProject[]
  internships: StudentInternship[]
  skills: StudentSkill[]
  semesters: StudentSemesterRecord[]
  participations: EventParticipationWithEvent[]
  options?: {
    template?: ResumeTemplateId
    verifiedOnly?: boolean
    customSummary?: string
    sectionOrder?: ResumeSectionKey[]
    enabledSections?: Partial<Record<ResumeSectionKey, boolean>>
    excludedIds?: Partial<Record<ResumeSectionKey, string[]>>
    contactVisibility?: Partial<ResumeContactVisibility>
  }
}

export function sanitizeResumeUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString()
    }
    return null
  } catch {
    return null
  }
}

function formatYearMonth(d: Date | string | null | undefined): string | null {
  if (!d) return null
  const dt = d instanceof Date ? d : new Date(d)
  if (Number.isNaN(dt.getTime())) return null
  return dt.toISOString().slice(0, 7)
}

function normalizeKey(s: string | null | undefined): string {
  return (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
}

export function buildCanonicalResumeData(input: CanonicalResumeInput): CanonicalResumeData {
  const opts = input.options ?? {}
  const template: ResumeTemplateId = opts.template ?? 'ats-classic'
  const verifiedOnly = opts.verifiedOnly ?? true
  const visibility: ResumeContactVisibility = {
    ...DEFAULT_CONTACT_VISIBILITY,
    ...(opts.contactVisibility ?? {}),
  }
  const enabled: Record<ResumeSectionKey, boolean> = {
    summary: opts.enabledSections?.summary ?? true,
    education: opts.enabledSections?.education ?? true,
    skills: opts.enabledSections?.skills ?? true,
    internships: opts.enabledSections?.internships ?? true,
    projects: opts.enabledSections?.projects ?? true,
    achievements: opts.enabledSections?.achievements ?? true,
    certifications: opts.enabledSections?.certifications ?? true,
    research: opts.enabledSections?.research ?? true,
    patents: opts.enabledSections?.patents ?? true,
  }
  const excluded = opts.excludedIds ?? {}
  const isIncluded = (sec: ResumeSectionKey, id: string) =>
    enabled[sec] && !(excluded[sec] ?? []).includes(id)

  const links: CanonicalResumeLink[] = []
  if (visibility.showLinks && input.profile) {
    const candidates: Array<[string, string | null | undefined]> = [
      ['LinkedIn', input.profile.linkedinUrl],
      ['GitHub', input.profile.githubUrl],
      ['Portfolio', input.profile.portfolioUrl],
    ]
    for (const [label, rawUrl] of candidates) {
      const safe = sanitizeResumeUrl(rawUrl)
      if (safe) links.push({ label, url: safe })
    }
  }

  const rawSummary = (opts.customSummary ?? input.profile?.bio ?? '').trim()
  const summary = enabled.summary && rawSummary ? rawSummary : null

  const education: CanonicalResumeEducationItem[] = enabled.education
    ? input.education
        .filter((e) => isIncluded('education', e.id))
        .map((e) => ({
          id: e.id,
          institution: e.institutionName,
          degree: e.level,
          fieldOfStudy: e.courseOrStream ?? e.boardOrUniversity ?? null,
          period: `${e.startYear ?? ''}${e.startYear && e.endYear ? ' – ' : ''}${e.endYear ?? (e.startYear ? 'Present' : '')}`.trim(),
          score: e.score ?? null,
        }))
    : []

  const latestSem = [...input.semesters].sort((a, b) => b.semesterNumber - a.semesterNumber)[0]
  const semestersSummary =
    enabled.education && latestSem && (latestSem.cgpaAtSemester != null || latestSem.sgpa != null)
      ? `Latest Semester ${latestSem.semesterNumber}: ${latestSem.cgpaAtSemester != null ? `CGPA ${latestSem.cgpaAtSemester}` : ''}${latestSem.sgpa != null ? ` (SGPA ${latestSem.sgpa})` : ''}`.trim()
      : null

  const seenSkills = new Set<string>()
  const skills: string[] = []
  if (enabled.skills) {
    for (const sk of input.skills) {
      if (!isIncluded('skills', sk.id)) continue
      const k = normalizeKey(sk.skillName)
      if (k && !seenSkills.has(k)) {
        seenSkills.add(k)
        skills.push(sk.skillName.trim())
      }
    }
  }

  const internships: CanonicalResumeExperienceItem[] = input.internships
    .filter((i) => (!verifiedOnly || i.verificationStatus === 'VERIFIED') && isIncluded('internships', i.id))
    .map((i) => ({
      id: i.id,
      title: i.role?.trim() || 'Intern',
      organization: i.organization,
      period: `${formatYearMonth(i.startDate) ?? ''} – ${i.endDate ? formatYearMonth(i.endDate) : 'Present'}`.trim(),
      location: i.companyLocation ?? null,
      description: i.description ?? null,
      url: null,
    }))

  const projects: CanonicalResumeExperienceItem[] = input.projects
    .filter((p) => isIncluded('projects', p.id))
    .map((p) => ({
      id: p.id,
      title: p.title,
      organization: p.techStack.length > 0 ? `Tech: ${p.techStack.join(', ')}` : 'Academic / Personal Project',
      period: p.startDate ? `${formatYearMonth(p.startDate) ?? ''}${p.endDate ? ` – ${formatYearMonth(p.endDate)}` : ''}` : '',
      location: null,
      description: p.description ?? null,
      url: sanitizeResumeUrl(p.repositoryUrl),
    }))

  const seenAch = new Set<string>()
  const seenEventIds = new Set<string>()
  const suppressedEventIds = new Set<string>()
  const achievements: CanonicalResumeAchievementItem[] = []
  for (const a of input.achievements) {
    if (a.sourceEventId) suppressedEventIds.add(a.sourceEventId)
    if ((verifiedOnly && a.verificationStatus !== 'VERIFIED') || !isIncluded('achievements', a.id)) continue
    if (a.sourceEventId && seenEventIds.has(a.sourceEventId)) continue
    const k = `${normalizeKey(a.title)}::${formatYearMonth(a.awardedAt) ?? ''}`
    if (!normalizeKey(a.title) || seenAch.has(k)) continue
    seenAch.add(k)
    if (a.sourceEventId) seenEventIds.add(a.sourceEventId)
    const code = resolveEffectiveCategoryCode(a)
    achievements.push({
      id: a.id,
      title: a.title,
      categoryCode: code,
      subtitle: [a.result || a.status, a.organizer, a.participationLevel].filter(Boolean).join(' · '),
      dateLabel: formatYearMonth(a.awardedAt),
      description: a.description ?? null,
    })
  }
  for (const ep of input.participations) {
    if (!isIncluded('achievements', ep.id)) continue
    if (seenEventIds.has(ep.eventId) || suppressedEventIds.has(ep.eventId)) continue
    const k = `${normalizeKey(ep.event.title)}::${formatYearMonth(ep.event.startsAt) ?? ''}`
    if (!normalizeKey(ep.event.title) || seenAch.has(k)) continue
    if (verifiedOnly && !ep.certificateUrl && ep.attendanceStatus !== 'ATTENDED' && ep.attendanceStatus !== 'PRESENT') continue
    seenAch.add(k)
    seenEventIds.add(ep.eventId)
    achievements.push({
      id: ep.id,
      title: ep.event.title,
      categoryCode: ep.event.categoryCode ?? ep.event.type,
      subtitle: [ep.position || ep.role, ep.event.level].filter(Boolean).join(' · '),
      dateLabel: formatYearMonth(ep.event.startsAt),
      description: null,
    })
  }

  const seenCerts = new Set<string>()
  const certifications: CanonicalResumeCertificationItem[] = []
  for (const c of input.certifications) {
    if ((verifiedOnly && c.verificationStatus !== 'VERIFIED') || !isIncluded('certifications', c.id)) continue
    const k = normalizeKey(c.name)
    if (!k || seenCerts.has(k)) continue
    seenCerts.add(k)
    certifications.push({
      id: c.id,
      title: c.name,
      issuer: c.issuer?.trim() || 'Issuer',
      dateLabel: formatYearMonth(c.issuedAt),
      credentialId: c.credentialId ?? null,
      url: sanitizeResumeUrl(c.credentialUrl),
    })
  }

  const research: CanonicalResumePublicationItem[] = input.researchPapers
    .filter((r) => (!verifiedOnly || r.verificationStatus === 'VERIFIED') && isIncluded('research', r.id))
    .map((r) => ({
      id: r.id,
      title: r.title,
      venue: r.publication?.trim() || 'Publication',
      dateLabel: formatYearMonth(r.publishedAt),
      identifier: r.doi ? `DOI: ${r.doi}` : null,
      url: null,
    }))

  const patents: CanonicalResumePublicationItem[] = input.patents
    .filter((p) => (!verifiedOnly || p.verificationStatus === 'VERIFIED') && isIncluded('patents', p.id))
    .map((p) => ({
      id: p.id,
      title: p.title,
      venue: p.status?.trim() || 'Patent',
      dateLabel: formatYearMonth(p.filedAt),
      identifier: p.patentNumber ? `Patent No: ${p.patentNumber}` : null,
      url: null,
    }))

  const nonEmpty: Record<ResumeSectionKey, boolean> = {
    summary: Boolean(summary),
    education: education.length > 0 || Boolean(semestersSummary),
    skills: skills.length > 0,
    internships: internships.length > 0,
    projects: projects.length > 0,
    achievements: achievements.length > 0,
    certifications: certifications.length > 0,
    research: research.length > 0,
    patents: patents.length > 0,
  }

  const rawOrder = opts.sectionOrder ?? DEFAULT_RESUME_SECTION_ORDER
  const sectionOrder = rawOrder.filter((k, idx) => rawOrder.indexOf(k) === idx && nonEmpty[k])

  return {
    template,
    header: {
      name: input.studentName.trim() || 'Student',
      headline: null,
      department: input.profile?.department?.name ?? null,
      course: input.profile?.course?.name ?? null,
      enrollmentNumber: visibility.showEnrollmentNumber ? (input.profile?.enrollmentNumber ?? null) : null,
      email: visibility.showEmail && input.email ? input.email : null,
      phone: visibility.showPhone ? (input.profile?.phone ?? null) : null,
      location: visibility.showLocation ? (input.profile?.address ?? null) : null,
      photoUrl: null,
      links,
    },
    summary,
    sectionOrder,
    education,
    semestersSummary,
    skills,
    internships,
    projects,
    achievements,
    certifications,
    research,
    patents,
  }
}
