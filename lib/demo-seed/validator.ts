import type { PrismaClient } from '@/generated/prisma/client'
import { DEFAULT_DEMO_SEED_CONFIG, type DemoSeedConfig } from './config'

export interface ValidationReport {
  ok: boolean
  errors: string[]
  summary: {
    totalStudents: number
    totalFaculty: number
    studentsByDept: Record<string, number>
    facultyByDept: Record<string, number>
    studentsByBatch: Record<string, number>
    eventsCount: number
    participationsCount: number
    achievementsCount: number
    futureSemesterRecordsCount: number
    duplicateEnrollments: number
    duplicateEmployeeIds: number
    orphanAchievements: number
  }
}

export async function validateDypsemDataset(
  prisma: PrismaClient,
  config: DemoSeedConfig = DEFAULT_DEMO_SEED_CONFIG,
): Promise<ValidationReport> {
  const errors: string[] = []
  const instId = config.institution.id

  const departments = await prisma.department.findMany({
    where: { institutionId: instId },
    select: { id: true, code: true },
  })
  const deptCodeById = new Map(departments.map((d) => [d.id, d.code]))

  const students = await prisma.studentProfile.findMany({
    where: { institutionId: instId },
    select: { id: true, departmentId: true, batchLabel: true, currentSemester: true, enrollmentNumber: true },
  })
  const faculty = await prisma.facultyProfile.findMany({
    where: { institutionId: instId },
    select: { id: true, departmentId: true, employeeId: true },
  })

  const studentsByDept: Record<string, number> = {}
  const studentsByBatch: Record<string, number> = {}
  const enrollmentSet = new Set<string>()
  let duplicateEnrollments = 0

  for (const s of students) {
    const code = s.departmentId ? (deptCodeById.get(s.departmentId) ?? 'UNKNOWN') : 'NONE'
    studentsByDept[code] = (studentsByDept[code] ?? 0) + 1
    const batch = s.batchLabel ?? 'NONE'
    studentsByBatch[batch] = (studentsByBatch[batch] ?? 0) + 1
    if (s.enrollmentNumber) {
      if (enrollmentSet.has(s.enrollmentNumber)) duplicateEnrollments++
      enrollmentSet.add(s.enrollmentNumber)
    }
  }

  const facultyByDept: Record<string, number> = {}
  const empSet = new Set<string>()
  let duplicateEmployeeIds = 0
  for (const f of faculty) {
    const code = f.departmentId ? (deptCodeById.get(f.departmentId) ?? 'UNKNOWN') : 'NONE'
    facultyByDept[code] = (facultyByDept[code] ?? 0) + 1
    if (f.employeeId) {
      if (empSet.has(f.employeeId)) duplicateEmployeeIds++
      empSet.add(f.employeeId)
    }
  }

  // Verify exact department targets
  for (const d of config.departments) {
    const sCount = studentsByDept[d.code] ?? 0
    if (sCount !== d.studentTarget) {
      errors.push(`Department ${d.code} student count ${sCount} !== ${d.studentTarget}`)
    }
    const fCount = facultyByDept[d.code] ?? 0
    if (fCount !== d.facultyTarget) {
      errors.push(`Department ${d.code} faculty count ${fCount} !== ${d.facultyTarget}`)
    }
  }

  // Verify exact batch counts (300/batch)
  for (const b of config.batches) {
    const bCount = studentsByBatch[b.batchLabel] ?? 0
    if (bCount !== 300) {
      errors.push(`Batch ${b.batchLabel} count ${bCount} !== 300`)
    }
  }

  // Check zero fabricated future semesters (semesterNumber >= student.currentSemester)
  const futureSemesterRows = await prisma.$queryRawUnsafe<Array<{ cnt: string }>>(
    `SELECT COUNT(*)::text AS cnt
     FROM "StudentSemesterRecord" sr
     JOIN "StudentProfile" sp
       ON sp.institution_id = sr.institution_id AND sp.id = sr."studentProfileId"
     WHERE sr.institution_id = $1
       AND sp."currentSemester" IS NOT NULL
       AND sr."semesterNumber" >= sp."currentSemester"`,
    instId,
  )
  const futureSemesterRecordsCount = Number(futureSemesterRows[0]?.cnt ?? 0)
  if (futureSemesterRecordsCount > 0) {
    errors.push(`Found ${futureSemesterRecordsCount} fabricated current/future completed semester records`)
  }

  const orphanAchRows = await prisma.$queryRawUnsafe<Array<{ cnt: string }>>(
    `SELECT COUNT(*)::text AS cnt
     FROM "Achievement" a
     LEFT JOIN "StudentProfile" sp
       ON sp.institution_id = a.institution_id AND sp.id = a."studentProfileId"
     WHERE a.institution_id = $1 AND sp.id IS NULL`,
    instId,
  )
  const orphanAchievements = Number(orphanAchRows[0]?.cnt ?? 0)
  if (orphanAchievements > 0) {
    errors.push(`Found ${orphanAchievements} orphan achievements`)
  }

  const eventsCount = await prisma.event.count({ where: { institutionId: instId } })
  const participationsCount = await prisma.eventParticipation.count({ where: { institutionId: instId } })
  const achievementsCount = await prisma.achievement.count({ where: { institutionId: instId } })

  if (eventsCount < config.eventsTarget) errors.push(`Events count ${eventsCount} < ${config.eventsTarget}`)
  if (participationsCount < config.participationsTarget) errors.push(`Participations count ${participationsCount} < ${config.participationsTarget}`)
  if (duplicateEnrollments > 0) errors.push(`Duplicate enrollments: ${duplicateEnrollments}`)
  if (duplicateEmployeeIds > 0) errors.push(`Duplicate employeeIds: ${duplicateEmployeeIds}`)

  return {
    ok: errors.length === 0,
    errors,
    summary: {
      totalStudents: students.length,
      totalFaculty: faculty.length,
      studentsByDept,
      facultyByDept,
      studentsByBatch,
      eventsCount,
      participationsCount,
      achievementsCount,
      futureSemesterRecordsCount,
      duplicateEnrollments,
      duplicateEmployeeIds,
      orphanAchievements,
    },
  }
}
