import 'server-only'
import { z } from 'zod'
import { prisma } from '@/lib/server/db'
import type { Prisma, SavedReport } from '@/generated/prisma/client'
import { requirePermission, type AuthenticatedPrincipal } from '../authorization'
import { assertDepartmentAccess, resolveDepartmentScope } from './admin-command'
import { calculateFacultyCompleteness, calculateStudentCompleteness } from '@/lib/completeness'
import { DEFAULT_ACCREDITATION_CRITERIA, type CriterionReferenceItem } from './institution'
import { PrismaSavedReportRepository } from '../repositories/saved-report-repository'
import { REPORT_REGISTRY, type ReportEntityType } from '@/lib/reporting-registry'
import { validateReportFilters } from '../validate-report-filters'
import type { ReportFilterValues } from '@/lib/report-types'

export interface DateRangeFilter {
  from?: string | null
  to?: string | null
}

export interface ReportFilterInput {
  departmentId?: string | null
  batchYear?: number | null
  eventType?: string | null
  dateRange?: DateRangeFilter | null
  includeUnverified?: boolean
  threshold?: number
}

export interface AchievementCategoryStatRow {
  category: string
  verificationStatus: string
  count: number
}

export interface EventParticipationStatRow {
  eventType: string
  role: string
  count: number
}

export interface CertResearchPatentStatRow {
  recordType: string
  departmentName: string
  batchYear: string
  verificationStatus: string
  count: number
}

export interface VerificationAgingRow {
  recordType: string
  label: string
  totalPending: number
  olderThan7Days: number
  olderThan14Days: number
  olderThan30Days: number
}

export interface CompletenessLaggardRow {
  userId: string
  name: string
  email: string
  role: 'STUDENT' | 'FACULTY'
  departmentName: string
  completenessPercentage: number
  missingSections: string[]
}

export interface CriterionCoverageRow {
  code: string
  label: string
  verifiedCount: number
  totalTaggedCount: number
  isGap: boolean
}

export interface AdminAttentionInsights {
  pendingOver7DaysCount: number
  departmentsBelow50Count: number
  zeroCoverageCriteriaCount: number
}

function buildDateRangeWhere(dateRange?: DateRangeFilter | null) {
  if (!dateRange?.from && !dateRange?.to) return undefined
  const filter: { gte?: Date; lte?: Date } = {}
  if (dateRange.from) {
    const d = new Date(dateRange.from)
    if (Number.isNaN(d.getTime())) throw new Error('Invalid start date.')
    filter.gte = d
  }
  if (dateRange.to) {
    const d = new Date(dateRange.to)
    if (Number.isNaN(d.getTime())) throw new Error('Invalid end date.')
    d.setHours(23, 59, 59, 999)
    filter.lte = d
  }
  if (filter.gte && filter.lte && filter.gte > filter.lte) {
    throw new Error('Start date cannot be after end date.')
  }
  return Object.keys(filter).length > 0 ? filter : undefined
}

export async function achievementStatsByCategory(input: {
  principal: AuthenticatedPrincipal
  departmentId?: string | null
  batchYear?: number | null
  dateRange?: DateRangeFilter | null
  includeUnverified?: boolean
}): Promise<AchievementCategoryStatRow[]> {
  requirePermission(input.principal, 'report:view')
  const { institutionId } = input.principal
  const allowedDepts = await resolveDepartmentScope(input.principal)
  if (input.departmentId) assertDepartmentAccess(allowedDepts, input.departmentId)
  const includeUnverified = Boolean(input.includeUnverified)
  const activityDateFilter = buildDateRangeWhere(input.dateRange)

  const studentProfileFilter: Prisma.StudentProfileWhereInput = {}
  if (input.departmentId) {
    studentProfileFilter.departmentId = input.departmentId
  } else if (allowedDepts) {
    studentProfileFilter.departmentId = { in: allowedDepts }
  }
  if (input.batchYear) studentProfileFilter.admissionYear = input.batchYear

  const where: Prisma.AchievementWhereInput = {
    institutionId,
    ...(includeUnverified ? {} : { verificationStatus: 'VERIFIED' }),
    ...(activityDateFilter
      ? {
          OR: [
            { awardedAt: activityDateFilter },
            { awardedAt: null, createdAt: activityDateFilter },
          ],
        }
      : {}),
    ...(Object.keys(studentProfileFilter).length > 0 ? { studentProfile: studentProfileFilter } : {}),
  }

  const grouped = await prisma.achievement.groupBy({
    by: ['category', 'verificationStatus'],
    where,
    _count: { _all: true },
    orderBy: [{ category: 'asc' }, { verificationStatus: 'asc' }],
  })

  return grouped.map((row) => ({
    category: row.category,
    verificationStatus: row.verificationStatus,
    count: row._count._all,
  }))
}

export async function eventParticipationStats(input: {
  principal: AuthenticatedPrincipal
  eventType?: string | null
  departmentId?: string | null
  dateRange?: DateRangeFilter | null
}): Promise<EventParticipationStatRow[]> {
  requirePermission(input.principal, 'report:view')
  const { institutionId } = input.principal
  const startsAtFilter = buildDateRangeWhere(input.dateRange)

  const eventWhere: Prisma.EventWhereInput = {
    institutionId,
    ...(input.eventType ? { type: input.eventType } : {}),
    ...(input.departmentId ? { departmentId: input.departmentId } : {}),
    ...(startsAtFilter ? { startsAt: startsAtFilter } : {}),
  }

  const matchingEvents = await prisma.event.findMany({
    where: eventWhere,
    select: { id: true, type: true },
  })

  if (matchingEvents.length === 0) return []

  const eventTypeById = new Map(matchingEvents.map((e) => [e.id, e.type]))
  const grouped = await prisma.eventParticipation.groupBy({
    by: ['eventId', 'role'],
    where: {
      institutionId,
      eventId: { in: matchingEvents.map((e) => e.id) },
    },
    _count: { _all: true },
  })

  const aggregated = new Map<string, EventParticipationStatRow>()
  for (const row of grouped) {
    const eventType = eventTypeById.get(row.eventId) ?? 'OTHER'
    const key = `${eventType}::${row.role}`
    const existing = aggregated.get(key)
    if (existing) {
      existing.count += row._count._all
    } else {
      aggregated.set(key, {
        eventType,
        role: row.role,
        count: row._count._all,
      })
    }
  }

  return Array.from(aggregated.values()).sort((a, b) =>
    a.eventType.localeCompare(b.eventType) || a.role.localeCompare(b.role),
  )
}

export async function certificationResearchPatentStats(input: {
  principal: AuthenticatedPrincipal
  departmentId?: string | null
  departmentIds?: string[] | null
  batchYear?: number | null
  dateRange?: DateRangeFilter | null
  dateIntervals?: Array<{ from: Date; to: Date }> | null
  includeUnverified?: boolean
  verificationStatus?: 'PENDING' | 'VERIFIED' | 'REJECTED' | 'ALL'
}): Promise<CertResearchPatentStatRow[]> {
  requirePermission(input.principal, 'report:view')
  const { institutionId } = input.principal
  const allowedDepts = await resolveDepartmentScope(input.principal)
  const requestedDeptIds = Array.isArray(input.departmentIds) && input.departmentIds.length > 0
    ? [...new Set(input.departmentIds.map((d) => String(d).trim()).filter(Boolean))]
    : input.departmentId
      ? [input.departmentId]
      : []
  for (const dId of requestedDeptIds) {
    assertDepartmentAccess(allowedDepts, dId)
  }
  const effectiveDeptIds = requestedDeptIds.length > 0 ? requestedDeptIds : allowedDepts
  const includeUnverified = Boolean(input.includeUnverified)
  const createdAtFilter = buildDateRangeWhere(input.dateRange)

  const studentProfileFilter: Prisma.StudentProfileWhereInput = {}
  const facultyProfileFilter: Prisma.FacultyProfileWhereInput = {}
  if (effectiveDeptIds) {
    if (effectiveDeptIds.length === 0) return []
    const deptFilter = effectiveDeptIds.length === 1 ? effectiveDeptIds[0] : { in: effectiveDeptIds }
    studentProfileFilter.departmentId = deptFilter
    facultyProfileFilter.departmentId = deptFilter
  }
  if (input.batchYear) studentProfileFilter.admissionYear = input.batchYear
  const hasStudentFilter = Object.keys(studentProfileFilter).length > 0
  const hasFacultyDeptFilter = Object.keys(facultyProfileFilter).length > 0
  // Student-only batch filter always excludes faculty records
  const excludeFaculty = Boolean(input.batchYear)

  const verificationFilter =
    input.verificationStatus === 'PENDING' || input.verificationStatus === 'VERIFIED' || input.verificationStatus === 'REJECTED'
      ? { verificationStatus: input.verificationStatus }
      : input.verificationStatus === 'ALL' || includeUnverified
        ? {}
        : { verificationStatus: 'VERIFIED' as const }
  const activityOrCreatedFilter = (field: 'issuedAt' | 'publishedAt' | 'filedAt') => {
    if (input.dateIntervals && input.dateIntervals.length > 0) {
      return {
        OR: input.dateIntervals.flatMap((iv) => [
          { [field]: { gte: iv.from, lte: iv.to } },
          { [field]: null, createdAt: { gte: iv.from, lte: iv.to } },
        ]),
      }
    }
    return createdAtFilter
      ? {
          OR: [
            { [field]: createdAtFilter },
            { [field]: null, createdAt: createdAtFilter },
          ],
        }
      : {}
  }
  const certDateFilter = activityOrCreatedFilter('issuedAt')
  const paperDateFilter = activityOrCreatedFilter('publishedAt')
  const patentDateFilter = activityOrCreatedFilter('filedAt')
  const studentBaseWhere = {
    institutionId,
    ...verificationFilter,
    ...(hasStudentFilter ? { studentProfile: studentProfileFilter } : {}),
  }

  // A01: Include department-scoped faculty records using actual department attribution;
  // exclude faculty only when a student-only batchYear filter is applied.
  const [fCertRows, fPaperRows, fPatentRows, fCanonicalPubs] = excludeFaculty
    ? [[], [], [], []]
    : await Promise.all([
        prisma.facultyCertification.findMany({
          where: {
            institutionId,
            ...verificationFilter,
            ...certDateFilter,
            ...(hasFacultyDeptFilter ? { facultyProfile: facultyProfileFilter } : {}),
          },
          select: {
            verificationStatus: true,
            facultyProfile: { select: { department: { select: { name: true } } } },
          },
        }),
        prisma.facultyResearchPaper.findMany({
          where: {
            institutionId,
            ...verificationFilter,
            ...paperDateFilter,
            ...(hasFacultyDeptFilter ? { facultyProfile: facultyProfileFilter } : {}),
          },
          select: {
            verificationStatus: true,
            facultyProfile: { select: { department: { select: { name: true } } } },
          },
        }),
        prisma.facultyPatent.findMany({
          where: {
            institutionId,
            ...verificationFilter,
            ...patentDateFilter,
            ...(hasFacultyDeptFilter ? { facultyProfile: facultyProfileFilter } : {}),
          },
          select: {
            verificationStatus: true,
            facultyProfile: { select: { department: { select: { name: true } } } },
          },
        }),
        prisma.canonicalPublication.findMany({
          where: {
            institutionId,
            ...verificationFilter,
            ...paperDateFilter,
            ...(hasFacultyDeptFilter
              ? { contributors: { some: { facultyProfile: facultyProfileFilter } } }
              : {}),
          },
          select: {
            id: true,
            verificationStatus: true,
            contributors: {
              select: { facultyProfile: { select: { departmentId: true, department: { select: { name: true } } } } },
            },
          },
        }),
      ])

  const aggregated = new Map<string, CertResearchPatentStatRow>()
  const addRow = (
    recordType: string,
    departmentName: string,
    batchYear: string,
    verificationStatus: string,
    count: number,
  ) => {
    const key = `${recordType}::${departmentName}::${batchYear}::${verificationStatus}`
    const existing = aggregated.get(key)
    if (existing) {
      existing.count += count
    } else {
      aggregated.set(key, {
        recordType,
        departmentName,
        batchYear,
        verificationStatus,
        count,
      })
    }
  }

  let profileCursor: string | undefined
  while (true) {
    const profiles = await prisma.studentProfile.findMany({
      where: { institutionId, ...studentProfileFilter, ...(profileCursor ? { id: { gt: profileCursor } } : {}) },
      select: { id: true, admissionYear: true, department: { select: { name: true } } },
      orderBy: { id: 'asc' },
      take: 1000,
    })
    if (!profiles.length) break
    profileCursor = profiles[profiles.length - 1].id
    const meta = new Map(profiles.map((profile) => [profile.id, profile]))
    const baseWhere = { ...studentBaseWhere, studentProfileId: { in: profiles.map((profile) => profile.id) } }
    const [certs, papers, patents] = await Promise.all([
      prisma.studentCertification.groupBy({ by: ['studentProfileId', 'verificationStatus'], where: { ...baseWhere, ...certDateFilter }, _count: { _all: true } }),
      prisma.studentResearchPaper.groupBy({ by: ['studentProfileId', 'verificationStatus'], where: { ...baseWhere, ...paperDateFilter }, _count: { _all: true } }),
      prisma.studentPatent.groupBy({ by: ['studentProfileId', 'verificationStatus'], where: { ...baseWhere, ...patentDateFilter }, _count: { _all: true } }),
    ])
    for (const [recordType, rows] of [
      ['Student Certification', certs],
      ['Student Research Paper', papers],
      ['Student Patent', patents],
    ] as const) {
      for (const row of rows) {
        const profile = meta.get(row.studentProfileId)
        addRow(recordType, profile?.department?.name ?? 'Unassigned',
          profile?.admissionYear ? String(profile.admissionYear) : 'Unassigned',
          row.verificationStatus, row._count._all)
      }
    }
  }

  for (const row of fCertRows) {
    addRow(
      'Faculty Certification',
      row.facultyProfile?.department?.name ?? 'Unassigned',
      'N/A',
      row.verificationStatus,
      1,
    )
  }
  for (const row of fPaperRows) {
    addRow(
      'Faculty Research Paper (Legacy)',
      row.facultyProfile?.department?.name ?? 'Unassigned',
      'N/A',
      row.verificationStatus,
      1,
    )
  }
  for (const row of fCanonicalPubs) {
    // Count each canonical publication once within the requested scope.
    const matchingContribs = hasFacultyDeptFilter
      ? row.contributors.filter((c) => {
          const deptId = c.facultyProfile?.departmentId ?? null
          return deptId !== null && effectiveDeptIds !== null && effectiveDeptIds.includes(deptId)
        })
      : row.contributors
    const deptNames = new Set(
      matchingContribs.map((c) => c.facultyProfile?.department?.name ?? 'Unassigned'),
    )
    const deptLabel =
      deptNames.size === 1
        ? Array.from(deptNames)[0]
        : deptNames.size > 1
          ? 'Multi-Department'
          : 'Unassigned'
    addRow('Faculty Canonical Publication', deptLabel, 'N/A', row.verificationStatus, 1)
  }
  for (const row of fPatentRows) {
    addRow(
      'Faculty Patent',
      row.facultyProfile?.department?.name ?? 'Unassigned',
      'N/A',
      row.verificationStatus,
      1,
    )
  }

  return Array.from(aggregated.values()).sort((a, b) =>
    a.recordType.localeCompare(b.recordType) ||
    a.departmentName.localeCompare(b.departmentName) ||
    a.batchYear.localeCompare(b.batchYear),
  )
}

export async function verificationQueueAging(input: {
  principal: AuthenticatedPrincipal
}): Promise<VerificationAgingRow[]> {
  requirePermission(input.principal, 'report:view')
  const allowedDepts = await resolveDepartmentScope(input.principal)
  // A03: Institution-wide governance report — never expose full-institution counts to department-scoped/unassigned coordinators
  if (allowedDepts !== null) return []
  const { institutionId } = input.principal

  const now = Date.now()
  const dayMs = 24 * 60 * 60 * 1000
  const cutoff7 = now - 7 * dayMs
  const cutoff14 = now - 14 * dayMs
  const cutoff30 = now - 30 * dayMs

  async function summarizePending(
    recordType: string,
    label: string,
    count: (before?: Date) => Promise<number>,
  ): Promise<VerificationAgingRow> {
    const totalPending = await count()
    const olderThan7Days = await count(new Date(cutoff7))
    const olderThan14Days = await count(new Date(cutoff14))
    const olderThan30Days = await count(new Date(cutoff30))
    return {
      recordType,
      label,
      totalPending,
      olderThan7Days,
      olderThan14Days,
      olderThan30Days,
    }
  }

  const pendingWhere = { institutionId, verificationStatus: 'PENDING' as const }

  // Run in two small batches of 4 to stay well within Postgres session pool limits
  const batch1 = await Promise.all([
    summarizePending('ACHIEVEMENT', 'Student Achievements', (before) =>
      prisma.achievement.count({ where: { ...pendingWhere, ...(before ? { createdAt: { lt: before } } : {}) } }),
    ),
    summarizePending('CERTIFICATION', 'Student Certifications', (before) =>
      prisma.studentCertification.count({ where: { ...pendingWhere, ...(before ? { createdAt: { lt: before } } : {}) } }),
    ),
    summarizePending('RESEARCH_PAPER', 'Student Research Papers', (before) =>
      prisma.studentResearchPaper.count({ where: { ...pendingWhere, ...(before ? { createdAt: { lt: before } } : {}) } }),
    ),
    summarizePending('PATENT', 'Student Patents', (before) =>
      prisma.studentPatent.count({ where: { ...pendingWhere, ...(before ? { createdAt: { lt: before } } : {}) } }),
    ),
  ])

  const batch2 = await Promise.all([
    summarizePending('INTERNSHIP', 'Student Internships', (before) =>
      prisma.studentInternship.count({ where: { ...pendingWhere, ...(before ? { createdAt: { lt: before } } : {}) } }),
    ),
    summarizePending('FACULTY_CERTIFICATION', 'Faculty Certifications', (before) =>
      prisma.facultyCertification.count({ where: { ...pendingWhere, ...(before ? { createdAt: { lt: before } } : {}) } }),
    ),
    summarizePending('FACULTY_RESEARCH_PAPER', 'Faculty Research Papers', (before) =>
      prisma.facultyResearchPaper.count({ where: { ...pendingWhere, ...(before ? { createdAt: { lt: before } } : {}) } }),
    ),
    summarizePending('FACULTY_PATENT', 'Faculty Patents', (before) =>
      prisma.facultyPatent.count({ where: { ...pendingWhere, ...(before ? { createdAt: { lt: before } } : {}) } }),
    ),
  ])

  const batch3 = await Promise.all([
    summarizePending('FACULTY_FDP', 'Faculty Professional Development', (before) =>
      prisma.facultyDevelopmentProgram.count({ where: { ...pendingWhere, ...(before ? { createdAt: { lt: before } } : {}) } }),
    ),
    summarizePending('CANONICAL_PUBLICATION', 'Faculty Canonical Publications', (before) =>
      prisma.canonicalPublication.count({ where: { ...pendingWhere, ...(before ? { createdAt: { lt: before } } : {}) } }),
    ),
    summarizePending('FACULTY_GRANT', 'Faculty Research Grants', (before) =>
      prisma.facultyResearchGrant.count({ where: { ...pendingWhere, ...(before ? { createdAt: { lt: before } } : {}) } }),
    ),
    summarizePending('FACULTY_CONSULTANCY', 'Faculty Consultancy', (before) =>
      prisma.facultyConsultancy.count({ where: { ...pendingWhere, ...(before ? { createdAt: { lt: before } } : {}) } }),
    ),
  ])

  const batch4 = await Promise.all([
    summarizePending('FACULTY_CONTRIBUTION', 'Faculty Contributions', (before) =>
      prisma.facultyContribution.count({ where: { ...pendingWhere, ...(before ? { createdAt: { lt: before } } : {}) } }),
    ),
  ])

  return [...batch1, ...batch2, ...batch3, ...batch4]
}

async function* readById<T extends { id: string }>(query: (after?: string) => Promise<T[]>) {
  let after: string | undefined
  while (true) {
    const rows = await query(after)
    if (!rows.length) return
    yield* rows
    after = rows[rows.length - 1].id
  }
}

export async function profileCompletenessLaggards(input: {
  principal: AuthenticatedPrincipal
  threshold?: number
  departmentId?: string | null
}): Promise<CompletenessLaggardRow[]> {
  const laggards: CompletenessLaggardRow[] = []
  for await (const row of streamCompletenessLaggards(input)) laggards.push(row)
  return laggards.sort((a, b) => a.completenessPercentage - b.completenessPercentage)
}

export async function* streamCompletenessLaggards(input: {
  principal: AuthenticatedPrincipal
  threshold?: number
  departmentId?: string | null
}): AsyncGenerator<CompletenessLaggardRow> {
  requirePermission(input.principal, 'report:view')
  const { institutionId } = input.principal
  const allowedDepts = await resolveDepartmentScope(input.principal)
  if (input.departmentId) assertDepartmentAccess(allowedDepts, input.departmentId)
  const effectiveDeptFilter = input.departmentId
    ? input.departmentId
    : allowedDepts
      ? { in: allowedDepts }
      : undefined
  const threshold = typeof input.threshold === 'number' && !Number.isNaN(input.threshold) ? input.threshold : 60

  const studentOptions = {
    where: {
      institutionId,
      ...(effectiveDeptFilter !== undefined ? { departmentId: effectiveDeptFilter } : {}),
    },
    select: {
      id: true,
      enrollmentNumber: true,
      departmentId: true,
      phone: true,
      department: { select: { name: true } },
      user: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          _count: { select: { eventEntries: true } },
        },
      },
      _count: {
        select: {
          education: true,
          semesterRecords: true,
          achievements: true,
          certifications: true,
          researchPapers: true,
          patents: true,
          projects: true,
          internships: true,
          skills: true,
        },
      },
    },
  } satisfies Prisma.StudentProfileFindManyArgs
  const facultyOptions = {
    where: {
      institutionId,
      ...(effectiveDeptFilter !== undefined ? { departmentId: effectiveDeptFilter } : {}),
    },
    select: {
      id: true,
      phone: true,
      office: true,
      linkedinUrl: true,
      researchGateOrOrcidUrl: true,
      department: { select: { name: true } },
      user: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
        },
      },
      _count: {
        select: {
          education: true,
          experiences: true,
          certifications: true,
          researchPapers: true,
          patents: true,
        },
      },
    },
  } satisfies Prisma.FacultyProfileFindManyArgs
  const students = readById((after) => prisma.studentProfile.findMany({
    ...studentOptions, take: 500, orderBy: { id: 'asc' },
    where: { ...studentOptions.where, ...(after ? { id: { gt: after } } : {}) },
  }))
  const faculty = readById((after) => prisma.facultyProfile.findMany({
    ...facultyOptions, take: 500, orderBy: { id: 'asc' },
    where: { ...facultyOptions.where, ...(after ? { id: { gt: after } } : {}) },
  }))

  for await (const s of students) {
    const result = calculateStudentCompleteness({
      hasPersonalInfo: Boolean(s.enrollmentNumber || s.departmentId || s.phone),
      educationCount: s._count.education,
      semesterCount: s._count.semesterRecords,
      achievementCount: s._count.achievements,
      participationCount: s.user._count.eventEntries,
      certificationCount: s._count.certifications,
      researchPaperCount: s._count.researchPapers,
      patentCount: s._count.patents,
      projectCount: s._count.projects,
      internshipCount: s._count.internships,
      skillCount: s._count.skills,
    })
    if (result.percentage < threshold) {
      yield {
        userId: s.user.id,
        name: `${s.user.firstName} ${s.user.lastName}`.trim(),
        email: s.user.email,
        role: 'STUDENT',
        departmentName: s.department?.name ?? 'Unassigned',
        completenessPercentage: result.percentage,
        missingSections: result.missingSections,
      }
    }
  }

  for await (const f of faculty) {
    const result = calculateFacultyCompleteness({
      hasPersonalInfo: Boolean(f.phone || f.office || f.linkedinUrl || f.researchGateOrOrcidUrl),
      educationCount: f._count.education,
      experienceCount: f._count.experiences,
      certificationCount: f._count.certifications,
      researchPaperCount: f._count.researchPapers,
      patentCount: f._count.patents,
    })
    if (result.percentage < threshold) {
      yield {
        userId: f.user.id,
        name: `${f.user.firstName} ${f.user.lastName}`.trim(),
        email: f.user.email,
        role: 'FACULTY',
        departmentName: f.department?.name ?? 'Faculty',
        completenessPercentage: result.percentage,
        missingSections: result.missingSections,
      }
    }
  }

}

export async function criterionCoverageReport(input: {
  principal: AuthenticatedPrincipal
  includeUnverified?: boolean
}): Promise<CriterionCoverageRow[]> {
  requirePermission(input.principal, 'report:view')
  const allowedDepts = await resolveDepartmentScope(input.principal)
  // A03: Institution-wide governance report — never expose full-institution counts to department-scoped/unassigned coordinators
  if (allowedDepts !== null) return []
  const { institutionId } = input.principal
  const includeUnverified = Boolean(input.includeUnverified)

  const customCriterionTags = await prisma.criterionTag.findMany({
    where: { institutionId, itemType: 'REFERENCE_CODE' },
    select: { itemId: true, criterionCode: true },
    orderBy: { createdAt: 'asc' },
  })

  const customCriteria: CriterionReferenceItem[] = customCriterionTags.map((tag) => {
    const parts = tag.criterionCode.split(':::')
    return {
      code: tag.itemId,
      label: parts.length > 1 ? parts.slice(1).join(':::') : tag.criterionCode,
    }
  })

  const existingCodes = new Set(customCriteria.map((c) => c.code))
  const allCriteria: CriterionReferenceItem[] = [
    ...DEFAULT_ACCREDITATION_CRITERIA.filter((c) => !existingCodes.has(c.code)),
    ...customCriteria,
  ]

  const verifiedCounts = new Map<string, number>()
  const totalTaggedCounts = new Map<string, number>()

  let cursor: string | undefined
  while (true) {
    const itemTags = await prisma.criterionTag.findMany({
      where: {
        institutionId,
        itemType: { notIn: ['INSTITUTION_SETTING', 'REFERENCE_CODE'] },
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
      select: { id: true, itemType: true, itemId: true, criterionCode: true },
      orderBy: { id: 'asc' },
      take: 1000,
    })
    if (!itemTags.length) break
    cursor = itemTags[itemTags.length - 1].id
    // Group itemIds by itemType to verify underlying verificationStatus
    const idsByType = new Map<string, string[]>()
    for (const tag of itemTags) {
      const list = idsByType.get(tag.itemType) ?? []
      list.push(tag.itemId)
      idsByType.set(tag.itemType, list)
    }

    const verifiedIdsByType = new Map<string, Set<string>>()
    const fetchVerifiedIds = async (
      itemType: string,
      query: (ids: string[]) => Promise<Array<{ id: string }>>,
    ) => {
      const ids = idsByType.get(itemType)
      if (!ids?.length) return
      const rows = await query(ids)
      verifiedIdsByType.set(itemType, new Set(rows.map((r) => r.id)))
    }

    await Promise.all([
      fetchVerifiedIds('ACHIEVEMENT', (ids) =>
        prisma.achievement.findMany({
          where: { institutionId, id: { in: ids }, ...(includeUnverified ? {} : { verificationStatus: 'VERIFIED' }) },
          select: { id: true },
        }),
      ),
      fetchVerifiedIds('CERTIFICATION', (ids) =>
        prisma.studentCertification.findMany({
          where: { institutionId, id: { in: ids }, ...(includeUnverified ? {} : { verificationStatus: 'VERIFIED' }) },
          select: { id: true },
        }),
      ),
      fetchVerifiedIds('RESEARCH_PAPER', (ids) =>
        prisma.studentResearchPaper.findMany({
          where: { institutionId, id: { in: ids }, ...(includeUnverified ? {} : { verificationStatus: 'VERIFIED' }) },
          select: { id: true },
        }),
      ),
      fetchVerifiedIds('PATENT', (ids) =>
        prisma.studentPatent.findMany({
          where: { institutionId, id: { in: ids }, ...(includeUnverified ? {} : { verificationStatus: 'VERIFIED' }) },
          select: { id: true },
        }),
      ),
      fetchVerifiedIds('INTERNSHIP', (ids) =>
        prisma.studentInternship.findMany({
          where: { institutionId, id: { in: ids }, ...(includeUnverified ? {} : { verificationStatus: 'VERIFIED' }) },
          select: { id: true },
        }),
      ),
      fetchVerifiedIds('FACULTY_CERTIFICATION', (ids) =>
        prisma.facultyCertification.findMany({
          where: { institutionId, id: { in: ids }, ...(includeUnverified ? {} : { verificationStatus: 'VERIFIED' }) },
          select: { id: true },
        }),
      ),
      fetchVerifiedIds('FACULTY_RESEARCH_PAPER', (ids) =>
        prisma.facultyResearchPaper.findMany({
          where: { institutionId, id: { in: ids }, ...(includeUnverified ? {} : { verificationStatus: 'VERIFIED' }) },
          select: { id: true },
        }),
      ),
      fetchVerifiedIds('FACULTY_PATENT', (ids) =>
        prisma.facultyPatent.findMany({
          where: { institutionId, id: { in: ids }, ...(includeUnverified ? {} : { verificationStatus: 'VERIFIED' }) },
          select: { id: true },
        }),
      ),
      fetchVerifiedIds('FACULTY_FDP', (ids) =>
        prisma.facultyDevelopmentProgram.findMany({
          where: { institutionId, id: { in: ids }, ...(includeUnverified ? {} : { verificationStatus: 'VERIFIED' }) },
          select: { id: true },
        }),
      ),
      fetchVerifiedIds('CANONICAL_PUBLICATION', (ids) =>
        prisma.canonicalPublication.findMany({
          where: { institutionId, id: { in: ids }, ...(includeUnverified ? {} : { verificationStatus: 'VERIFIED' }) },
          select: { id: true },
        }),
      ),
      fetchVerifiedIds('FACULTY_GRANT', (ids) =>
        prisma.facultyResearchGrant.findMany({
          where: { institutionId, id: { in: ids }, ...(includeUnverified ? {} : { verificationStatus: 'VERIFIED' }) },
          select: { id: true },
        }),
      ),
      fetchVerifiedIds('FACULTY_CONSULTANCY', (ids) =>
        prisma.facultyConsultancy.findMany({
          where: { institutionId, id: { in: ids }, ...(includeUnverified ? {} : { verificationStatus: 'VERIFIED' }) },
          select: { id: true },
        }),
      ),
      fetchVerifiedIds('FACULTY_CONTRIBUTION', (ids) =>
        prisma.facultyContribution.findMany({
          where: { institutionId, id: { in: ids }, ...(includeUnverified ? {} : { verificationStatus: 'VERIFIED' }) },
          select: { id: true },
        }),
      ),
    ])

    for (const tag of itemTags) {
      totalTaggedCounts.set(tag.criterionCode, (totalTaggedCounts.get(tag.criterionCode) ?? 0) + 1)
      const verifiedSet = verifiedIdsByType.get(tag.itemType)
      if (verifiedSet?.has(tag.itemId)) {
        verifiedCounts.set(tag.criterionCode, (verifiedCounts.get(tag.criterionCode) ?? 0) + 1)
      }
    }

  }

  return allCriteria.map((criterion) => {
    const verifiedCount = verifiedCounts.get(criterion.code) ?? 0
    const totalTaggedCount = totalTaggedCounts.get(criterion.code) ?? 0
    return {
      code: criterion.code,
      label: criterion.label,
      verifiedCount,
      totalTaggedCount,
      isGap: verifiedCount === 0,
    }
  })
}

export async function getAdminAttentionInsights(input: {
  principal: AuthenticatedPrincipal
}): Promise<AdminAttentionInsights> {
  requirePermission(input.principal, 'report:view')
  const { institutionId } = input.principal

  const agingRows = await verificationQueueAging({ principal: input.principal })
  const coverageRows = await criterionCoverageReport({ principal: input.principal })
  const [departments, students] = await Promise.all([
    prisma.department.findMany({
      where: { institutionId },
      select: { id: true },
    }),
    prisma.studentProfile.findMany({
      where: { institutionId, departmentId: { not: null } },
      select: {
        departmentId: true,
        enrollmentNumber: true,
        phone: true,
        user: { select: { _count: { select: { eventEntries: true } } } },
        _count: {
          select: {
            education: true,
            semesterRecords: true,
            achievements: true,
            certifications: true,
            researchPapers: true,
            patents: true,
            projects: true,
            internships: true,
            skills: true,
          },
        },
      },
    }),
  ])

  const pendingOver7DaysCount = agingRows.reduce((sum, r) => sum + r.olderThan7Days, 0)
  const zeroCoverageCriteriaCount = coverageRows.filter((r) => r.isGap).length

  const deptTotals = new Map<string, { sum: number; count: number }>()
  for (const s of students) {
    if (!s.departmentId) continue
    const result = calculateStudentCompleteness({
      hasPersonalInfo: Boolean(s.enrollmentNumber || s.departmentId || s.phone),
      educationCount: s._count.education,
      semesterCount: s._count.semesterRecords,
      achievementCount: s._count.achievements,
      participationCount: s.user._count.eventEntries,
      certificationCount: s._count.certifications,
      researchPaperCount: s._count.researchPapers,
      patentCount: s._count.patents,
      projectCount: s._count.projects,
      internshipCount: s._count.internships,
      skillCount: s._count.skills,
    })
    const entry = deptTotals.get(s.departmentId) ?? { sum: 0, count: 0 }
    entry.sum += result.percentage
    entry.count += 1
    deptTotals.set(s.departmentId, entry)
  }

  let departmentsBelow50Count = 0
  for (const dept of departments) {
    const stats = deptTotals.get(dept.id)
    if (stats && stats.count > 0 && stats.sum / stats.count < 50) {
      departmentsBelow50Count += 1
    }
  }

  return {
    pendingOver7DaysCount,
    departmentsBelow50Count,
    zeroCoverageCriteriaCount,
  }
}

const REGISTERED_ENTITY_TYPES = Object.keys(REPORT_REGISTRY) as [ReportEntityType, ...ReportEntityType[]]

const savedReportSchema = z.object({
  name: z.string().trim().min(1).max(140),
  entityType: z.enum(REGISTERED_ENTITY_TYPES),
  filters: z.record(z.string(), z.unknown()),
})

const savedReportRepository = new PrismaSavedReportRepository()

export async function listSavedReports(input: {
  principal: AuthenticatedPrincipal
}): Promise<SavedReport[]> {
  requirePermission(input.principal, 'report:view')
  return savedReportRepository.listByInstitution({
    institutionId: input.principal.institutionId,
  })
}

export async function saveReportDefinition(input: {
  principal: AuthenticatedPrincipal
  data: unknown
}): Promise<SavedReport> {
  requirePermission(input.principal, 'report:view')
  const parsed = savedReportSchema.parse(input.data)
  const cleanFilters = validateReportFilters(parsed.entityType, parsed.filters as ReportFilterValues)
  return savedReportRepository.create({
    institutionId: input.principal.institutionId,
    createdByUserId: input.principal.userId,
    name: parsed.name,
    entityType: parsed.entityType,
    filters: cleanFilters as unknown as Prisma.InputJsonValue,
  })
}

export async function deleteSavedReportDefinition(input: {
  principal: AuthenticatedPrincipal
  id: string
}): Promise<void> {
  requirePermission(input.principal, 'report:view')
  return savedReportRepository.deleteById({
    institutionId: input.principal.institutionId,
    id: input.id,
  })
}
