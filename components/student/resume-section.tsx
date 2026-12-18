'use client'

import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Download, Loader2 } from 'lucide-react'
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
import type { StudentProfileWithDetails } from '@/lib/server/repositories/student-profile-repository'
import type { EventParticipationWithEvent } from '@/lib/server/repositories/event-repository'
import {
  buildCanonicalResumeData,
  DEFAULT_CONTACT_VISIBILITY,
  DEFAULT_RESUME_SECTION_ORDER,
  RESUME_SECTION_LABELS,
  type CanonicalResumeData,
  type ResumeContactVisibility,
  type ResumeSectionKey,
  type ResumeTemplateId,
} from '@/lib/resume-builder'

export function StudentResumeSection({
  studentName,
  email,
  profile,
  education,
  achievements,
  certifications,
  researchPapers,
  patents,
  projects,
  internships,
  skills,
  semesters,
  participations,
}: {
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
}) {
  const [downloading, setDownloading] = useState(false)
  const [error, setError] = useState('')
  const [template, setTemplate] = useState<ResumeTemplateId>('ats-classic')
  const [verifiedOnly, setVerifiedOnly] = useState(true)
  const [customSummary, setCustomSummary] = useState(profile?.bio ?? '')
  const [sectionOrder, setSectionOrder] = useState<ResumeSectionKey[]>(DEFAULT_RESUME_SECTION_ORDER)
  const [enabledSections, setEnabledSections] = useState<Record<ResumeSectionKey, boolean>>({
    summary: true,
    education: true,
    skills: true,
    internships: true,
    projects: true,
    achievements: true,
    certifications: true,
    research: true,
    patents: true,
  })
  const [excludedIds, setExcludedIds] = useState<Partial<Record<ResumeSectionKey, string[]>>>({})
  const [expandedSection, setExpandedSection] = useState<ResumeSectionKey | null>(null)
  const [contactVisibility, setContactVisibility] = useState<ResumeContactVisibility>(DEFAULT_CONTACT_VISIBILITY)

  const resumeData = useMemo(
    () =>
      buildCanonicalResumeData({
        studentName,
        email,
        profile,
        education,
        achievements,
        certifications,
        researchPapers,
        patents,
        projects,
        internships,
        skills,
        semesters,
        participations,
        options: {
          template,
          verifiedOnly,
          customSummary,
          sectionOrder,
          enabledSections,
          excludedIds,
          contactVisibility,
        },
      }),
    [
      studentName,
      email,
      profile,
      education,
      achievements,
      certifications,
      researchPapers,
      patents,
      projects,
      internships,
      skills,
      semesters,
      participations,
      template,
      verifiedOnly,
      customSummary,
      sectionOrder,
      enabledSections,
      excludedIds,
      contactVisibility,
    ],
  )

  const moveSection = (index: number, delta: -1 | 1) => {
    const target = index + delta
    if (target < 0 || target >= sectionOrder.length) return
    setSectionOrder((prev) => {
      const next = [...prev]
      const [moved] = next.splice(index, 1)
      next.splice(target, 0, moved)
      return next
    })
  }

  const toggleItemExcluded = (sec: ResumeSectionKey, id: string) => {
    setExcludedIds((prev) => {
      const current = prev[sec] ?? []
      const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id]
      return { ...prev, [sec]: next }
    })
  }

  const selectableItemsForSection = (sec: ResumeSectionKey): Array<{ id: string; label: string }> => {
    switch (sec) {
      case 'education':
        return education.map((e) => ({ id: e.id, label: `${e.level} — ${e.institutionName}` }))
      case 'skills':
        return skills.map((s) => ({ id: s.id, label: s.skillName }))
      case 'internships':
        return internships
          .filter((i) => !verifiedOnly || i.verificationStatus === 'VERIFIED')
          .map((i) => ({ id: i.id, label: `${i.role ?? 'Intern'} @ ${i.organization}` }))
      case 'projects':
        return projects.map((p) => ({ id: p.id, label: p.title }))
      case 'achievements':
        return [
          ...achievements
            .filter((a) => !verifiedOnly || a.verificationStatus === 'VERIFIED')
            .map((a) => ({ id: a.id, label: a.title })),
          ...participations.map((ep) => ({ id: ep.id, label: ep.event.title })),
        ]
      case 'certifications':
        return certifications
          .filter((c) => !verifiedOnly || c.verificationStatus === 'VERIFIED')
          .map((c) => ({ id: c.id, label: c.name }))
      case 'research':
        return researchPapers
          .filter((r) => !verifiedOnly || r.verificationStatus === 'VERIFIED')
          .map((r) => ({ id: r.id, label: r.title }))
      case 'patents':
        return patents
          .filter((p) => !verifiedOnly || p.verificationStatus === 'VERIFIED')
          .map((p) => ({ id: p.id, label: p.title }))
      default:
        return []
    }
  }

  const handleDownloadPdf = async () => {
    setDownloading(true)
    setError('')
    try {
      const [{ pdf }, { ResumePdfDocument }] = await Promise.all([
        import('@react-pdf/renderer'),
        import('@/components/resume-pdf-document'),
      ])
      const blob = await pdf(<ResumePdfDocument data={resumeData} />).toBlob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      const safeName = (resumeData.header.name || 'Student').replace(/[^a-zA-Z0-9_-]+/g, '_')
      a.download = `${safeName}_${template === 'ats-classic' ? 'ATS' : 'Modern'}_Resume.pdf`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate resume PDF.')
    } finally {
      setDownloading(false)
    }
  }

  return (
    <div className="mt-6 grid gap-6 lg:grid-cols-12">
      {/* Controls Column */}
      <aside className="space-y-5 rounded-[20px] border border-[var(--stroke)] bg-[var(--surface)] p-5 shadow-[0_3px_6px_rgba(19,34,73,0.03)] lg:col-span-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-foreground">Resume Builder</h2>
            <p className="text-xs text-muted-foreground">
              Tailor template, sections, records, and privacy without modifying institutional records.
            </p>
          </div>
          <button
            type="button"
            disabled={downloading}
            onClick={handleDownloadPdf}
            className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground transition hover:opacity-90 disabled:opacity-60"
          >
            {downloading ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
            {downloading ? 'Generating…' : 'Download A4 PDF'}
          </button>
        </div>

        {error && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</p>}

        {/* Template & Verification Mode */}
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Template</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {(
              [
                ['ats-classic', 'ATS Classic', 'Single-column, minimal'],
                ['modern-professional', 'Modern Professional', 'Refined accent layout'],
              ] as const
            ).map(([id, label, desc]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTemplate(id)}
                className={`rounded-xl border p-2.5 text-left transition ${
                  template === id
                    ? 'border-primary bg-primary/5 text-foreground'
                    : 'border-border bg-background text-muted-foreground hover:text-foreground'
                }`}
              >
                <div className="text-xs font-semibold">{label}</div>
                <div className="text-[11px] opacity-80">{desc}</div>
              </button>
            ))}
          </div>

          <label className="mt-2 flex items-center gap-2 text-xs font-medium text-foreground">
            <input
              type="checkbox"
              checked={verifiedOnly}
              onChange={(e) => setVerifiedOnly(e.target.checked)}
              className="rounded border-input"
            />
            Include verified institutional records only (recommended)
          </label>
        </div>

        {/* Resume-Specific Summary */}
        <div className="space-y-1.5">
          <label htmlFor="resume-summary" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Resume Summary (Resume-Only)
          </label>
          <textarea
            id="resume-summary"
            rows={3}
            value={customSummary}
            onChange={(e) => setCustomSummary(e.target.value)}
            placeholder="Tailored career objective or professional summary for this resume..."
            className="min-h-[96px] w-full rounded-[11px] border border-input bg-background px-3.5 py-2.5 text-base text-foreground outline-none focus:border-ring focus:ring-2 focus:ring-ring/20"
          />
        </div>

        {/* Contact Privacy */}
        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Contact Privacy</p>
          <div className="grid grid-cols-1 gap-1.5 text-sm sm:grid-cols-2">
            {(
              [
                ['showEmail', 'Email'],
                ['showPhone', 'Phone'],
                ['showLocation', 'Full Residential Address'],
                ['showEnrollmentNumber', 'Enrollment No.'],
                ['showLinks', 'Profile Links'],
                ['showPhoto', 'Photo (Modern)'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 text-muted-foreground hover:text-foreground">
                <input
                  type="checkbox"
                  checked={contactVisibility[key]}
                  onChange={(e) => setContactVisibility((p) => ({ ...p, [key]: e.target.checked }))}
                />
                {label}
              </label>
            ))}
          </div>
        </div>

        {/* Section Selection, Ordering & Record Picking */}
        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Sections & Order</p>
          <div className="divide-y divide-border rounded-xl border border-border">
            {sectionOrder.map((sec, idx) => {
              const items = selectableItemsForSection(sec)
              const isExpanded = expandedSection === sec
              return (
                <div key={sec} className="px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex flex-1 items-center gap-2 text-xs font-medium text-foreground">
                      <input
                        type="checkbox"
                        checked={enabledSections[sec]}
                        onChange={(e) => setEnabledSections((p) => ({ ...p, [sec]: e.target.checked }))}
                      />
                      <span>{RESUME_SECTION_LABELS[sec]}</span>
                      {sec !== 'summary' && (
                        <span className="text-[11px] text-muted-foreground">({items.length})</span>
                      )}
                    </label>
                    <div className="flex items-center gap-1">
                      {items.length > 0 && (
                        <button
                          type="button"
                          aria-label={`Select records for ${RESUME_SECTION_LABELS[sec]}`}
                          onClick={() => setExpandedSection(isExpanded ? null : sec)}
                          className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                          {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={`Move ${RESUME_SECTION_LABELS[sec]} up`}
                        disabled={idx === 0}
                        onClick={() => moveSection(idx, -1)}
                        className="rounded p-1 text-muted-foreground hover:bg-muted disabled:opacity-30"
                      >
                        <ArrowUp size={13} />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move ${RESUME_SECTION_LABELS[sec]} down`}
                        disabled={idx === sectionOrder.length - 1}
                        onClick={() => moveSection(idx, 1)}
                        className="rounded p-1 text-muted-foreground hover:bg-muted disabled:opacity-30"
                      >
                        <ArrowDown size={13} />
                      </button>
                    </div>
                  </div>
                  {isExpanded && items.length > 0 && (
                    <div className="mt-2 space-y-1 border-t border-border/60 pt-2 pl-5">
                      {items.map((item) => {
                        const checked = !(excludedIds[sec] ?? []).includes(item.id)
                        return (
                          <label key={item.id} className="flex items-center gap-2 text-[11px] text-muted-foreground">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleItemExcluded(sec, item.id)}
                            />
                            <span className="truncate">{item.label}</span>
                          </label>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </aside>

      {/* Live A4 Preview Column */}
      <section className="rounded-2xl border border-border bg-muted/30 p-4 sm:p-6 lg:col-span-7">
        <div className="mb-3 flex items-center justify-between text-xs text-muted-foreground">
          <span>Live A4 Preview ({template === 'ats-classic' ? 'ATS Classic' : 'Modern Professional'})</span>
          <span>{resumeData.sectionOrder.length} active sections</span>
        </div>

        <ResumeHtmlPreview data={resumeData} />
      </section>
    </div>
  )
}

function ResumeHtmlPreview({ data }: { data: CanonicalResumeData }) {
  const isModern = data.template === 'modern-professional'
  const academicLine = [data.header.course, data.header.department, data.header.enrollmentNumber].filter(Boolean).join(' · ')
  const contactLine = [data.header.email, data.header.phone, data.header.location].filter(Boolean).join(' · ')

  return (
    <article className="mx-auto max-w-[794px] rounded-xl border border-slate-200 bg-white p-6 text-slate-900 shadow-sm sm:p-9">
      <header
        className={
          isModern
            ? 'mb-5 flex items-center justify-between gap-4 border-l-4 border-blue-700 pl-3.5'
            : 'mb-4 border-b border-slate-900 pb-3'
        }
      >
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold tracking-tight text-slate-950">{data.header.name}</h1>
          {data.header.headline && (
            <p className={`mt-0.5 text-xs font-semibold ${isModern ? 'text-blue-700' : 'text-slate-700'}`}>
              {data.header.headline}
            </p>
          )}
          {academicLine && <p className="mt-1 text-xs text-slate-600">{academicLine}</p>}
          {contactLine && <p className="mt-0.5 text-xs text-slate-600">{contactLine}</p>}
          {data.header.links.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
              {data.header.links.map((lk) => (
                <a
                  key={lk.label}
                  href={lk.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={isModern ? 'text-blue-700 hover:underline' : 'text-slate-800 underline'}
                >
                  {lk.label}
                </a>
              ))}
            </div>
          )}
        </div>
        {isModern && data.header.photoUrl && (
          <img
            src={data.header.photoUrl}
            alt={data.header.name}
            className="h-14 w-14 shrink-0 rounded-full object-cover"
          />
        )}
      </header>

      {data.sectionOrder.length === 0 ? (
        <p className="py-10 text-center text-xs text-slate-500">
          No resume sections to display yet. Add profile records or enable unverified records to preview.
        </p>
      ) : (
        <div className="space-y-4">
          {data.sectionOrder.map((sec) => {
            const headingCls = isModern
              ? 'mb-1.5 border-b border-blue-100 pb-0.5 text-[11px] font-bold uppercase tracking-wider text-blue-700'
              : 'mb-1.5 border-b border-slate-300 pb-0.5 text-[11px] font-bold uppercase tracking-wider text-slate-950'

            if (sec === 'summary' && data.summary) {
              return (
                <section key={sec}>
                  <h2 className={headingCls}>Professional Summary</h2>
                  <p className="whitespace-pre-line text-xs leading-relaxed text-slate-700">{data.summary}</p>
                </section>
              )
            }
            if (sec === 'education') {
              return (
                <section key={sec}>
                  <h2 className={headingCls}>Education</h2>
                  <div className="space-y-2">
                    {data.education.map((e) => (
                      <div key={e.id}>
                        <div className="flex flex-wrap justify-between gap-2 text-xs font-semibold text-slate-900">
                          <span>{e.degree}{e.fieldOfStudy ? ` in ${e.fieldOfStudy}` : ''}</span>
                          {e.period && <span className="font-normal text-slate-500">{e.period}</span>}
                        </div>
                        <p className="text-[11px] text-slate-600">
                          {e.institution}{e.score ? ` · Score: ${e.score}` : ''}
                        </p>
                      </div>
                    ))}
                    {data.semestersSummary && <p className="text-[11px] text-slate-600">{data.semestersSummary}</p>}
                  </div>
                </section>
              )
            }
            if (sec === 'skills') {
              return (
                <section key={sec}>
                  <h2 className={headingCls}>Skills</h2>
                  {isModern ? (
                    <div className="flex flex-wrap gap-1.5">
                      {data.skills.map((s) => (
                        <span key={s} className="rounded bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-900">
                          {s}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-800">{data.skills.join(' · ')}</p>
                  )}
                </section>
              )
            }
            if (sec === 'internships' || sec === 'projects') {
              const list = sec === 'internships' ? data.internships : data.projects
              return (
                <section key={sec}>
                  <h2 className={headingCls}>{sec === 'internships' ? 'Internships & Experience' : 'Projects'}</h2>
                  <div className="space-y-2.5">
                    {list.map((item) => (
                      <div key={item.id}>
                        <div className="flex flex-wrap justify-between gap-2 text-xs font-semibold text-slate-900">
                          <span>{item.title}</span>
                          {item.period && <span className="font-normal text-slate-500">{item.period}</span>}
                        </div>
                        <p className="text-[11px] text-slate-600">
                          {item.organization}{item.location ? ` · ${item.location}` : ''}
                        </p>
                        {item.description && <p className="mt-0.5 text-[11px] text-slate-700">{item.description}</p>}
                        {item.url && (
                          <a href={item.url} target="_blank" rel="noopener noreferrer" className="text-[11px] text-blue-700 underline break-all">
                            {item.url}
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )
            }
            if (sec === 'achievements') {
              return (
                <section key={sec}>
                  <h2 className={headingCls}>Achievements & Co-Curricular</h2>
                  <div className="space-y-2">
                    {data.achievements.map((item) => (
                      <div key={item.id}>
                        <div className="flex flex-wrap justify-between gap-2 text-xs font-semibold text-slate-900">
                          <span>{item.title}</span>
                          {item.dateLabel && <span className="font-normal text-slate-500">{item.dateLabel}</span>}
                        </div>
                        <p className="text-[11px] text-slate-600">
                          {[item.categoryCode, item.subtitle].filter(Boolean).join(' · ')}
                        </p>
                        {item.description && <p className="mt-0.5 text-[11px] text-slate-700">{item.description}</p>}
                      </div>
                    ))}
                  </div>
                </section>
              )
            }
            if (sec === 'certifications') {
              return (
                <section key={sec}>
                  <h2 className={headingCls}>Certifications</h2>
                  <div className="space-y-2">
                    {data.certifications.map((c) => (
                      <div key={c.id}>
                        <div className="flex flex-wrap justify-between gap-2 text-xs font-semibold text-slate-900">
                          <span>{c.title}</span>
                          {c.dateLabel && <span className="font-normal text-slate-500">{c.dateLabel}</span>}
                        </div>
                        <p className="text-[11px] text-slate-600">
                          {c.issuer}{c.credentialId ? ` · Credential ID: ${c.credentialId}` : ''}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
              )
            }
            const pubList = sec === 'research' ? data.research : data.patents
            return (
              <section key={sec}>
                <h2 className={headingCls}>{sec === 'research' ? 'Research Publications' : 'Patents & IP'}</h2>
                <div className="space-y-2">
                  {pubList.map((item) => (
                    <div key={item.id}>
                      <div className="flex flex-wrap justify-between gap-2 text-xs font-semibold text-slate-900">
                        <span>{item.title}</span>
                        {item.dateLabel && <span className="font-normal text-slate-500">{item.dateLabel}</span>}
                      </div>
                      <p className="text-[11px] text-slate-600">
                        {[item.venue, item.identifier].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            )
          })}
        </div>
      )}
    </article>
  )
}
