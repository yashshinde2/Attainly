import { PortalDashboard } from '@/components/portal-dashboard'
import { StudentProjectsInternshipsSection } from '@/components/student/projects-internships-section'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { PrismaStudentInternshipRepository } from '@/lib/server/repositories/student-internship-repository'
import { PrismaStudentProjectRepository } from '@/lib/server/repositories/student-project-repository'
import { readOwnStudentInternships, readOwnStudentProjects } from '@/lib/server/services/student'
import { prisma } from '@/lib/server/db'
import {
  isGitHubContributionsEnabled,
  isGitHubEnabled,
  isUserEligibleForGitHubRollout,
} from '@/lib/server/github/config'
import { hasUnlinkedAtColumn } from '@/lib/server/github/sync-service'
import { getGitHubConnectionSummary } from '@/lib/server/github/service'
import { GitHubConnectionPanel } from '@/components/github/connection-panel'

const projectRepository = new PrismaStudentProjectRepository()
const internshipRepository = new PrismaStudentInternshipRepository()

export default async function StudentProjectsPage() {
  const principal = await getCurrentPrincipal()
  const githubEnabled = isGitHubEnabled()
  const githubRolloutEligible = isUserEligibleForGitHubRollout(principal)
  const contributionsEnabled = isGitHubContributionsEnabled()
  const [projects, internships, githubConnection, githubSourceMap] = await Promise.all([
    readOwnStudentProjects({ principal, repository: projectRepository }),
    readOwnStudentInternships({ principal, repository: internshipRepository }),
    githubEnabled ? getGitHubConnectionSummary(principal) : Promise.resolve(null),
    (async () => {
      const exists = await prisma.$queryRaw<Array<{ present: boolean }>>`
        SELECT to_regclass('public."GitHubProjectSource"') IS NOT NULL AS "present"
      `
      if (!exists[0]?.present) return {}
      const hasUnlinkCol = await hasUnlinkedAtColumn()
      const rows = await prisma.gitHubProjectSource.findMany({
        where: {
          institutionId: principal.institutionId,
          ownerUserId: principal.userId,
          studentProjectId: { not: null },
        },
        select: {
          id: true,
          studentProjectId: true,
          repoName: true,
          visibilityState: true,
          includeInResume: true,
          isFeatured: true,
          availabilityState: true,
          ...(hasUnlinkCol ? { unlinkedAt: true } : {}),
        },
      })
      const map: Record<
        string,
        {
          id: string
          repoName: string
          visibilityState: string
          includeInResume: boolean
          isFeatured: boolean
          availabilityState: string
          isUnlinked: boolean
        }
      > = {}
      for (const r of rows) {
        if (r.studentProjectId) {
          map[r.studentProjectId] = {
            id: r.id,
            repoName: r.repoName,
            visibilityState: r.visibilityState,
            includeInResume: r.includeInResume,
            isFeatured: r.isFeatured,
            availabilityState: r.availabilityState,
            isUnlinked: hasUnlinkCol
              ? Boolean((r as { unlinkedAt?: Date | null }).unlinkedAt)
              : r.availabilityState === 'UNAVAILABLE',
          }
        }
      }
      return map
    })(),
  ])
  const showGitHubPanel =
    Boolean(githubConnection) &&
    (githubRolloutEligible ||
      githubConnection!.connected ||
      githubConnection!.state === 'RECONNECT_REQUIRED')

  return (
    <PortalDashboard
      portal="student"
      content={
        <div className="space-y-6">
          {showGitHubPanel && githubConnection && (
            <GitHubConnectionPanel
              target="STUDENT"
              returnTo="/student/projects"
              connection={githubConnection}
              disconnectOnly={!githubRolloutEligible}
              contributionsEnabled={contributionsEnabled}
            />
          )}
          <StudentProjectsInternshipsSection
            projects={projects}
            internships={internships}
            githubSources={githubSourceMap}
            githubRolloutEligible={githubRolloutEligible}
          />
        </div>
      }
    />
  )
}
