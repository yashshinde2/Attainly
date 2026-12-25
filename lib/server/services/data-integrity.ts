import 'server-only'
import { z } from 'zod'
import { prisma } from '@/lib/server/db'
import { ClientError } from '../api-error'
import { requirePermission, type AuthenticatedPrincipal } from '../authorization'
import { resolveDepartmentScope } from './admin-command'

export interface MissingDepartmentProfile {
  profileId: string
  profileType: 'STUDENT' | 'FACULTY'
  userId: string
  name: string
  email: string
  identifier: string | null
  isActive: boolean
}

export interface DataIntegrityAuditResult {
  generatedAtIso: string
  checks: {
    studentsMissingDepartment: number
    facultyMissingDepartment: number
    duplicateNormalizedEmails: number
    cancelledRegistrationsWithConfirmedAt: number
    confirmedRegistrationsWithoutAttendance: number
    duplicatePublicationContributors: number
    invalidAccessGrantWindows: number | null
    selfReplacedAccessGrants: number | null
  }
  delegationChecksAvailable: boolean
  delegationSchemaNote: string | null
  healthy: boolean
  missingDepartmentProfiles: MissingDepartmentProfile[]
}

/**
 * Reusable read-only institutional data integrity check.
 * Scoped strictly to principal.institutionId and requires institution-wide admin access.
 */
export async function runDataIntegrityAudit(
  principal: AuthenticatedPrincipal,
): Promise<DataIntegrityAuditResult> {
  requirePermission(principal, 'user:manage')
  const allowedDepts = await resolveDepartmentScope(principal)
  if (allowedDepts !== null) {
    throw new ClientError('Institution-wide administrator access is required for data integrity audits.', 403)
  }

  const { institutionId } = principal

  // Explicitly detect whether delegation tables exist (supports legacy pre-delegation schema without broad catch-all).
  const regRows = await prisma.$queryRaw<Array<{ has_access_grant: boolean }>>`
    SELECT (to_regclass('public."AccessGrant"') IS NOT NULL) AS has_access_grant
  `
  const delegationChecksAvailable = Boolean(regRows[0]?.has_access_grant)

  const [countsRows, delegationRows, missingStudents, missingFaculty] = await Promise.all([
    prisma.$queryRaw<
      Array<{
        students_missing_dept: number
        faculty_missing_dept: number
        dup_emails: number
        cancelled_confirmed: number
        confirmed_no_attendance: number
        dup_pub_contributors: number
      }>
    >`
      SELECT
        (SELECT COUNT(*)::int FROM "StudentProfile" WHERE institution_id = ${institutionId} AND "departmentId" IS NULL) AS students_missing_dept,
        (SELECT COUNT(*)::int FROM "FacultyProfile" WHERE institution_id = ${institutionId} AND "departmentId" IS NULL) AS faculty_missing_dept,
        (SELECT COUNT(*)::int FROM (
          SELECT LOWER(TRIM(email)) AS norm_email
          FROM "User"
          WHERE institution_id = ${institutionId}
          GROUP BY LOWER(TRIM(email))
          HAVING COUNT(*) > 1
        ) d) AS dup_emails,
        (SELECT COUNT(*)::int FROM "EventParticipation"
         WHERE institution_id = ${institutionId}
           AND "registrationStatus" = 'CANCELLED'
           AND "confirmedAt" IS NOT NULL) AS cancelled_confirmed,
        (SELECT COUNT(*)::int FROM "EventParticipation"
         WHERE institution_id = ${institutionId}
           AND "confirmedAt" IS NOT NULL
           AND "attendanceStatus" NOT IN ('PRESENT', 'ATTENDED')) AS confirmed_no_attendance,
        (SELECT COUNT(*)::int FROM (
          SELECT "canonicalPublicationId", "facultyProfileId"
          FROM "PublicationContributor"
          WHERE institution_id = ${institutionId}
          GROUP BY "canonicalPublicationId", "facultyProfileId"
          HAVING COUNT(*) > 1
        ) pc) AS dup_pub_contributors
    `,
    delegationChecksAvailable
      ? prisma.$queryRaw<
          Array<{
            invalid_grant_windows: number
            self_replaced_grants: number
          }>
        >`
          SELECT
            (SELECT COUNT(*)::int FROM "AccessGrant"
             WHERE institution_id = ${institutionId}
               AND "expiresAt" <= "validFrom") AS invalid_grant_windows,
            (SELECT COUNT(*)::int FROM "AccessGrant"
             WHERE institution_id = ${institutionId}
               AND "replacedByGrantId" = id) AS self_replaced_grants
        `
      : Promise.resolve(null),
    prisma.studentProfile.findMany({
      where: { institutionId, departmentId: null },
      take: 50,
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        enrollmentNumber: true,
        user: { select: { id: true, firstName: true, lastName: true, email: true, isActive: true } },
      },
    }),
    prisma.facultyProfile.findMany({
      where: { institutionId, departmentId: null },
      take: 50,
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        employeeId: true,
        user: { select: { id: true, firstName: true, lastName: true, email: true, isActive: true } },
      },
    }),
  ])

  const row = countsRows[0]
  const dRow = delegationRows?.[0]
  const checks = {
    studentsMissingDepartment: row?.students_missing_dept ?? 0,
    facultyMissingDepartment: row?.faculty_missing_dept ?? 0,
    duplicateNormalizedEmails: row?.dup_emails ?? 0,
    cancelledRegistrationsWithConfirmedAt: row?.cancelled_confirmed ?? 0,
    confirmedRegistrationsWithoutAttendance: row?.confirmed_no_attendance ?? 0,
    duplicatePublicationContributors: row?.dup_pub_contributors ?? 0,
    invalidAccessGrantWindows: delegationChecksAvailable ? (dRow?.invalid_grant_windows ?? 0) : null,
    selfReplacedAccessGrants: delegationChecksAvailable ? (dRow?.self_replaced_grants ?? 0) : null,
  }

  const healthy = Object.values(checks).every((v) => v === null || v === 0)
  const delegationSchemaNote = delegationChecksAvailable
    ? null
    : 'Delegated access integrity checks are unavailable until the pending delegation migrations are applied.'

  const missingDepartmentProfiles: MissingDepartmentProfile[] = [
    ...missingStudents.map((s) => ({
      profileId: s.id,
      profileType: 'STUDENT' as const,
      userId: s.user.id,
      name: `${s.user.firstName} ${s.user.lastName}`.trim(),
      email: s.user.email,
      identifier: s.enrollmentNumber,
      isActive: s.user.isActive,
    })),
    ...missingFaculty.map((f) => ({
      profileId: f.id,
      profileType: 'FACULTY' as const,
      userId: f.user.id,
      name: `${f.user.firstName} ${f.user.lastName}`.trim(),
      email: f.user.email,
      identifier: f.employeeId,
      isActive: f.user.isActive,
    })),
  ]

  return {
    generatedAtIso: new Date().toISOString(),
    checks,
    delegationChecksAvailable,
    delegationSchemaNote,
    healthy,
    missingDepartmentProfiles,
  }
}

const assignMissingDeptSchema = z.object({
  profileType: z.enum(['STUDENT', 'FACULTY']),
  profileId: z.string().min(1),
  departmentId: z.string().min(1),
  reason: z.string().trim().min(4, 'Please provide a brief reason (at least 4 characters).').max(300),
})

/**
 * Explicitly assigns a department to a StudentProfile or FacultyProfile whose
 * departmentId is currently NULL. Never auto-assigns or silently overwrites an
 * existing department assignment.
 */
export async function assignMissingProfileDepartment(input: {
  principal: AuthenticatedPrincipal
  profileType: 'STUDENT' | 'FACULTY'
  profileId: string
  departmentId: string
  reason: string
}): Promise<{ profileId: string; departmentCode: string }> {
  requirePermission(input.principal, 'user:manage')
  const allowedDepts = await resolveDepartmentScope(input.principal)
  if (allowedDepts !== null) {
    throw new ClientError('Institution-wide administrator access is required to assign missing departments.', 403)
  }

  const parsed = assignMissingDeptSchema.safeParse(input)
  if (!parsed.success) {
    throw new ClientError(parsed.error.issues[0]?.message ?? 'Invalid department assignment request.', 400)
  }

  const { institutionId, userId: actorUserId } = input.principal
  const { profileType, profileId, departmentId, reason } = parsed.data

  const dept = await prisma.department.findFirst({
    where: { institutionId, id: departmentId },
    select: { id: true, code: true, name: true },
  })
  if (!dept) {
    throw new ClientError('Selected department was not found in this institution.', 404)
  }

  await prisma.$transaction(async (tx) => {
    const updatedCount =
      profileType === 'STUDENT'
        ? (
            await tx.studentProfile.updateMany({
              where: { institutionId, id: profileId, departmentId: null },
              data: { departmentId: dept.id },
            })
          ).count
        : (
            await tx.facultyProfile.updateMany({
              where: { institutionId, id: profileId, departmentId: null },
              data: { departmentId: dept.id },
            })
          ).count

    if (updatedCount !== 1) {
      throw new ClientError(
        'Profile not found in this institution or already has an assigned department.',
        409,
      )
    }

    await tx.verificationAuditLog.create({
      data: {
        institutionId,
        itemType: profileType === 'STUDENT' ? 'STUDENT_PROFILE_DEPARTMENT' : 'FACULTY_PROFILE_DEPARTMENT',
        itemId: profileId,
        action: 'MISSING_DEPARTMENT_ASSIGNED',
        actorUserId,
        comment: `Assigned department ${dept.code} (${dept.name}). Reason: ${reason}`,
      },
    })
  })

  return { profileId, departmentCode: dept.code }
}
