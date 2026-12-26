import { PortalDashboard } from '@/components/portal-dashboard'
import { FacultyProjectsSection, type FacultyProjectRow } from '@/components/faculty/projects-section'
import { GitHubConnectionPanel } from '@/components/github/connection-panel'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { prisma } from '@/lib/server/db'
import {
  isGitHubContributionsEnabled,
  isGitHubEnabled,
  isUserEligibleForGitHubRollout,
} from '@/lib/server/github/config'
import { getGitHubConnectionSummary } from '@/lib/server/github/service'
import { hasUnlinkedAtColumn } from '@/lib/server/github/sync-service'

export default async function FacultyProjectsPage() {
  const principal = await getCurrentPrincipal()
  const githubEnabled = isGitHubEnabled()
  const githubRolloutEligible = isUserEligibleForGitHubRollout(principal)
  const contributionsEnabled = isGitHubContributionsEnabled()

  const profile = await prisma.facultyProfile.findUnique({
    where: {
      institutionId_userId: {
        institutionId: principal.institutionId,
        userId: principal.userId,
      },
    },
    select: { id: true },
  })

  const hasUnlinkCol = githubEnabled ? await hasUnlinkedAtColumn() : false
  const [rawProjects, githubConnection] = await Promise.all([
    profile
      ? prisma.facultyProject.findMany({
          where: {
            institutionId: principal.institutionId,
            facultyProfileId: profile.id,
          },
          orderBy: { createdAt: 'desc' },
          include: githubEnabled
            ? {
                githubSource: {
                  select: {
                    id: true,
                    repoName: true,
                    visibilityState: true,
                    isFeatured: true,
                    includeInResume: true,
                    availabilityState: true,
                    ...(hasUnlinkCol ? { unlinkedAt: true } : {}),
                  },
                },
              }
            : undefined,
        })
      : Promise.resolve([]),
    githubEnabled ? getGitHubConnectionSummary(principal) : Promise.resolve(null),
  ])

  const projects: FacultyProjectRow[] = rawProjects.map((p) => {
    const rawSrc =
      'githubSource' in p && p.githubSource
        ? (p.githubSource as Omit<NonNullable<FacultyProjectRow['githubSource']>, 'isUnlinked'> & {
            unlinkedAt?: Date | null
          })
        : null
    const src: FacultyProjectRow['githubSource'] = rawSrc
      ? {
          id: rawSrc.id,
          repoName: rawSrc.repoName,
          visibilityState: rawSrc.visibilityState,
          isFeatured: rawSrc.isFeatured,
          includeInResume: rawSrc.includeInResume,
          availabilityState: rawSrc.availabilityState,
          isUnlinked: hasUnlinkCol
            ? Boolean(rawSrc.unlinkedAt)
            : rawSrc.availabilityState === 'UNAVAILABLE',
        }
      : null
    return {
      id: p.id,
      title: p.title,
      description: p.description,
      teamMembers: p.teamMembers,
      techStack: p.techStack,
      outcomes: p.outcomes,
      repositoryUrl: p.repositoryUrl,
      evidenceUrl: p.evidenceUrl,
      startDate: p.startDate ? p.startDate.toISOString().slice(0, 10) : null,
      endDate: p.endDate ? p.endDate.toISOString().slice(0, 10) : null,
      githubSource: src,
    }
  })

  const showGitHubPanel =
    Boolean(githubConnection) &&
    (githubRolloutEligible ||
      githubConnection!.connected ||
      githubConnection!.state === 'RECONNECT_REQUIRED')

  return (
    <PortalDashboard
      portal="faculty"
      content={
        <div className="space-y-6">
          {showGitHubPanel && githubConnection && (
            <GitHubConnectionPanel
              target="FACULTY"
              returnTo="/faculty/projects"
              connection={githubConnection}
              disconnectOnly={!githubRolloutEligible}
              contributionsEnabled={contributionsEnabled}
            />
          )}
          <FacultyProjectsSection projects={projects} />
        </div>
      }
    />
  )
}
