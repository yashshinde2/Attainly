import { PortalDashboard } from '@/components/portal-dashboard'
import { StudentProfileSection } from '@/components/student/profile-section'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { getServerSession } from 'next-auth/next'
import { authOptions } from '@/lib/auth'
import { PrismaStudentProfileRepository } from '@/lib/server/repositories/student-profile-repository'
import { readOwnStudentProfile } from '@/lib/server/services/student'
import { getProfileCustomFields } from '@/lib/server/services/institution-config'
import { CustomProfileFieldsCard } from '@/components/shared/custom-profile-fields'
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
