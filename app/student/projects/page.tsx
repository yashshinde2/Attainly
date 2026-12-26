import { PortalDashboard } from '@/components/portal-dashboard'
import { StudentProjectsInternshipsSection } from '@/components/student/projects-internships-section'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { PrismaStudentInternshipRepository } from '@/lib/server/repositories/student-internship-repository'
import { PrismaStudentProjectRepository } from '@/lib/server/repositories/student-project-repository'
import { readOwnStudentInternships, readOwnStudentProjects } from '@/lib/server/services/student'
import {
  isGitHubContributionsEnabled,
  isGitHubEnabled,
  isUserEligibleForGitHubRollout,
} from '@/lib/server/github/config'
import { getGitHubConnectionSummary } from '@/lib/server/github/service'
import { GitHubConnectionPanel } from '@/components/github/connection-panel'

const projectRepository = new PrismaStudentProjectRepository()
const internshipRepository = new PrismaStudentInternshipRepository()

export default async function StudentProjectsPage() {
  const principal = await getCurrentPrincipal()
  const githubEnabled = isGitHubEnabled()
  const githubRolloutEligible = isUserEligibleForGitHubRollout(principal)
  const contributionsEnabled = isGitHubContributionsEnabled()
  const [projects, internships, githubConnection] = await Promise.all([
    readOwnStudentProjects({ principal, repository: projectRepository }),
    readOwnStudentInternships({ principal, repository: internshipRepository }),
    githubEnabled ? getGitHubConnectionSummary(principal) : Promise.resolve(null),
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
          <StudentProjectsInternshipsSection projects={projects} internships={internships} />
        </div>
      }
    />
  )
}
