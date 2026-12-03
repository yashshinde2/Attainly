import { PortalDashboard } from '@/components/portal-dashboard'
import { StudentAcademicsSection } from '@/components/student/academics-section'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { PrismaStudentEducationRepository } from '@/lib/server/repositories/student-education-repository'
import { PrismaStudentSemesterRepository } from '@/lib/server/repositories/student-semester-repository'
import { readOwnStudentEducation, readOwnStudentSemesters } from '@/lib/server/services/student'
import { getInstitutionConfigOrDefault } from '@/lib/server/services/institution-config'
import { resolveGradingPolicy } from '@/lib/grading-policy'
import { prisma } from '@/lib/server/db'

const educationRepository = new PrismaStudentEducationRepository()
const semesterRepository = new PrismaStudentSemesterRepository()

export default async function StudentAcademicsPage() {
  const principal = await getCurrentPrincipal()
  const [semesters, education, instConfig, profile] = await Promise.all([
    readOwnStudentSemesters({ principal, repository: semesterRepository }),
    readOwnStudentEducation({ principal, repository: educationRepository }),
    getInstitutionConfigOrDefault(principal.institutionId),
    prisma.studentProfile.findUnique({
      where: { institutionId_userId: { institutionId: principal.institutionId, userId: principal.userId } },
      select: { currentSemester: true, academicStatus: true },
    }),
  ])

  const gradingPolicy = resolveGradingPolicy(instConfig)

  return (
    <PortalDashboard
      portal="student"
      content={
        <StudentAcademicsSection
          semesters={semesters}
          education={education}
          gradingPolicy={gradingPolicy}
          currentSemester={profile?.currentSemester ?? null}
          academicStatus={profile?.academicStatus ?? null}
        />
      }
    />
  )
}
