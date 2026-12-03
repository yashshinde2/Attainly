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
    preAdmissionActivitiesCount: number
    outOfRangeEventsCount: number
    activeNonAllowlistedUsersCount: number
    legacyAttendedRowsCount: number
    invalidDocumentTargetsCount: number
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

  // AUD-03: Check zero events outside configured academic years (2023-07-01 .. referenceDate)
  const minAyStart = new Date(config.academicYears[0].startDate)
  const maxRefEnd = new Date(`${config.referenceDate}T23:59:59.999Z`)
  const outOfRangeEventsCount = await prisma.event.count({
    where: {
      institutionId: instId,
      OR: [{ startsAt: { lt: minAyStart } }, { endsAt: { gt: maxRefEnd } }],
    },
  })
  if (outOfRangeEventsCount > 0) {
    errors.push(`Found ${outOfRangeEventsCount} events outside configured academic years`)
  }

  // AUD-03: Check zero student achievements predating admissionYear-07-01
  const preAdmissionRows = await prisma.$queryRawUnsafe<Array<{ cnt: string }>>(
    `SELECT COUNT(*)::text AS cnt
     FROM "Achievement" a
     JOIN "StudentProfile" sp
       ON sp.institution_id = a.institution_id AND sp.id = a."studentProfileId"
     WHERE a.institution_id = $1
       AND a."awardedAt" IS NOT NULL
       AND sp."admissionYear" IS NOT NULL
       AND a."awardedAt" < make_date(sp."admissionYear", 7, 1)`,
    instId,
  )
  const preAdmissionActivitiesCount = Number(preAdmissionRows[0]?.cnt ?? 0)
  if (preAdmissionActivitiesCount > 0) {
    errors.push(`Found ${preAdmissionActivitiesCount} pre-admission achievements`)
  }

  // AUD-01: Check zero active non-allowlisted users
  const activeNonAllowlistedUsersCount = await prisma.user.count({
    where: {
      institutionId: instId,
      isActive: true,
      email: { notIn: config.allowlistedEmails },
    },
  })
  if (activeNonAllowlistedUsersCount > 0) {
    errors.push(`Found ${activeNonAllowlistedUsersCount} active non-allowlisted users`)
  }

  // AUD-16: Check zero legacy 'ATTENDED' attendanceStatus rows
  const legacyAttendedRowsCount = await prisma.eventParticipation.count({
    where: { institutionId: instId, attendanceStatus: 'ATTENDED' },
  })
  if (legacyAttendedRowsCount > 0) {
    errors.push(`Found ${legacyAttendedRowsCount} legacy ATTENDED attendanceStatus rows`)
  }

  // AUD-04: Check documents reference valid StudentCertification IDs
  const docs = await prisma.document.findMany({
    where: { institutionId: instId },
    select: { id: true, entityType: true, entityId: true },
  })
  const certIds = new Set(
    (
      await prisma.studentCertification.findMany({
        where: { institutionId: instId, id: { in: docs.map((d) => d.entityId).filter((x): x is string => Boolean(x)) } },
        select: { id: true },
      })
    ).map((c) => c.id),
  )
  const invalidDocumentTargetsCount = docs.filter(
    (d) => d.entityType !== 'STUDENT_CERTIFICATION' || !d.entityId || !certIds.has(d.entityId),
  ).length
  if (invalidDocumentTargetsCount > 0) {
    errors.push(`Found ${invalidDocumentTargetsCount} documents with invalid entity references`)
  }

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
      preAdmissionActivitiesCount,
      outOfRangeEventsCount,
      activeNonAllowlistedUsersCount,
      legacyAttendedRowsCount,
      invalidDocumentTargetsCount,
      duplicateEnrollments,
      duplicateEmployeeIds,
      orphanAchievements,
    },
  }
}
