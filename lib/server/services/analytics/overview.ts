import 'server-only'
import type { AuthenticatedPrincipal } from '@/lib/server/authorization'
import type { AnalyticsScopeInput } from '@/lib/analytics/types'
import { resolveAnalyticsScope, type ResolvedAnalyticsScope } from './scope'
import { getPlacementAnalytics, type PlacementAnalyticsResult } from './placements'
import { getInternshipAnalytics, type InternshipAnalyticsResult } from './internships'
import {
  getEventAnalytics,
  getHackathonAnalytics,
  type EventAnalyticsResult,
  type HackathonAnalyticsResult,
} from './events'
import {
  getStudentDevelopmentAnalytics,
  type StudentDevelopmentAnalyticsResult,
} from './student-development'
import {
  getFacultyResearchAnalytics,
  type FacultyResearchAnalyticsResult,
} from './faculty-research'
import {
  getVerificationAnalytics,
  type VerificationAnalyticsResult,
} from './verification'

export interface InstitutionalAnalyticsOverview {
  scope: {
    institutionId: string
    departmentIds: string[] | null
    academicYearLabel: string | null
    verificationMode: 'VERIFIED_ONLY' | 'ALL_STATUSES'
  }
  placements: PlacementAnalyticsResult
  internships: InternshipAnalyticsResult
  events: EventAnalyticsResult
  hackathons: HackathonAnalyticsResult
  studentDevelopment: StudentDevelopmentAnalyticsResult
  facultyResearch: FacultyResearchAnalyticsResult
  verification: VerificationAnalyticsResult
}

/**
 * Single authoritative entry point powering the Admin Command Center,
 * Department Analytics, Report Studio summaries, and future Sprint 3.3 visualizations.
 */
export async function getInstitutionalAnalyticsOverview(
  principal: AuthenticatedPrincipal,
  input: AnalyticsScopeInput = {},
): Promise<InstitutionalAnalyticsOverview> {
  const scope = await resolveAnalyticsScope(principal, input)
  const [
    placements,
    internships,
    events,
    hackathons,
    studentDevelopment,
    facultyResearch,
    verification,
  ] = await Promise.all([
    getPlacementAnalytics(scope),
    getInternshipAnalytics(scope),
    getEventAnalytics(scope),
    getHackathonAnalytics(scope),
    getStudentDevelopmentAnalytics(scope),
    getFacultyResearchAnalytics(scope),
    getVerificationAnalytics(scope),
  ])

  return {
    scope: {
      institutionId: scope.institutionId,
      departmentIds: scope.departmentIds,
      academicYearLabel: scope.academicYearLabel,
      verificationMode: scope.verificationMode,
    },
    placements,
    internships,
    events,
    hackathons,
    studentDevelopment,
    facultyResearch,
    verification,
  }
}

/**
 * Shared aggregate calculation for delegated department reports.
 * Reuses the exact same SQL aggregate engine as institutional dashboards and Report Studio.
 */
export async function getDelegatedPresetAggregate(
  scope: ResolvedAnalyticsScope,
  preset: 'PLACEMENTS' | 'INTERNSHIPS' | 'HACKATHONS' | 'SPORTS_CULTURAL',
): Promise<{
  rawTotal: number
  distinctContributingStudents: number
  secondaryCount: number
  secondaryLabel: string
  externalCount?: number
  externalDistinctStudents?: number
  internalCount?: number
  internalDistinctStudents?: number
}> {
  if (preset === 'PLACEMENTS') {
    const res = await getPlacementAnalytics(scope)
    return {
      rawTotal: res.totalOffers.value ?? 0,
      distinctContributingStudents: res.uniqueStudentsOffered.value ?? 0,
      secondaryCount: res.uniqueStudentsPlaced.value ?? 0,
      secondaryLabel: 'Unique Placed Students (Accepted)',
    }
  }
  if (preset === 'INTERNSHIPS') {
    const res = await getInternshipAnalytics(scope)
    return {
      rawTotal: res.totalInternships.value ?? 0,
      distinctContributingStudents: res.uniqueStudents.value ?? 0,
      secondaryCount: res.uniqueStudents.value ?? 0,
      secondaryLabel: 'Distinct Students',
    }
  }
  if (preset === 'HACKATHONS') {
    const res = await getHackathonAnalytics(scope)
    return {
      rawTotal: res.combinedTotal,
      distinctContributingStudents: res.uniqueStudents,
      secondaryCount: res.uniqueStudents,
      secondaryLabel: 'Distinct Students',
      externalCount: res.externalAchievements,
      externalDistinctStudents: res.externalUniqueStudents,
      internalCount: res.internalParticipations,
      internalDistinctStudents: res.internalUniqueStudents,
    }
  }
  // SPORTS_CULTURAL
  const res = await getStudentDevelopmentAnalytics(scope)
  return {
    rawTotal: res.sportsCulturalAchievementsCount,
    distinctContributingStudents: res.sportsCulturalUniqueStudents,
    secondaryCount: res.sportsCulturalUniqueStudents,
    secondaryLabel: 'Distinct Students',
  }
}
