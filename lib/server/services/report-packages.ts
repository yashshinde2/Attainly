import 'server-only'
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/server/db'
import { requirePermission, type AuthenticatedPrincipal } from '@/lib/server/authorization'
import { assertDepartmentAccess, resolveDepartmentScope } from './admin-command'
import { isDocumentDownloadAllowed, resolveScanMode } from './malware-scanner'
import { getInstitutionConfigOrDefault } from './institution-config'
import { buildSnapshotEffectiveScopeFilters, runStudioReport } from './report-studio'
import { ClientError } from '@/lib/server/api-error'
import { formatInstitutionIsoDate, parseIstDateBound } from '@/lib/date-time'
import {
  isReportPackageKey,
  REPORT_PACKAGES,
  type ReportPackageKey,
} from '@/lib/report-packages'
import { REPORT_REGISTRY } from '@/lib/reporting-registry'
import type { ReportFilterValues, ReportSummaryMetric } from '@/lib/report-types'

export interface ReportPackageSectionResult {
  id: string
  title: string
  countingUnit: string
  verificationScope: string
  excludedMissingDateCount: number
  summaryMetrics: ReportSummaryMetric[]
  columns: Array<{ key: string; label: string }>
  rows: Array<Record<string, string | number | boolean>>
  totalRows: number
}

export interface EvidenceVersionRef {
  pathname: string
  documentId: string | null
  version: number | null
}

export interface GeneratedReportPackage {
  snapshotId: string
  packageKey: ReportPackageKey
  title: string
  institutionName: string
  reportHeaderTitle: string | null
  reportHeaderSubtitle: string | null
  targetLabel: string
  metadata: {
    reportingPeriod: string
    appliedFilters: Record<string, string>
    countingUnits: string[]
    verificationScope: string
    exactnessNote: string
    excludedMissingDateCount: number
    truncationWarnings: string[]
    generatedAt: string
    snapshotId: string
    disclaimer: string
  }
  sections: ReportPackageSectionResult[]
  evidencePaths: string[]
  evidenceVersions: EvidenceVersionRef[]
}

export interface GenerateReportPackageInput {
  packageKey: string
  sectionIds?: string[]
  academicYearId?: string | null
  departmentId?: string | null
  targetUserId?: string | null
  dateFrom?: string | null
  dateTo?: string | null
  includeUnverified?: boolean
  persistSnapshot?: boolean
}

export async function generateReportPackage(
  principal: AuthenticatedPrincipal,
  input: GenerateReportPackageInput,
): Promise<GeneratedReportPackage> {
  requirePermission(principal, 'report:view')
  if (!isReportPackageKey(input.packageKey)) {
    throw new Error(`Unsupported report package: ${input.packageKey}`)
  }

  const def = REPORT_PACKAGES[input.packageKey]
  const { institutionId } = principal
  const allowedDepts = await resolveDepartmentScope(principal)

  if (input.departmentId) {
    assertDepartmentAccess(allowedDepts, input.departmentId)
  }

  const [institution, instConfig, academicYear] = await Promise.all([
    prisma.institution.findUnique({ where: { id: institutionId }, select: { name: true } }),
    getInstitutionConfigOrDefault(institutionId),
    input.academicYearId
      ? prisma.academicYear.findUnique({
          where: { institutionId_id: { institutionId, id: input.academicYearId } },
        })
      : Promise.resolve(null),
  ])

  // C02: Reject nonexistent, foreign, or inaccessible academic-year IDs instead of falling through.
  if (input.academicYearId && !academicYear) {
    throw new ClientError('Selected academic year is invalid or outside this institution.', 400)
  }

  const selectedIds = new Set(
    input.sectionIds && input.sectionIds.length > 0
      ? input.sectionIds
      : def.sections.filter((s) => s.defaultIncluded).map((s) => s.id),
  )

  const includeUnverified =
    def.key === 'VERIFIED_STUDENT_ACHIEVEMENT_TRANSCRIPT'
      ? false
      : Boolean(input.includeUnverified)

  const explicitRangeLabel =
    input.dateFrom || input.dateTo
      ? `${input.dateFrom || 'Start'} to ${input.dateTo || 'Present'}`
      : null

  const reportingPeriod = academicYear
    ? explicitRangeLabel
      ? `AY ${academicYear.label} (${explicitRangeLabel})`
      : `AY ${academicYear.label}`
    : explicitRangeLabel ?? 'All Recorded Dates'

  // C02: Validate explicit date bounds up front, then intersect with academic-year bounds (never replace them).
  let rawFrom: Date | null = null
  let rawTo: Date | null = null
  let rawIstFrom: Date | null = null
  let rawIstTo: Date | null = null
  if (input.dateFrom) {
    const d = new Date(input.dateFrom)
    if (Number.isNaN(d.getTime())) throw new ClientError('Invalid dateFrom filter.', 400)
    d.setUTCHours(0, 0, 0, 0)
    rawFrom = d
    rawIstFrom = parseIstDateBound(input.dateFrom, false)
    if (!rawIstFrom) throw new ClientError('Invalid dateFrom filter.', 400)
  }
  if (input.dateTo) {
    const d = new Date(input.dateTo)
    if (Number.isNaN(d.getTime())) throw new ClientError('Invalid dateTo filter.', 400)
    d.setUTCHours(23, 59, 59, 999)
    rawTo = d
    rawIstTo = parseIstDateBound(input.dateTo, true)
    if (!rawIstTo) throw new ClientError('Invalid dateTo filter.', 400)
  }
  if (rawFrom && rawTo && rawFrom.getTime() > rawTo.getTime()) {
    throw new ClientError('dateFrom cannot be after dateTo.', 400)
  }

  let periodFrom: Date | null = academicYear ? new Date(academicYear.startDate) : null
  let periodTo: Date | null = academicYear ? new Date(academicYear.endDate) : null
  if (rawFrom) {
    periodFrom = periodFrom ? new Date(Math.max(periodFrom.getTime(), rawFrom.getTime())) : rawFrom
  }
  if (rawTo) {
    periodTo = periodTo ? new Date(Math.min(periodTo.getTime(), rawTo.getTime())) : rawTo
  }
  const emptyPeriod = Boolean(periodFrom && periodTo && periodFrom.getTime() > periodTo.getTime())
  const hasPeriodFilter = Boolean(periodFrom || periodTo || emptyPeriod)
  const inPeriod = (date: Date | null | undefined): boolean => {
    if (emptyPeriod) return false
    if (!hasPeriodFilter) return true
    if (!date) return false
    const t = date.getTime()
    if (periodFrom && t < periodFrom.getTime()) return false
    if (periodTo && t > periodTo.getTime()) return false
    return true
  }

  let istFrom: Date | null = academicYear
    ? (parseIstDateBound(academicYear.startDate.toISOString().slice(0, 10), false) ?? new Date(academicYear.startDate))
    : null
  let istTo: Date | null = academicYear
    ? (parseIstDateBound(academicYear.endDate.toISOString().slice(0, 10), true) ?? new Date(academicYear.endDate))
    : null
  if (rawIstFrom) {
    istFrom = istFrom ? new Date(Math.max(istFrom.getTime(), rawIstFrom.getTime())) : rawIstFrom
  }
  if (rawIstTo) {
    istTo = istTo ? new Date(Math.min(istTo.getTime(), rawIstTo.getTime())) : rawIstTo
  }
  const emptyIstPeriod = Boolean(istFrom && istTo && istFrom.getTime() > istTo.getTime())
  const inIstPeriod = (date: Date | null | undefined): boolean => {
    if (emptyIstPeriod || emptyPeriod) return false
    if (!istFrom && !istTo) return true
    if (!date) return false
    const t = date.getTime()
    if (istFrom && t < istFrom.getTime()) return false
    if (istTo && t > istTo.getTime()) return false
    return true
  }

  const verificationScope = includeUnverified
    ? 'Includes verified, pending, and rejected (provisional) records'
    : 'Verified records only (official baseline)'

  const sections: ReportPackageSectionResult[] = []
  const evidencePaths = new Set<string>()
  let targetLabel = institution?.name ?? 'Attainly Institution'

  if (def.scopeType === 'STUDENT') {
    if (!input.targetUserId) {
      throw new Error('Select a student to generate this student portfolio package.')
    }
    const student = await prisma.studentProfile.findUnique({
      where: { institutionId_userId: { institutionId, userId: input.targetUserId } },
      include: {
        user: { select: { firstName: true, lastName: true, email: true } },
        department: { select: { code: true, name: true } },
        semesterRecords: { orderBy: { semesterNumber: 'asc' } },
        achievements: {
          where: includeUnverified ? {} : { verificationStatus: 'VERIFIED' },
          orderBy: { createdAt: 'desc' },
        },
        certifications: {
          where: includeUnverified ? {} : { verificationStatus: 'VERIFIED' },
          orderBy: { createdAt: 'desc' },
        },
        internships: {
          where: includeUnverified ? {} : { verificationStatus: 'VERIFIED' },
          orderBy: { createdAt: 'desc' },
        },
        placementOffers: {
          where: includeUnverified ? {} : { verificationStatus: 'VERIFIED' },
          orderBy: { createdAt: 'desc' },
        },
        graduateOutcome: true,
      },
    })
    if (!student) throw new Error('Student profile not found.')
    assertDepartmentAccess(allowedDepts, student.departmentId)
    if (input.departmentId && student.departmentId !== input.departmentId) {
      throw new Error('Selected student does not belong to the requested department.')
    }

    targetLabel = `${student.user.firstName} ${student.user.lastName} (${student.enrollmentNumber ?? student.user.email})`

    if (selectedIds.has('academics')) {
      sections.push({
        id: 'academics',
        title: 'Semester Academic Performance',
        countingUnit: '1 row per semester record',
        verificationScope: 'All-time background — outside selected period totals',
        excludedMissingDateCount: 0,
        summaryMetrics: [{ label: 'Semesters Recorded', value: student.semesterRecords.length }],
        columns: [
          { key: 'semester', label: 'Semester' },
          { key: 'sgpa', label: 'SGPA' },
          { key: 'cgpa', label: 'CGPA' },
          { key: 'backlogs', label: 'Backlogs' },
        ],
        rows: student.semesterRecords.map((r) => ({
          semester: r.semesterNumber,
          sgpa: r.sgpa,
          cgpa: r.cgpaAtSemester,
          backlogs: r.backlogCount ?? 0,
        })),
        totalRows: student.semesterRecords.length,
      })
    }

    if (selectedIds.has('achievements')) {
      const filteredAchievements = student.achievements.filter((a) =>
        inPeriod(a.awardedAt ?? (includeUnverified ? a.createdAt : null)),
      )
      for (const a of filteredAchievements) {
        for (const u of a.documentUrls) evidencePaths.add(u)
      }
      sections.push({
        id: 'achievements',
        title: 'Achievements & Co-Curriculars',
        countingUnit: '1 row per achievement record',
        verificationScope,
        excludedMissingDateCount: student.achievements.filter((a) => !a.awardedAt).length,
        summaryMetrics: [{ label: 'Achievements', value: filteredAchievements.length }],
        columns: [
          { key: 'title', label: 'Title' },
          { key: 'category', label: 'Category' },
          { key: 'status', label: 'Outcome' },
          { key: 'date', label: 'Date' },
          { key: 'verificationStatus', label: 'Verification' },
        ],
        rows: filteredAchievements.map((a) => ({
          title: a.title,
          category: a.categoryCode ?? a.category,
          status: a.status,
          date: (a.awardedAt ?? a.createdAt).toISOString().slice(0, 10),
          verificationStatus: a.verificationStatus,
        })),
        totalRows: filteredAchievements.length,
      })
    }

    if (selectedIds.has('certifications')) {
      const filteredCerts = student.certifications.filter((c) =>
        inPeriod(c.issuedAt ?? (includeUnverified ? c.createdAt : null)),
      )
      for (const c of filteredCerts) {
        if (c.fileUrl) evidencePaths.add(c.fileUrl)
      }
      sections.push({
        id: 'certifications',
        title: 'Professional Certifications',
        countingUnit: '1 row per certification',
        verificationScope,
        excludedMissingDateCount: student.certifications.filter((c) => !c.issuedAt).length,
        summaryMetrics: [{ label: 'Certifications', value: filteredCerts.length }],
        columns: [
          { key: 'name', label: 'Certification' },
          { key: 'issuer', label: 'Issuer' },
          { key: 'credentialId', label: 'Credential ID' },
          { key: 'verificationStatus', label: 'Verification' },
        ],
        rows: filteredCerts.map((c) => ({
          name: c.name,
          issuer: c.issuer ?? '—',
          credentialId: c.credentialId ?? '—',
          verificationStatus: c.verificationStatus,
        })),
        totalRows: filteredCerts.length,
      })
    }

    if (selectedIds.has('internships')) {
      const filteredInternships = student.internships.filter((i) =>
        inPeriod(i.startDate ?? (includeUnverified ? i.createdAt : null)),
      )
      for (const i of filteredInternships) {
        if (i.evidenceUrl) evidencePaths.add(i.evidenceUrl)
      }
      sections.push({
        id: 'internships',
        title: 'Internships',
        countingUnit: '1 row per internship',
        verificationScope,
        excludedMissingDateCount: student.internships.filter((i) => !i.startDate).length,
        summaryMetrics: [{ label: 'Internships', value: filteredInternships.length }],
        columns: [
          { key: 'organization', label: 'Organization' },
          { key: 'role', label: 'Role' },
          { key: 'offerType', label: 'PPO / Conversion' },
          { key: 'verificationStatus', label: 'Verification' },
        ],
        rows: filteredInternships.map((i) => ({
          organization: i.organization,
          role: i.role ?? '—',
          offerType: i.offerType,
          verificationStatus: i.verificationStatus,
        })),
        totalRows: filteredInternships.length,
      })
    }

    if (selectedIds.has('placements')) {
      const filteredOffers = student.placementOffers.filter((p) =>
        inPeriod(p.offeredAt ?? (includeUnverified ? p.createdAt : null)),
      )
      for (const p of filteredOffers) {
        if (p.offerLetterUrl) evidencePaths.add(p.offerLetterUrl)
      }
      sections.push({
        id: 'placements',
        title: 'Placement Offers & Graduate Outcome',
        countingUnit: '1 row per placement offer',
        verificationScope,
        excludedMissingDateCount: student.placementOffers.filter((p) => !p.offeredAt).length,
        summaryMetrics: [{ label: 'Placement Offers', value: filteredOffers.length }],
        columns: [
          { key: 'company', label: 'Company' },
          { key: 'role', label: 'Role' },
          { key: 'packageCtc', label: 'Package' },
          { key: 'status', label: 'Offer Status' },
        ],
        rows: filteredOffers.map((p) => ({
          company: p.companyName,
          role: p.role,
          packageCtc: p.packageCtc ?? '—',
          status: p.status,
        })),
        totalRows: filteredOffers.length,
      })
    }

    if (selectedIds.has('events')) {
      const rawParts = await prisma.eventParticipation.findMany({
        where: {
          institutionId,
          userId: student.userId,
          registrationStatus: 'CONFIRMED',
          attendanceStatus: { in: ['PRESENT', 'ATTENDED'] },
        },
        include: { event: { select: { title: true, startsAt: true, categoryCode: true } } },
        orderBy: { createdAt: 'desc' },
      })
      const parts = rawParts.filter((p) => inIstPeriod(p.event.startsAt))
      sections.push({
        id: 'events',
        title: 'Confirmed Event Participations',
        countingUnit: '1 row per confirmed event participation',
        verificationScope: 'Confirmed registration + present/attended',
        excludedMissingDateCount: 0,
        summaryMetrics: [{ label: 'Events Attended', value: parts.length }],
        columns: [
          { key: 'event', label: 'Event' },
          { key: 'role', label: 'Role' },
          { key: 'date', label: 'Date' },
        ],
        rows: parts.map((p) => ({
          event: p.event.title,
          role: p.role,
          date: formatInstitutionIsoDate(p.event.startsAt),
        })),
        totalRows: parts.length,
      })
    }
  } else if (def.scopeType === 'FACULTY') {
    if (!input.targetUserId) {
      throw new Error('Select a faculty member to generate this faculty portfolio package.')
    }
    const faculty = await prisma.facultyProfile.findUnique({
      where: { institutionId_userId: { institutionId, userId: input.targetUserId } },
      include: {
        user: { select: { firstName: true, lastName: true, email: true } },
        department: { select: { code: true, name: true } },
        education: true,
        experiences: true,
        teachingLoads: true,
        developmentPrograms: {
          where: includeUnverified ? {} : { verificationStatus: 'VERIFIED' },
        },
        researchGrants: {
          where: includeUnverified ? {} : { verificationStatus: 'VERIFIED' },
        },
        consultancies: {
          where: includeUnverified ? {} : { verificationStatus: 'VERIFIED' },
        },
        publicationLinks: {
          include: { canonicalPublication: true },
        },
      },
    })
    if (!faculty) throw new Error('Faculty profile not found.')
    assertDepartmentAccess(allowedDepts, faculty.departmentId)
    if (input.departmentId && faculty.departmentId !== input.departmentId) {
      throw new Error('Selected faculty member does not belong to the requested department.')
    }

    targetLabel = `${faculty.user.firstName} ${faculty.user.lastName} (${faculty.employeeId ?? faculty.user.email})`

    if (selectedIds.has('qualifications')) {
      sections.push({
        id: 'qualifications',
        title: 'Academic Qualifications',
        countingUnit: '1 row per qualification',
        verificationScope: 'Institutional faculty profile',
        excludedMissingDateCount: 0,
        summaryMetrics: [{ label: 'Qualifications', value: faculty.education.length }],
        columns: [
          { key: 'qualification', label: 'Degree' },
          { key: 'institution', label: 'Institution' },
          { key: 'year', label: 'Year' },
        ],
        rows: faculty.education.map((e) => ({
          qualification: e.qualification,
          institution: e.institutionName,
          year: e.yearCompleted ?? '—',
        })),
        totalRows: faculty.education.length,
      })
    }

    if (selectedIds.has('experience')) {
      sections.push({
        id: 'experience',
        title: 'Teaching & Industry Experience',
        countingUnit: '1 row per experience entry',
        verificationScope: 'All-time background — outside selected period totals',
        excludedMissingDateCount: 0,
        summaryMetrics: [{ label: 'Experience Entries', value: faculty.experiences.length }],
        columns: [
          { key: 'type', label: 'Type' },
          { key: 'organization', label: 'Organization' },
          { key: 'title', label: 'Role' },
        ],
        rows: faculty.experiences.map((e) => ({
          type: e.type,
          organization: e.organization,
          title: e.title,
        })),
        totalRows: faculty.experiences.length,
      })
    }

    if (selectedIds.has('workload')) {
      let filteredWorkload = faculty.teachingLoads
      if (emptyPeriod) {
        filteredWorkload = []
      } else if (periodFrom || periodTo) {
        // B02 / C02: Use actual institution AcademicYear boundaries (no hardcoded June–May assumption).
        const instAcademicYears = await prisma.academicYear.findMany({
          where: { institutionId },
          select: { label: true, startDate: true, endDate: true },
        })
        const ayByLabel = new Map(instAcademicYears.map((a) => [a.label.trim().toLowerCase(), a]))
        filteredWorkload = faculty.teachingLoads.filter((w) => {
          const match = ayByLabel.get(String(w.academicYear ?? '').trim().toLowerCase())
          if (!match) return false
          if (periodFrom && match.endDate < periodFrom) return false
          if (periodTo && match.startDate > periodTo) return false
          return true
        })
      }
      sections.push({
        id: 'workload',
        title: 'Teaching Workload',
        countingUnit: '1 row per subject assignment',
        verificationScope: periodFrom || periodTo ? 'Overlapping academic year(s) in selected period' : 'All-time background — outside selected period totals',
        excludedMissingDateCount: 0,
        summaryMetrics: [{ label: 'Courses Taught', value: filteredWorkload.length }],
        columns: [
          { key: 'academicYear', label: 'Academic Year' },
          { key: 'semester', label: 'Semester' },
          { key: 'subject', label: 'Subject' },
          { key: 'hoursPerWeek', label: 'Hours/Week' },
        ],
        rows: filteredWorkload.map((w) => ({
          academicYear: w.academicYear,
          semester: w.semester,
          subject: w.subjectCode ? `${w.subjectCode} — ${w.subjectName}` : w.subjectName,
          hoursPerWeek: w.hoursPerWeek,
        })),
        totalRows: filteredWorkload.length,
      })
    }

    if (selectedIds.has('fdps')) {
      const filteredFdps = faculty.developmentPrograms.filter((f) => inPeriod(f.startDate))
      for (const f of filteredFdps) {
        if (f.documentUrl) evidencePaths.add(f.documentUrl)
      }
      sections.push({
        id: 'fdps',
        title: 'FDPs & Professional Development',
        countingUnit: '1 row per FDP/workshop',
        verificationScope,
        excludedMissingDateCount: 0,
        summaryMetrics: [{ label: 'FDP Programs', value: filteredFdps.length }],
        columns: [
          { key: 'title', label: 'Title' },
          { key: 'organizer', label: 'Organizer' },
          { key: 'mode', label: 'Mode' },
          { key: 'startDate', label: 'Start Date' },
        ],
        rows: filteredFdps.map((f) => ({
          title: f.title,
          organizer: f.organizer,
          mode: f.mode,
          startDate: f.startDate.toISOString().slice(0, 10),
        })),
        totalRows: filteredFdps.length,
      })
    }

    if (selectedIds.has('publications')) {
      const pubs = faculty.publicationLinks
        .map((l) => l.canonicalPublication)
        .filter((p) => (includeUnverified || p.verificationStatus === 'VERIFIED') && inPeriod(p.publishedAt ?? (includeUnverified ? p.createdAt : null)))
      for (const p of pubs) {
        if (p.fileUrl) evidencePaths.add(p.fileUrl)
      }
      sections.push({
        id: 'publications',
        title: 'Research Publications',
        countingUnit: '1 row per canonical publication',
        verificationScope,
        excludedMissingDateCount: 0,
        summaryMetrics: [{ label: 'Publications', value: pubs.length }],
        columns: [
          { key: 'title', label: 'Title' },
          { key: 'venue', label: 'Venue' },
          { key: 'doi', label: 'DOI' },
          { key: 'indexing', label: 'Indexing' },
        ],
        rows: pubs.map((p) => ({
          title: p.title,
          venue: p.journalOrConference ?? '—',
          doi: p.doi ?? '—',
          indexing: p.indexing ?? '—',
        })),
        totalRows: pubs.length,
      })
    }

    if (selectedIds.has('grants_consultancy')) {
      const filteredGrants = faculty.researchGrants.filter((g) => inPeriod(g.startDate ?? (includeUnverified ? g.createdAt : null)))
      const filteredConsult = faculty.consultancies.filter((c) => inPeriod(c.startDate))
      for (const g of filteredGrants) if (g.documentUrl) evidencePaths.add(g.documentUrl)
      for (const c of filteredConsult) if (c.documentUrl) evidencePaths.add(c.documentUrl)
      const combined = [
        ...filteredGrants.map((g) => ({
          kind: 'Grant',
          title: g.title,
          partner: g.fundingAgency,
          amount: g.amount ?? '—',
        })),
        ...filteredConsult.map((c) => ({
          kind: 'Consultancy',
          title: c.title,
          partner: c.clientOrganization,
          amount: c.amount ?? '—',
        })),
      ]
      sections.push({
        id: 'grants_consultancy',
        title: 'Research Grants & Consultancy',
        countingUnit: '1 row per grant or consultancy',
        verificationScope,
        excludedMissingDateCount: 0,
        summaryMetrics: [{ label: 'Total Projects', value: combined.length }],
        columns: [
          { key: 'kind', label: 'Type' },
          { key: 'title', label: 'Title' },
          { key: 'partner', label: 'Agency / Client' },
          { key: 'amount', label: 'Amount' },
        ],
        rows: combined,
        totalRows: combined.length,
      })
    }
  } else {
    // Department, Institution, or Thematic Package -> reuse runStudioReport directly!
    const filters: ReportFilterValues = {
      academicYearId: input.academicYearId ?? undefined,
      departmentId: input.departmentId ?? undefined,
      dateFrom: input.dateFrom ?? undefined,
      dateTo: input.dateTo ?? undefined,
      includeUnverified,
      exportAll: true,
    }

    const activeSections = def.sections.filter(
      (sec) => selectedIds.has(sec.id) && Boolean(sec.reportEntityType),
    )
    const studioResults = await Promise.all(
      activeSections.map(async (sec) => {
        // A03: Forward only filters declared as supported in REPORT_REGISTRY for this section preset.
        const allowed = new Set<string>(REPORT_REGISTRY[sec.reportEntityType!].allowedFilters)
        const secFilters: ReportFilterValues = {
          ...(allowed.has('academicYearId') && input.academicYearId ? { academicYearId: input.academicYearId } : {}),
          ...(allowed.has('departmentId') && input.departmentId ? { departmentId: input.departmentId } : {}),
          ...(allowed.has('dateRange') && input.dateFrom ? { dateFrom: input.dateFrom } : {}),
          ...(allowed.has('dateRange') && input.dateTo ? { dateTo: input.dateTo } : {}),
          includeUnverified,
          exportAll: true,
        }
        return {
          sec,
          studioRes: await runStudioReport(principal, sec.reportEntityType!, secFilters),
        }
      }),
    )

    for (const { sec, studioRes } of studioResults) {
      for (const row of studioRes.rows) {
        const record = row as Record<string, unknown>
        for (const key of ['documentUrl', 'evidenceUrl', 'fileUrl']) {
          const val = record[key]
          if (typeof val === 'string' && val.startsWith(`institutions/${institutionId}/`)) {
            evidencePaths.add(val)
          }
        }
        if (Array.isArray(record.documentUrls)) {
          for (const val of record.documentUrls) {
            if (typeof val === 'string' && val.startsWith(`institutions/${institutionId}/`)) {
              evidencePaths.add(val)
            }
          }
        }
      }
      const secAllowed = new Set<string>(REPORT_REGISTRY[sec.reportEntityType!].allowedFilters)
      const isAllTimeBg = hasPeriodFilter && !secAllowed.has('academicYearId') && !secAllowed.has('dateRange')
      sections.push({
        id: sec.id,
        title: sec.label,
        countingUnit: studioRes.countingUnit ?? sec.label,
        verificationScope: isAllTimeBg
          ? 'All-time background — outside selected period totals'
          : (studioRes.verificationScope ?? verificationScope),
        excludedMissingDateCount: studioRes.excludedMissingDateCount ?? 0,
        summaryMetrics: studioRes.summaryMetrics ?? [],
        columns: studioRes.columns,
        rows: studioRes.rows,
        totalRows: studioRes.totalRows ?? studioRes.rows.length,
      })
    }
  }

  const totalExcludedMissing = sections.reduce((acc, s) => acc + s.excludedMissingDateCount, 0)
  const truncationWarnings: string[] = []
  for (const s of sections) {
    if (s.totalRows > s.rows.length) {
      truncationWarnings.push(
        `${s.title}: showing ${s.rows.length} of ${s.totalRows} matched rows (section export cap).`,
      )
    }
    if (s.rows.length > 50) {
      truncationWarnings.push(
        `${s.title}: Summarized PDF caps tables at 50 rows; XLSX includes ${s.rows.length} of ${s.totalRows} matched rows.`,
      )
    }
  }

  const evidencePathList = [...evidencePaths].filter((p) =>
    p.startsWith(`institutions/${institutionId}/`),
  )
  const docVersionRows =
    evidencePathList.length > 0
      ? await prisma.document.findMany({
          where: { institutionId, pathname: { in: evidencePathList } },
          select: { id: true, pathname: true, ownerUserId: true, version: true, scanStatus: true },
        })
      : []
  const docByUrl = new Map(docVersionRows.map((d) => [d.pathname, d]))
  const evidenceVersions: EvidenceVersionRef[] = evidencePathList
    .filter((pathname) => {
      const doc = docByUrl.get(pathname)
      if (!doc || !isDocumentDownloadAllowed(doc.scanStatus, resolveScanMode())) return false
      if (input.targetUserId && doc.ownerUserId !== input.targetUserId) return false
      return true
    })
    .map((pathname) => {
      const doc = docByUrl.get(pathname)!
      return {
        pathname,
        documentId: doc.id,
        version: doc.version,
      }
    })

  const generatedAt = new Date().toISOString()

  const payloadWithoutId = {
    packageKey: def.key,
    title: def.label,
    institutionName: institution?.name ?? 'Attainly Institution',
    reportHeaderTitle: instConfig.reportHeaderTitle,
    reportHeaderSubtitle: instConfig.reportHeaderSubtitle,
    targetLabel,
    metadata: {
      reportingPeriod,
      appliedFilters: {
        ...(input.departmentId ? { departmentId: input.departmentId } : {}),
        ...(input.academicYearId ? { academicYearId: input.academicYearId } : {}),
        ...(input.targetUserId ? { targetUserId: input.targetUserId } : {}),
      },
      countingUnits: [...new Set(sections.map((s) => s.countingUnit))],
      verificationScope,
      exactnessNote: 'Exact institutional database counts (non-sampled)',
      excludedMissingDateCount: totalExcludedMissing,
      truncationWarnings,
      generatedAt,
      snapshotId: 'PREVIEW',
      disclaimer:
        'Attainly compiles institutional records and verified counts. Templates do not fabricate accreditation scores or guarantee full NAAC/NBA/AICTE compliance.',
    },
    sections,
    evidencePaths: evidencePathList,
    evidenceVersions,
  }

  let snapshotId = `SNAP-${Date.now()}`
  if (input.persistSnapshot !== false) {
    // C03: Persist server-derived effective department scope on package snapshots using the shared helper.
    const storedFilters = buildSnapshotEffectiveScopeFilters(
      allowedDepts,
      payloadWithoutId.metadata.appliedFilters as Record<string, unknown>,
    )
    const snap = await prisma.reportSnapshot.create({
      data: {
        institutionId,
        name: `${def.label} — ${reportingPeriod}`,
        entityType: def.key,
        filters: storedFilters as unknown as Prisma.InputJsonValue,
        metricDefinition: payloadWithoutId.metadata.countingUnits.join(' | ') || def.label,
        verificationScope,
        rowCount: sections.reduce((acc, s) => acc + s.totalRows, 0),
        payload: payloadWithoutId as unknown as Prisma.InputJsonValue,
        createdByUserId: principal.userId,
      },
      select: { id: true },
    })
    snapshotId = snap.id
  }

  payloadWithoutId.metadata.snapshotId = snapshotId
  return {
    snapshotId,
    ...payloadWithoutId,
  }
}
