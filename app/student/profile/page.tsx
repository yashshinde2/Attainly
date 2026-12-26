import { PortalDashboard } from '@/components/portal-dashboard'
import { StudentProfileSection } from '@/components/student/profile-section'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { getServerSession } from 'next-auth/next'
import { authOptions } from '@/lib/auth'
import { PrismaStudentProfileRepository } from '@/lib/server/repositories/student-profile-repository'
import { readOwnStudentProfile } from '@/lib/server/services/student'
import { getProfileCustomFields } from '@/lib/server/services/institution-config'
import { CustomProfileFieldsCard } from '@/components/shared/custom-profile-fields'
import { ProfileProjectShowcase, type ProfileShowcaseProject } from '@/components/shared/profile-project-showcase'
import { prisma } from '@/lib/server/db'
import { hasSprint708SyncColumns } from '@/lib/server/github/sync-service'
import {
  isGitHubContributionsEnabled,
  isUserEligibleForGitHubRollout,
} from '@/lib/server/github/config'
import { getGitHubConnectionSummary, getOrRefreshContributionCalendar } from '@/lib/server/github/service'
import { GitHubContributionWidget } from '@/components/github/contribution-widget'

const profileRepository = new PrismaStudentProfileRepository()

export default async function StudentProfilePage() {
  const [principal, session] = await Promise.all([
    getCurrentPrincipal(),
    getServerSession(authOptions),
  ])

  const githubRolloutEligible = isUserEligibleForGitHubRollout(principal)
  const contributionsEnabled = isGitHubContributionsEnabled()
  const [profile, githubConnection, contributionData] = await Promise.all([
    readOwnStudentProfile({ principal, repository: profileRepository }),
    githubRolloutEligible ? getGitHubConnectionSummary(principal) : Promise.resolve(null),
    githubRolloutEligible && contributionsEnabled
      ? getOrRefreshContributionCalendar(principal)
      : Promise.resolve(null),
  ])
  const customFields = profile
    ? await getProfileCustomFields(principal, { profileType: 'STUDENT', profileId: profile.id })
    : []

  let showcaseProjects: ProfileShowcaseProject[] = []
  if (profile) {
    const hasSrc = await prisma.$queryRaw<Array<{ present: boolean }>>`
      SELECT to_regclass('public."GitHubProjectSource"') IS NOT NULL AS "present"
    `
    if (hasSrc[0]?.present) {
      const hasNewCols = await hasSprint708SyncColumns()
      const rows = await prisma.gitHubProjectSource.findMany({
        where: {
          institutionId: principal.institutionId,
          ownerUserId: principal.userId,
          visibilityState: 'PROFILE_VISIBLE',
          studentProjectId: { not: null },
        },
        orderBy: [{ isFeatured: 'desc' }, { updatedAt: 'desc' }],
        select: {
          isFeatured: true,
          ...(hasNewCols ? { liveDemoUrl: true } : {}),
          studentProject: {
            select: { id: true, title: true, description: true, techStack: true, repositoryUrl: true },
          },
        },
      })
      showcaseProjects = rows
        .filter((r) => Boolean(r.studentProject))
        .map((r) => ({
          id: r.studentProject!.id,
          title: r.studentProject!.title,
          description: r.studentProject!.description,
          techStack: r.studentProject!.techStack,
          repositoryUrl: r.studentProject!.repositoryUrl,
          liveDemoUrl: hasNewCols ? ((r as { liveDemoUrl?: string | null }).liveDemoUrl ?? null) : null,
          isFeatured: r.isFeatured,
        }))
    }
  }

  return (
    <PortalDashboard
      portal="student"
      content={
        <div className="space-y-6">
          <StudentProfileSection
            studentName={session?.user?.name ?? 'Student'}
            email={session?.user?.email ?? ''}
            profile={profile}
          />
          <ProfileProjectShowcase projects={showcaseProjects} heading="Projects Showcase" />
          {contributionsEnabled &&
            githubConnection?.connected &&
            githubConnection.showContributionGraph &&
            contributionData?.calendar && (
              <GitHubContributionWidget
                calendar={contributionData.calendar}
                githubLogin={githubConnection.githubLogin}
                githubProfileUrl={githubConnection.githubProfileUrl}
                showTotal={githubConnection.showContributionTotal}
                showActiveDays={githubConnection.showActiveDays}
                showProfileLink={githubConnection.showProfileLink}
                fetchedAt={contributionData.fetchedAt}
                stale={contributionData.stale}
              />
            )}
          {profile && (
            <CustomProfileFieldsCard
              profileType="STUDENT"
              profileId={profile.id}
              fields={customFields}
            />
          )}
        </div>
      }
    />
  )
}
