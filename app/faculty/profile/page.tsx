import { PortalDashboard } from '@/components/portal-dashboard'
import { FacultyProfileSection } from '@/components/faculty/profile-section'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { getServerSession } from 'next-auth/next'
import { authOptions } from '@/lib/auth'
import { PrismaFacultyProfileRepository } from '@/lib/server/repositories/faculty-profile-repository'
import { readOwnFacultyProfile } from '@/lib/server/services/faculty'
import { getProfileCustomFields } from '@/lib/server/services/institution-config'
import { CustomProfileFieldsCard } from '@/components/shared/custom-profile-fields'
import {
  isGitHubContributionsEnabled,
  isGitHubEnabled,
  isUserEligibleForGitHubRollout,
} from '@/lib/server/github/config'
import { getGitHubConnectionSummary, getOrRefreshContributionCalendar } from '@/lib/server/github/service'
import { GitHubConnectionPanel } from '@/components/github/connection-panel'
import { GitHubContributionWidget } from '@/components/github/contribution-widget'

const profileRepository = new PrismaFacultyProfileRepository()

export default async function FacultyProfilePage() {
  const [principal, session] = await Promise.all([
    getCurrentPrincipal(),
    getServerSession(authOptions),
  ])

  const githubEnabled = isGitHubEnabled()
  const githubRolloutEligible = isUserEligibleForGitHubRollout(principal)
  const contributionsEnabled = isGitHubContributionsEnabled()
  const [profile, githubConnection, contributionData] = await Promise.all([
    readOwnFacultyProfile({ principal, repository: profileRepository }),
    githubEnabled ? getGitHubConnectionSummary(principal) : Promise.resolve(null),
    githubRolloutEligible && contributionsEnabled
      ? getOrRefreshContributionCalendar(principal)
      : Promise.resolve(null),
  ])
  const showGitHubPanel =
    Boolean(githubConnection) &&
    (githubRolloutEligible ||
      githubConnection!.connected ||
      githubConnection!.state === 'RECONNECT_REQUIRED')
  const customFields = profile
    ? await getProfileCustomFields(principal, { profileType: 'FACULTY', profileId: profile.id })
    : []

  return (
    <PortalDashboard
      portal="faculty"
      content={
        <div className="space-y-6">
          <FacultyProfileSection
            facultyName={session?.user?.name ?? 'Faculty'}
            email={session?.user?.email ?? ''}
            profile={profile}
          />
          {showGitHubPanel && githubConnection && (
            <GitHubConnectionPanel
              target="FACULTY"
              returnTo="/faculty/profile"
              connection={githubConnection}
              disconnectOnly={!githubRolloutEligible}
              contributionsEnabled={contributionsEnabled}
            />
          )}
          {contributionsEnabled &&
            githubRolloutEligible &&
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
              profileType="FACULTY"
              profileId={profile.id}
              fields={customFields}
            />
          )}
        </div>
      }
    />
  )
}
