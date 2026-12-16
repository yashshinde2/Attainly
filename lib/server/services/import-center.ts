import 'server-only'
import { randomUUID } from 'node:crypto'
import { hash } from 'bcryptjs'
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/server/db'
import { ClientError } from '@/lib/server/api-error'
import {
  AuthorizationError,
  requirePermission,
  type AuthenticatedPrincipal,
} from '@/lib/server/authorization'
import { assertDepartmentAccess, resolveDepartmentScope } from './admin-command'
import { invalidateInstitutionOverviewCache } from '@/lib/server/overview-cache'
import { generateTemporaryPassword } from '@/lib/server/password'
import { validateCompletedSemesterChronology } from '@/lib/academic-chronology'
import {
  IMPORT_CATALOG,
  isImportTypeKey,
  suggestColumnMapping,
  type ImportTypeKey,
} from '@/lib/import-types'
import {
  buildImportErrorReportCsv,
  parseSpreadsheetBuffer,
} from '@/lib/server/import-parsers'
import {
  applyColumnMapping,
  validateImportRow,
} from '@/lib/server/import-validators'
import { getInstitutionConfigOrDefault } from './institution-config'
import { resolveGradingPolicy } from '@/lib/grading-policy'
import {
  executeConflictAwareRollback,
  previewImportRollback,
  snapshotTargetRecord,
} from './import-rollback'
import {
  resolveHistoricalFacultyAttribution,
  resolveHistoricalStudentAttribution,
} from './lifecycle'

const BATCH_SIZE = 250
export const IMPORT_SYNC_ROW_THRESHOLD = 250

export type ConflictMode = 'CREATE_ONLY' | 'UPDATE_EXISTING' | 'SKIP_EXISTING'

export function assertCanAccessImportCenter(principal: AuthenticatedPrincipal): void {
  const hasAdminImport =
    principal.permissions.includes('user:import') ||
    principal.permissions.includes('user:manage') ||
    principal.permissions.includes('institution:manage')
  const hasDeptCoord =
    principal.permissions.includes('record:verify') &&
    principal.permissions.includes('report:view')

  if (!hasAdminImport && !hasDeptCoord) {
    throw new AuthorizationError('Missing permission to access the Institutional Import Center.')
  }
}

export interface StagedImportPreview {
  jobId: string
  importType: ImportTypeKey
  fileName: string
  fileFormat: 'CSV' | 'XLSX'
  headers: string[]
  columnMapping: Record<string, string>
  totalRows: number
  validRows: number
  invalidRows: number
  previewSummary: {
    willCreate: number
    willUpdate: number
    willSkip: number
    invalid: number
  }
  previewRows: Array<{
    rowNumber: number
    status: string
    actionPreview: 'CREATE' | 'UPDATE' | 'SKIP' | 'INVALID'
    matchKey: string | null
    errorMessage: string | null
    rawPayload: Record<string, string>
  }>
  duplicateFileWarning?: string
}

interface LookupContext {
  institutionId: string
  allowedDepts: string[] | null
  deptByCode: Map<string, { id: string; code: string; name: string }>
  courseByCode: Map<string, { id: string; code: string; departmentId: string }>
  studentByEnrollment: Map<string, { id: string; userId: string; departmentId: string | null; enrollmentNumber: string | null; currentSemester?: number | null; academicStatus?: string | null; courseCode?: string | null; courseName?: string | null; admissionYear?: number | null; graduationYear?: number | null }>
  studentByEmail: Map<string, { id: string; userId: string; departmentId: string | null; enrollmentNumber: string | null; currentSemester?: number | null; academicStatus?: string | null; courseCode?: string | null; courseName?: string | null; admissionYear?: number | null; graduationYear?: number | null }>
  facultyByEmployeeId: Map<string, { id: string; userId: string; departmentId: string | null; employeeId: string | null }>
  facultyByEmail: Map<string, { id: string; userId: string; departmentId: string | null; employeeId: string | null }>
  roleIdByKey: Map<string, string>
}

async function buildLookupContext(
  principal: AuthenticatedPrincipal,
  importType: ImportTypeKey,
  normalizedRows: Array<Record<string, unknown>>,
): Promise<LookupContext> {
  const { institutionId } = principal
  const allowedDepts = await resolveDepartmentScope(principal)

  if (allowedDepts !== null && IMPORT_CATALOG[importType].adminOnly) {
    throw new AuthorizationError(
      `Import type "${IMPORT_CATALOG[importType].label}" requires institution-wide administrator privileges.`,
    )
  }

  const enrollmentKeys = new Set<string>()
  const employeeKeys = new Set<string>()
  const emailKeys = new Set<string>()

  for (const row of normalizedRows) {
    if (typeof row.enrollmentNumber === 'string' && row.enrollmentNumber) {
      enrollmentKeys.add(row.enrollmentNumber)
    }
    if (typeof row.employeeId === 'string' && row.employeeId) {
      employeeKeys.add(row.employeeId)
    }
    if (typeof row.email === 'string' && row.email) {
      emailKeys.add(row.email.toLowerCase())
    }
    if (row.ownerType === 'STUDENT' && typeof row.ownerIdentifier === 'string') {
      enrollmentKeys.add(row.ownerIdentifier)
    }
    if (row.ownerType === 'FACULTY' && typeof row.ownerIdentifier === 'string') {
      employeeKeys.add(row.ownerIdentifier)
    }
  }

  const [departments, courses, roles, students, faculties] = await Promise.all([
    prisma.department.findMany({
      where: { institutionId },
      select: { id: true, code: true, name: true },
    }),
    prisma.course.findMany({
      where: { institutionId },
      select: { id: true, code: true, departmentId: true },
    }),
    prisma.role.findMany({
      where: { institutionId, key: { in: ['STUDENT', 'FACULTY'] } },
      select: { id: true, key: true },
    }),
    enrollmentKeys.size > 0 || emailKeys.size > 0
      ? prisma.studentProfile.findMany({
          where: {
            institutionId,
            OR: [
              ...(enrollmentKeys.size > 0 ? [{ enrollmentNumber: { in: [...enrollmentKeys] } }] : []),
              ...(emailKeys.size > 0 ? [{ user: { email: { in: [...emailKeys] } } }] : []),
            ],
          },
          select: {
            id: true,
            userId: true,
            departmentId: true,
            enrollmentNumber: true,
            currentSemester: true,
            academicStatus: true,
            admissionYear: true,
            graduationYear: true,
            course: { select: { code: true, name: true } },
            user: { select: { email: true } },
          },
        })
      : Promise.resolve([]),
    employeeKeys.size > 0 || emailKeys.size > 0
      ? prisma.facultyProfile.findMany({
          where: {
            institutionId,
            OR: [
              ...(employeeKeys.size > 0 ? [{ employeeId: { in: [...employeeKeys] } }] : []),
              ...(emailKeys.size > 0 ? [{ user: { email: { in: [...emailKeys] } } }] : []),
            ],
          },
          select: {
            id: true,
            userId: true,
            departmentId: true,
            employeeId: true,
            user: { select: { email: true } },
          },
        })
      : Promise.resolve([]),
  ])

  const deptByCode = new Map(departments.map((d) => [d.code.toUpperCase(), d]))
  const courseByCode = new Map(courses.map((c) => [c.code.toUpperCase(), c]))
  const roleIdByKey = new Map(roles.map((r) => [r.key, r.id]))

  const studentByEnrollment = new Map<string, { id: string; userId: string; departmentId: string | null; enrollmentNumber: string | null; currentSemester?: number | null; academicStatus?: string | null; courseCode?: string | null; courseName?: string | null; admissionYear?: number | null; graduationYear?: number | null }>()
  const studentByEmail = new Map<string, { id: string; userId: string; departmentId: string | null; enrollmentNumber: string | null; currentSemester?: number | null; academicStatus?: string | null; courseCode?: string | null; courseName?: string | null; admissionYear?: number | null; graduationYear?: number | null }>()
  for (const s of students) {
    const info = {
      id: s.id,
      userId: s.userId,
      departmentId: s.departmentId,
      enrollmentNumber: s.enrollmentNumber,
      currentSemester: s.currentSemester,
      academicStatus: s.academicStatus,
      courseCode: s.course?.code ?? null,
      courseName: s.course?.name ?? null,
      admissionYear: s.admissionYear,
      graduationYear: s.graduationYear,
    }
    if (s.enrollmentNumber) studentByEnrollment.set(s.enrollmentNumber.toUpperCase(), info)
    if (s.user?.email) studentByEmail.set(s.user.email.toLowerCase(), info)
  }

  const facultyByEmployeeId = new Map<string, { id: string; userId: string; departmentId: string | null; employeeId: string | null }>()
  const facultyByEmail = new Map<string, { id: string; userId: string; departmentId: string | null; employeeId: string | null }>()
  for (const f of faculties) {
    const info = { id: f.id, userId: f.userId, departmentId: f.departmentId, employeeId: f.employeeId }
    if (f.employeeId) facultyByEmployeeId.set(f.employeeId.toUpperCase(), info)
    if (f.user?.email) facultyByEmail.set(f.user.email.toLowerCase(), info)
  }

  return {
    institutionId,
    allowedDepts,
    deptByCode,
    courseByCode,
    studentByEnrollment,
    studentByEmail,
    facultyByEmployeeId,
    facultyByEmail,
    roleIdByKey,
  }
}

function resolveStudentOrThrow(ctx: LookupContext, enrollmentNumber: string) {
  const student = ctx.studentByEnrollment.get(enrollmentNumber.toUpperCase())
  if (!student) {
    throw new Error(`Student with enrollment number "${enrollmentNumber}" not found in this institution.`)
  }
  assertDepartmentAccess(ctx.allowedDepts, student.departmentId)
  return student
}

function resolveFacultyOrThrow(ctx: LookupContext, employeeId: string) {
  const faculty = ctx.facultyByEmployeeId.get(employeeId.toUpperCase())
  if (!faculty) {
    throw new Error(`Faculty with employee ID "${employeeId}" not found in this institution.`)
  }
  assertDepartmentAccess(ctx.allowedDepts, faculty.departmentId)
  return faculty
}

function checkRowReferencesAndScope(
  importType: ImportTypeKey,
  norm: Record<string, unknown>,
  ctx: LookupContext,
): { existsLikely: boolean } {
  switch (importType) {
    case 'STUDENT_IDENTITY': {
      const deptCode = String(norm.departmentCode)
      const dept = ctx.deptByCode.get(deptCode)
      if (!dept) throw new Error(`Department code "${deptCode}" does not exist in this institution.`)
      assertDepartmentAccess(ctx.allowedDepts, dept.id)
      const courseCode = norm.courseCode ? String(norm.courseCode) : null
      if (courseCode) {
        const course = ctx.courseByCode.get(courseCode)
        if (!course) throw new Error(`Course code "${courseCode}" does not exist.`)
        if (course.departmentId !== dept.id) {
          throw new Error(`Course "${courseCode}" does not belong to department "${deptCode}".`)
        }
      }
      const existing =
        ctx.studentByEnrollment.get(String(norm.enrollmentNumber)) ??
        ctx.studentByEmail.get(String(norm.email))
      if (existing) assertDepartmentAccess(ctx.allowedDepts, existing.departmentId)
      return { existsLikely: Boolean(existing) }
    }
    case 'FACULTY_IDENTITY': {
      const deptCode = String(norm.departmentCode)
      const dept = ctx.deptByCode.get(deptCode)
      if (!dept) throw new Error(`Department code "${deptCode}" does not exist in this institution.`)
      assertDepartmentAccess(ctx.allowedDepts, dept.id)
      const existing =
        ctx.facultyByEmployeeId.get(String(norm.employeeId)) ??
        ctx.facultyByEmail.get(String(norm.email))
      return { existsLikely: Boolean(existing) }
    }
    case 'STUDENT_EDUCATION':
    case 'SEMESTER_RECORD':
    case 'ACHIEVEMENT':
    case 'CERTIFICATION':
    case 'PROJECT_INTERNSHIP':
    case 'PLACEMENT_OUTCOME': {
      resolveStudentOrThrow(ctx, String(norm.enrollmentNumber))
      return { existsLikely: false }
    }
    case 'FACULTY_QUALIFICATION':
    case 'FACULTY_EXPERIENCE':
    case 'FACULTY_FDP':
    case 'RESEARCH_PUBLICATION':
    case 'CONSULTANCY_CONTRIBUTION':
    case 'TEACHING_WORKLOAD': {
      resolveFacultyOrThrow(ctx, String(norm.employeeId))
      return { existsLikely: false }
    }
    case 'PATENT': {
      if (norm.ownerType === 'STUDENT') {
        resolveStudentOrThrow(ctx, String(norm.ownerIdentifier))
      } else {
        resolveFacultyOrThrow(ctx, String(norm.ownerIdentifier))
      }
      return { existsLikely: false }
    }
  }
}

export async function stageImportJob(input: {
  principal: AuthenticatedPrincipal
  importType: string
  fileName: string
  fileBuffer: Buffer
  conflictMode?: ConflictMode
  trustedProvenance?: boolean
  columnMapping?: Record<string, string>
}): Promise<StagedImportPreview> {
  assertCanAccessImportCenter(input.principal)
  if (!isImportTypeKey(input.importType)) {
    throw new Error(`Unsupported import type: ${input.importType}`)
  }
  const importType = input.importType
  const def = IMPORT_CATALOG[importType]
  const conflictMode: ConflictMode = input.conflictMode ?? 'SKIP_EXISTING'

  const trustedProvenance = Boolean(input.trustedProvenance)
  if (trustedProvenance) {
    if (!def.supportsTrustedProvenance) {
      throw new Error(`${def.label} does not use verification provenance.`)
    }
    requirePermission(input.principal, 'record:verify')
  }

  const parsed = await parseSpreadsheetBuffer(input.fileBuffer, input.fileName)
  const columnMapping =
    input.columnMapping && Object.keys(input.columnMapping).length > 0
      ? input.columnMapping
      : suggestColumnMapping(importType, parsed.headers)

  // First pass: pure validation & duplicate detection within file
  const seenMatchKeys = new Map<string, number>()
  const seenEmails = new Map<string, number>()
  const seenTeachingSubjectCodes = new Map<string, number>()
  const stagedRows: Array<{
    rowNumber: number
    rawPayload: Record<string, string>
    matchKey: string | null
    normalized: Record<string, unknown> | null
    errorMessage: string | null
  }> = []

  const validNorms: Array<Record<string, unknown>> = []

  const instConfig = await getInstitutionConfigOrDefault(input.principal.institutionId)
  const gradingPolicy = resolveGradingPolicy(instConfig)

  for (let i = 0; i < parsed.rows.length; i += 1) {
    const rowNumber = i + 2 // 1-indexed header + row
    const rawPayload = parsed.rows[i]
    try {
      const mapped = applyColumnMapping(rawPayload, columnMapping, importType)
      const validated = validateImportRow(importType, mapped, { gradingPolicy })
      const priorRow = seenMatchKeys.get(validated.matchKey)
      if (priorRow !== undefined) {
        throw new Error(`Duplicate record identifier within file (matches row ${priorRow}).`)
      }
      if (typeof validated.normalized.email === 'string' && validated.normalized.email.trim()) {
        const normEmail = validated.normalized.email.trim().toLowerCase()
        const priorEmailRow = seenEmails.get(normEmail)
        if (priorEmailRow !== undefined) {
          throw new Error(`Duplicate email within file (matches row ${priorEmailRow}).`)
        }
        seenEmails.set(normEmail, rowNumber)
      }
      if (
        importType === 'TEACHING_WORKLOAD' &&
        typeof validated.normalized.subjectCode === 'string' &&
        validated.normalized.subjectCode.trim()
      ) {
        const divKey = typeof validated.normalized.divisionCode === 'string' ? validated.normalized.divisionCode : ''
        const subKey = `${String(validated.normalized.employeeId)}:${String(validated.normalized.academicYear)}:${String(validated.normalized.semester)}:${divKey}:${validated.normalized.subjectCode.trim().toUpperCase()}`
        const priorSubRow = seenTeachingSubjectCodes.get(subKey)
        if (priorSubRow !== undefined) {
          throw new Error(`Duplicate subject code within file for same academic year, semester, and division (matches row ${priorSubRow}).`)
        }
        seenTeachingSubjectCodes.set(subKey, rowNumber)
      }
      seenMatchKeys.set(validated.matchKey, rowNumber)
      validNorms.push(validated.normalized)
      stagedRows.push({
        rowNumber,
        rawPayload,
        matchKey: validated.matchKey,
        normalized: validated.normalized,
        errorMessage: null,
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid row data.'
      stagedRows.push({
        rowNumber,
        rawPayload,
        matchKey: null,
        normalized: null,
        errorMessage: msg,
      })
    }
  }

  // Second pass: institution-scoped reference & department-scope validation
  const ctx = await buildLookupContext(input.principal, importType, validNorms)
  let willCreate = 0
  let willUpdate = 0
  let willSkip = 0
  let invalid = 0

  const previewRows: StagedImportPreview['previewRows'] = []

  for (const row of stagedRows) {
    let actionPreview: 'CREATE' | 'UPDATE' | 'SKIP' | 'INVALID' = 'INVALID'
    if (!row.errorMessage && row.normalized) {
      try {
        const ref = checkRowReferencesAndScope(importType, row.normalized, ctx)
        if (ref.existsLikely) {
          if (conflictMode === 'UPDATE_EXISTING') {
            actionPreview = 'UPDATE'
            willUpdate += 1
          } else if (conflictMode === 'SKIP_EXISTING') {
            actionPreview = 'SKIP'
            willSkip += 1
          } else {
            row.errorMessage = 'Record already exists (CREATE_ONLY mode).'
            invalid += 1
          }
        } else {
          actionPreview = 'CREATE'
          willCreate += 1
        }
      } catch (err) {
        row.errorMessage = err instanceof Error ? err.message : 'Reference check failed.'
        row.normalized = null
        invalid += 1
      }
    } else {
      invalid += 1
    }

    if (previewRows.length < 50) {
      previewRows.push({
        rowNumber: row.rowNumber,
        status: row.errorMessage ? 'INVALID' : 'VALID',
        actionPreview,
        matchKey: row.matchKey,
        errorMessage: row.errorMessage,
        rawPayload: row.rawPayload,
      })
    }
  }

  const validRows = stagedRows.length - invalid

  const existingDuplicateJob = await prisma.importJob.findFirst({
    where: {
      institutionId: input.principal.institutionId,
      importType,
      status: { in: ['COMPLETED', 'PARTIALLY_FAILED'] },
      idempotencyKey: { startsWith: `${importType}:${parsed.fileSha256}:` },
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true, createdAt: true, createdCount: true },
  })

  const job = await prisma.importJob.create({
    data: {
      institutionId: input.principal.institutionId,
      requestedByUserId: input.principal.userId,
      importType,
      fileName: input.fileName,
      fileFormat: parsed.format,
      conflictMode,
      trustProvenance: trustedProvenance ? 'INSTITUTIONAL_TRUSTED' : 'SELF_REPORTED',
      status: 'VALIDATED',
      idempotencyKey: `${importType}:${parsed.fileSha256}:${Date.now()}`,
      columnMappingJson: columnMapping as Prisma.InputJsonValue,
      totalRows: stagedRows.length,
      validRows,
      invalidRows: invalid,
      summaryJson: {
        fileSha256: parsed.fileSha256,
        willCreate,
        willUpdate,
        willSkip,
        invalid,
      } as Prisma.InputJsonValue,
    },
  })

  for (let i = 0; i < stagedRows.length; i += 250) {
    const chunk = stagedRows.slice(i, i + 250)
    await prisma.importJobRow.createMany({
      data: chunk.map((r) => ({
        institutionId: input.principal.institutionId,
        importJobId: job.id,
        rowNumber: r.rowNumber,
        status: r.errorMessage ? 'INVALID' : 'VALID',
        matchKey: r.matchKey,
        rawPayloadJson: r.rawPayload as Prisma.InputJsonValue,
        normalizedJson: (r.normalized ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        errorMessage: r.errorMessage,
      })),
    })
  }

  return {
    jobId: job.id,
    importType,
    fileName: input.fileName,
    fileFormat: parsed.format,
    headers: parsed.headers,
    columnMapping,
    totalRows: stagedRows.length,
    validRows,
    invalidRows: invalid,
    previewSummary: { willCreate, willUpdate, willSkip, invalid },
    previewRows,
    duplicateFileWarning: existingDuplicateJob
      ? `This exact file was previously imported on ${existingDuplicateJob.createdAt.toISOString().slice(0, 10)} (${existingDuplicateJob.createdCount} created). Rerunning will match existing records.`
      : undefined,
  }
}

export async function confirmImportJob(input: {
  principal: AuthenticatedPrincipal
  jobId: string
  runInBackground?: boolean
}) {
  assertCanAccessImportCenter(input.principal)
  const job = await prisma.importJob.findUnique({
    where: { institutionId_id: { institutionId: input.principal.institutionId, id: input.jobId } },
  })
  if (!job) throw new Error('Import job not found.')
  if (job.status !== 'VALIDATED') {
    throw new Error(`Import job cannot be confirmed from status ${job.status}.`)
  }
  if (job.validRows === 0) {
    throw new Error('Cannot execute import: 0 valid rows in staged job.')
  }

  const shouldBackground =
    input.runInBackground ?? job.validRows > IMPORT_SYNC_ROW_THRESHOLD

  const isProdOrLive =
    process.env.NODE_ENV === 'production' ||
    process.env.ATTAINLY_ENV === 'production' ||
    process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED === 'true'
  if (
    shouldBackground &&
    (job.importType === 'STUDENT_IDENTITY' || job.importType === 'FACULTY_IDENTITY') &&
    isProdOrLive &&
    process.env.ATTAINLY_ALLOW_BG_IDENTITY_IMPORT !== 'true'
  ) {
    throw new ClientError(
      'Background identity provisioning is disabled without transactional credential delivery; split into synchronous batches.',
      503,
    )
  }

  await prisma.importJob.update({
    where: { institutionId_id: { institutionId: job.institutionId, id: job.id } },
    data: { status: 'QUEUED' },
  })

  if (shouldBackground) {
    return prisma.importJob.findUnique({
      where: { institutionId_id: { institutionId: job.institutionId, id: job.id } },
    })
  }

  return processImportJob({
    institutionId: job.institutionId,
    id: job.id,
    actorPrincipal: input.principal,
  })
}

const WORKER_LEASE_MS = 2 * 60 * 1000

export async function claimNextQueuedImportJob(
  targetJobId?: string,
  customWorkerId?: string,
  institutionId?: string,
) {
  const now = new Date()
  const workerId = customWorkerId ?? `import-worker-${process.pid}-${randomUUID().slice(0, 8)}`
  const leaseExpiresAt = new Date(now.getTime() + WORKER_LEASE_MS)

  const candidates = await prisma.importJob.findMany({
    where: {
      ...(institutionId ? { institutionId } : {}),
      ...(targetJobId ? { id: targetJobId } : {}),
      OR: [
        { status: 'QUEUED' },
        { status: 'PROCESSING', leaseExpiresAt: { lt: now } },
      ],
    },
    orderBy: { createdAt: 'asc' },
    take: 10,
  })

  for (const candidate of candidates) {
    if (candidate.attemptCount >= candidate.maxAttempts) continue
    const claimed = await prisma.importJob.updateMany({
      where: {
        institutionId: candidate.institutionId,
        id: candidate.id,
        attemptCount: candidate.attemptCount,
        OR: [
          { status: 'QUEUED' },
          { status: 'PROCESSING', leaseExpiresAt: { lt: now } },
        ],
      },
      data: {
        status: 'PROCESSING',
        workerId,
        heartbeatAt: now,
        leaseExpiresAt,
        attemptCount: { increment: 1 },
        startedAt: candidate.startedAt ?? now,
        errorMessage: null,
      },
    })
    if (claimed.count === 1) {
      return { ...candidate, workerId, leaseExpiresAt, attemptCount: candidate.attemptCount + 1 }
    }
  }
  return null
}

async function resolvePrincipalForJob(institutionId: string, userId: string): Promise<AuthenticatedPrincipal> {
  const user = await prisma.user.findUnique({
    where: { institutionId_id: { institutionId, id: userId } },
    include: {
      role: {
        include: {
          rolePermissions: { include: { permission: true } },
        },
      },
    },
  })
  if (!user || !user.isActive) {
    throw new AuthorizationError('Import job requester account is disabled or no longer exists.')
  }
  const principal: AuthenticatedPrincipal = {
    userId: user.id,
    institutionId: user.institutionId,
    roleId: user.roleId,
    permissions: user.role.rolePermissions.map((rp) => rp.permission.key),
  }
  assertCanAccessImportCenter(principal)
  return principal
}

async function applySingleImportRow(input: {
  ctx: LookupContext
  principal: AuthenticatedPrincipal
  importType: ImportTypeKey
  conflictMode: ConflictMode
  trustedProvenance: boolean
  norm: Record<string, unknown>
}): Promise<{
  outcome: 'CREATED' | 'UPDATED' | 'SKIPPED'
  targetModel: string
  targetRecordId: string
  beforeSnapshot?: Record<string, unknown> | null
  generatedCredential?: { email: string; roleKey: 'STUDENT' | 'FACULTY'; temporaryPassword: string }
}> {
  const { ctx, principal, importType, conflictMode, trustedProvenance, norm } = input
  const { institutionId } = ctx
  const provFields = trustedProvenance
    ? {
        verificationStatus: 'VERIFIED' as const,
        verifiedByUserId: principal.userId,
        verifiedAt: new Date(),
      }
    : {
        verificationStatus: 'PENDING' as const,
      }

  const handleVerifiableUpdate = async (
    modelName: string,
    existing: { id: string; verificationStatus: string; version: number } | null,
    createFn: () => Promise<string>,
    updateFn: (id: string, version: number) => Promise<number>,
  ): Promise<{
    outcome: 'CREATED' | 'UPDATED' | 'SKIPPED'
    targetModel: string
    targetRecordId: string
    beforeSnapshot?: Record<string, unknown> | null
  }> => {
    if (!existing) {
      const id = await createFn()
      if (trustedProvenance) {
        await prisma.verificationAuditLog.create({
          data: {
            institutionId,
            itemType: modelName,
            itemId: id,
            action: 'BULK_IMPORT_VERIFIED',
            actorUserId: principal.userId,
            comment: 'Established trusted institutional provenance via bulk import',
          },
        })
      }
      return { outcome: 'CREATED', targetModel: modelName, targetRecordId: id }
    }

    if (conflictMode === 'SKIP_EXISTING') {
      return { outcome: 'SKIPPED', targetModel: modelName, targetRecordId: existing.id }
    }
    if (conflictMode === 'CREATE_ONLY') {
      throw new Error('Record already exists (CREATE_ONLY mode).')
    }
    if (existing.verificationStatus === 'VERIFIED') {
      throw new Error('Skipped/protected: existing VERIFIED record cannot be silently overwritten.')
    }

    const beforeSnapshot = await snapshotTargetRecord(institutionId, modelName, existing.id)
    const updatedCount = await updateFn(existing.id, existing.version)
    if (updatedCount === 0) {
      throw new Error('Optimistic concurrency conflict: record was modified during import.')
    }
    await prisma.verificationAuditLog.create({
      data: {
        institutionId,
        itemType: modelName,
        itemId: existing.id,
        action: 'BULK_IMPORT_UPDATE',
        actorUserId: principal.userId,
        comment: 'Updated via bulk import',
      },
    })
    return { outcome: 'UPDATED', targetModel: modelName, targetRecordId: existing.id, beforeSnapshot }
  }

  switch (importType) {
    case 'STUDENT_IDENTITY': {
      const enrollmentNumber = String(norm.enrollmentNumber)
      const email = String(norm.email).toLowerCase()
      const dept = ctx.deptByCode.get(String(norm.departmentCode))!
      assertDepartmentAccess(ctx.allowedDepts, dept.id)
      const course = norm.courseCode ? ctx.courseByCode.get(String(norm.courseCode)) : null
      if (course && course.departmentId !== dept.id) {
        throw new Error(`Course "${norm.courseCode}" does not belong to department "${norm.departmentCode}".`)
      }

      const existing =
        ctx.studentByEnrollment.get(enrollmentNumber) ??
        ctx.studentByEmail.get(email)

      if (existing) {
        assertDepartmentAccess(ctx.allowedDepts, existing.departmentId)
        if (conflictMode === 'SKIP_EXISTING') {
          return { outcome: 'SKIPPED', targetModel: 'StudentProfile', targetRecordId: existing.id }
        }
        if (conflictMode === 'CREATE_ONLY') {
          throw new Error(`Student "${enrollmentNumber}" already exists.`)
        }
        const beforeSnapshot = await snapshotTargetRecord(institutionId, 'StudentProfile', existing.id)
        await prisma.$transaction(async (tx) => {
          await tx.user.update({
            where: { institutionId_id: { institutionId, id: existing.userId } },
            data: {
              firstName: String(norm.firstName),
              lastName: String(norm.lastName),
            },
          })
          await tx.studentProfile.update({
            where: { institutionId_id: { institutionId, id: existing.id } },
            data: {
              enrollmentNumber,
              departmentId: dept.id,
              courseId: course?.id ?? undefined,
              admissionYear: (norm.admissionYear as number | null) ?? undefined,
              currentSemester: (norm.currentSemester as number | null) ?? undefined,
              batchLabel: (norm.batchLabel as string | null) ?? undefined,
              academicStatus: norm.academicStatus as 'ACTIVE' | 'ON_LEAVE' | 'GRADUATED' | 'SUSPENDED' | 'ALUMNI',
              phone: (norm.phone as string | null) ?? undefined,
              dateOfBirth: norm.dateOfBirth ? new Date(String(norm.dateOfBirth)) : undefined,
            },
          })
        })
        return { outcome: 'UPDATED', targetModel: 'StudentProfile', targetRecordId: existing.id, beforeSnapshot }
      }

      const studentRoleId = ctx.roleIdByKey.get('STUDENT')
      if (!studentRoleId) throw new Error('STUDENT role is not configured for this institution.')
      const isProdOrLiveStu =
        process.env.NODE_ENV === 'production' ||
        process.env.ATTAINLY_ENV === 'production' ||
        process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED === 'true'
      if (
        (isProdOrLiveStu || process.env.ATTAINLY_PREVENT_AMBIGUOUS_CROSS_TENANT_EMAIL === 'true') &&
        process.env.ATTAINLY_PREVENT_AMBIGUOUS_CROSS_TENANT_EMAIL !== 'false'
      ) {
        const crossMatch = await prisma.user.findFirst({
          where: { email, institutionId: { not: institutionId } },
          select: { id: true },
        })
        if (crossMatch) throw new Error('Unable to provision this email address in this institution.')
      }
      const tempPwd = generateTemporaryPassword(14)
      const passwordHash = await hash(tempPwd, 10)

      const createdProfile = await prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            institutionId,
            email,
            firstName: String(norm.firstName),
            lastName: String(norm.lastName),
            roleId: studentRoleId,
            passwordHash,
            mustChangePassword: true,
            isActive: true,
          },
        })
        return tx.studentProfile.create({
          data: {
            institutionId,
            userId: user.id,
            enrollmentNumber,
            departmentId: dept.id,
            courseId: course?.id ?? null,
            admissionYear: (norm.admissionYear as number | null) ?? null,
            currentSemester: (norm.currentSemester as number | null) ?? null,
            batchLabel: (norm.batchLabel as string | null) ?? null,
            academicStatus: norm.academicStatus as 'ACTIVE' | 'ON_LEAVE' | 'GRADUATED' | 'SUSPENDED' | 'ALUMNI',
            phone: (norm.phone as string | null) ?? null,
            dateOfBirth: norm.dateOfBirth ? new Date(String(norm.dateOfBirth)) : null,
          },
        })
      })
      ctx.studentByEnrollment.set(enrollmentNumber, {
        id: createdProfile.id,
        userId: createdProfile.userId,
        departmentId: createdProfile.departmentId,
        enrollmentNumber,
      })
      return {
        outcome: 'CREATED',
        targetModel: 'StudentProfile',
        targetRecordId: createdProfile.id,
        generatedCredential: { email, roleKey: 'STUDENT' as const, temporaryPassword: tempPwd },
      }
    }

    case 'FACULTY_IDENTITY': {
      const employeeId = String(norm.employeeId)
      const email = String(norm.email).toLowerCase()
      const dept = ctx.deptByCode.get(String(norm.departmentCode))!
      assertDepartmentAccess(ctx.allowedDepts, dept.id)

      const existing =
        ctx.facultyByEmployeeId.get(employeeId) ??
        ctx.facultyByEmail.get(email)

      if (existing) {
        if (conflictMode === 'SKIP_EXISTING') {
          return { outcome: 'SKIPPED', targetModel: 'FacultyProfile', targetRecordId: existing.id }
        }
        if (conflictMode === 'CREATE_ONLY') {
          throw new Error(`Faculty "${employeeId}" already exists.`)
        }
        const beforeSnapshot = await snapshotTargetRecord(institutionId, 'FacultyProfile', existing.id)
        await prisma.$transaction(async (tx) => {
          await tx.user.update({
            where: { institutionId_id: { institutionId, id: existing.userId } },
            data: {
              firstName: String(norm.firstName),
              lastName: String(norm.lastName),
            },
          })
          await tx.facultyProfile.update({
            where: { institutionId_id: { institutionId, id: existing.id } },
            data: {
              employeeId,
              departmentId: dept.id,
              designation: (norm.designation as string | null) ?? undefined,
              employmentStatus: norm.employmentStatus as 'ACTIVE' | 'ON_LEAVE' | 'VISITING' | 'INACTIVE',
              employmentType: (norm.employmentType as string | null) ?? undefined,
              joiningDate: norm.joiningDate ? new Date(String(norm.joiningDate)) : undefined,
              specialization: (norm.specialization as string | null) ?? undefined,
              orcidId: (norm.orcidId as string | null) ?? undefined,
              scopusAuthorId: (norm.scopusAuthorId as string | null) ?? undefined,
            },
          })
        })
        return { outcome: 'UPDATED', targetModel: 'FacultyProfile', targetRecordId: existing.id, beforeSnapshot }
      }

      const facultyRoleId = ctx.roleIdByKey.get('FACULTY')
      if (!facultyRoleId) throw new Error('FACULTY role is not configured for this institution.')
      const isProdOrLiveFac =
        process.env.NODE_ENV === 'production' ||
        process.env.ATTAINLY_ENV === 'production' ||
        process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED === 'true'
      if (
        (isProdOrLiveFac || process.env.ATTAINLY_PREVENT_AMBIGUOUS_CROSS_TENANT_EMAIL === 'true') &&
        process.env.ATTAINLY_PREVENT_AMBIGUOUS_CROSS_TENANT_EMAIL !== 'false'
      ) {
        const crossMatch = await prisma.user.findFirst({
          where: { email, institutionId: { not: institutionId } },
          select: { id: true },
        })
        if (crossMatch) throw new Error('Unable to provision this email address in this institution.')
      }
      const tempPwd = generateTemporaryPassword(14)
      const passwordHash = await hash(tempPwd, 10)

      const createdProfile = await prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            institutionId,
            email,
            firstName: String(norm.firstName),
            lastName: String(norm.lastName),
            roleId: facultyRoleId,
            passwordHash,
            mustChangePassword: true,
            isActive: true,
          },
        })
        return tx.facultyProfile.create({
          data: {
            institutionId,
            userId: user.id,
            employeeId,
            departmentId: dept.id,
            designation: (norm.designation as string | null) ?? null,
            employmentStatus: norm.employmentStatus as 'ACTIVE' | 'ON_LEAVE' | 'VISITING' | 'INACTIVE',
            employmentType: (norm.employmentType as string | null) ?? null,
            joiningDate: norm.joiningDate ? new Date(String(norm.joiningDate)) : null,
            specialization: (norm.specialization as string | null) ?? null,
            orcidId: (norm.orcidId as string | null) ?? null,
            scopusAuthorId: (norm.scopusAuthorId as string | null) ?? null,
          },
        })
      })
      ctx.facultyByEmployeeId.set(employeeId, {
        id: createdProfile.id,
        userId: createdProfile.userId,
        departmentId: createdProfile.departmentId,
        employeeId,
      })
      return {
        outcome: 'CREATED',
        targetModel: 'FacultyProfile',
        targetRecordId: createdProfile.id,
        generatedCredential: { email, roleKey: 'FACULTY' as const, temporaryPassword: tempPwd },
      }
    }

    case 'STUDENT_EDUCATION': {
      const student = resolveStudentOrThrow(ctx, String(norm.enrollmentNumber))
      const existing = await prisma.studentEducation.findFirst({
        where: {
          institutionId,
          studentProfileId: student.id,
          level: norm.level as 'TENTH' | 'TWELFTH' | 'DEGREE' | 'OTHER',
          institutionName: String(norm.institutionName),
          endYear: (norm.endYear as number | null) ?? null,
        },
        select: { id: true },
      })
      if (existing) {
        if (conflictMode === 'SKIP_EXISTING') return { outcome: 'SKIPPED', targetModel: 'StudentEducation', targetRecordId: existing.id }
        if (conflictMode === 'CREATE_ONLY') throw new Error('Student education record already exists.')
        const beforeSnapshot = await snapshotTargetRecord(institutionId, 'StudentEducation', existing.id)
        await prisma.studentEducation.update({
          where: { institutionId_id: { institutionId, id: existing.id } },
          data: {
            boardOrUniversity: (norm.boardOrUniversity as string | null) ?? null,
            courseOrStream: (norm.courseOrStream as string | null) ?? null,
            score: (norm.score as string | null) ?? null,
            startYear: (norm.startYear as number | null) ?? null,
          },
        })
        return { outcome: 'UPDATED', targetModel: 'StudentEducation', targetRecordId: existing.id, beforeSnapshot }
      }
      const created = await prisma.studentEducation.create({
        data: {
          institutionId,
          studentProfileId: student.id,
          level: norm.level as 'TENTH' | 'TWELFTH' | 'DEGREE' | 'OTHER',
          institutionName: String(norm.institutionName),
          boardOrUniversity: (norm.boardOrUniversity as string | null) ?? null,
          courseOrStream: (norm.courseOrStream as string | null) ?? null,
          score: (norm.score as string | null) ?? null,
          startYear: (norm.startYear as number | null) ?? null,
          endYear: (norm.endYear as number | null) ?? null,
        },
      })
      return { outcome: 'CREATED', targetModel: 'StudentEducation', targetRecordId: created.id }
    }

    case 'SEMESTER_RECORD': {
      const student = resolveStudentOrThrow(ctx, String(norm.enrollmentNumber))
      const semesterNumber = Number(norm.semesterNumber)
      const chronologyErr = validateCompletedSemesterChronology(semesterNumber, student)
      if (chronologyErr) throw new Error(chronologyErr)
      const existing = await prisma.studentSemesterRecord.findUnique({
        where: {
          institutionId_studentProfileId_semesterNumber: {
            institutionId,
            studentProfileId: student.id,
            semesterNumber,
          },
        },
        select: { id: true },
      })
      if (existing) {
        if (conflictMode === 'SKIP_EXISTING') return { outcome: 'SKIPPED', targetModel: 'StudentSemesterRecord', targetRecordId: existing.id }
        if (conflictMode === 'CREATE_ONLY') throw new Error(`Semester ${semesterNumber} record already exists.`)
        const beforeSnapshot = await snapshotTargetRecord(institutionId, 'StudentSemesterRecord', existing.id)
        await prisma.studentSemesterRecord.update({
          where: { institutionId_id: { institutionId, id: existing.id } },
          data: {
            sgpa: Number(norm.sgpa),
            cgpaAtSemester: Number(norm.cgpaAtSemester),
            backlogCount: Number(norm.backlogCount ?? 0),
          },
        })
        return {
          outcome: 'UPDATED',
          targetModel: 'StudentSemesterRecord',
          targetRecordId: existing.id,
          beforeSnapshot,
        }
      }
      const created = await prisma.studentSemesterRecord.create({
        data: {
          institutionId,
          studentProfileId: student.id,
          semesterNumber,
          sgpa: Number(norm.sgpa),
          cgpaAtSemester: Number(norm.cgpaAtSemester),
          backlogCount: Number(norm.backlogCount ?? 0),
          gradingScaleType: String(norm.gradingScaleType ?? 'CGPA_10'),
          gradingScaleMax: Number(norm.gradingScaleMax ?? 10),
        },
      })
      return { outcome: 'CREATED', targetModel: 'StudentSemesterRecord', targetRecordId: created.id }
    }

    case 'ACHIEVEMENT': {
      const student = resolveStudentOrThrow(ctx, String(norm.enrollmentNumber))
      const awardedAt = norm.awardedAt ? new Date(String(norm.awardedAt)) : null
      const attr = await resolveHistoricalStudentAttribution({
        institutionId,
        studentProfileId: student.id,
        activityDate: awardedAt,
        fallbackDepartmentId: student.departmentId,
        fallbackCourseId: null,
      })
      const existing = await prisma.achievement.findFirst({
        where: {
          institutionId,
          studentProfileId: student.id,
          title: String(norm.title),
          category: norm.category as 'TECHNICAL' | 'NON_TECHNICAL' | 'SPORTS' | 'CULTURAL',
          awardedAt,
        },
        select: { id: true, verificationStatus: true, version: true },
      })
      return handleVerifiableUpdate(
        'ACHIEVEMENT',
        existing,
        async () => {
          const created = await prisma.achievement.create({
            data: {
              institutionId,
              studentProfileId: student.id,
              departmentId: attr.departmentId,
              courseId: attr.courseId,
              title: String(norm.title),
              category: norm.category as 'TECHNICAL' | 'NON_TECHNICAL' | 'SPORTS' | 'CULTURAL',
              status: norm.status as 'PARTICIPATION' | 'WINNER',
              categoryCode: (norm.categoryCode as string | null) ?? null,
              participationLevel: (norm.participationLevel as string | null) ?? null,
              organizer: (norm.organizer as string | null) ?? null,
              role: (norm.role as string | null) ?? null,
              result: (norm.result as string | null) ?? null,
              awardedAt,
              description: (norm.description as string | null) ?? null,
              ...provFields,
            },
          })
          return created.id
        },
        async (id, version) => {
          const res = await prisma.achievement.updateMany({
            where: { institutionId, id, version },
            data: {
              status: norm.status as 'PARTICIPATION' | 'WINNER',
              categoryCode: (norm.categoryCode as string | null) ?? null,
              participationLevel: (norm.participationLevel as string | null) ?? null,
              organizer: (norm.organizer as string | null) ?? null,
              role: (norm.role as string | null) ?? null,
              result: (norm.result as string | null) ?? null,
              description: (norm.description as string | null) ?? null,
              version: { increment: 1 },
            },
          })
          return res.count
        },
      )
    }

    case 'CERTIFICATION': {
      const student = resolveStudentOrThrow(ctx, String(norm.enrollmentNumber))
      const issuedAt = norm.issuedAt ? new Date(String(norm.issuedAt)) : null
      const attr = await resolveHistoricalStudentAttribution({
        institutionId,
        studentProfileId: student.id,
        activityDate: issuedAt,
        fallbackDepartmentId: student.departmentId,
        fallbackCourseId: null,
      })
      const existing = await prisma.studentCertification.findFirst({
        where: {
          institutionId,
          studentProfileId: student.id,
          ...(norm.credentialId ? { credentialId: String(norm.credentialId) } : { name: String(norm.name), issuer: (norm.issuer as string | null) ?? null }),
        },
        select: { id: true, verificationStatus: true, version: true },
      })
      return handleVerifiableUpdate(
        'CERTIFICATION',
        existing,
        async () => {
          const created = await prisma.studentCertification.create({
            data: {
              institutionId,
              studentProfileId: student.id,
              departmentId: attr.departmentId,
              courseId: attr.courseId,
              name: String(norm.name),
              issuer: (norm.issuer as string | null) ?? null,
              credentialId: (norm.credentialId as string | null) ?? null,
              credentialUrl: (norm.credentialUrl as string | null) ?? null,
              duration: (norm.duration as string | null) ?? null,
              issuedAt: norm.issuedAt ? new Date(String(norm.issuedAt)) : null,
              expiresAt: norm.expiresAt ? new Date(String(norm.expiresAt)) : null,
              skillsEarned: Array.isArray(norm.skillsEarned) ? (norm.skillsEarned as string[]) : [],
              ...provFields,
            },
          })
          return created.id
        },
        async (id, version) => {
          const res = await prisma.studentCertification.updateMany({
            where: { institutionId, id, version },
            data: {
              name: String(norm.name),
              issuer: (norm.issuer as string | null) ?? null,
              credentialUrl: (norm.credentialUrl as string | null) ?? null,
              duration: (norm.duration as string | null) ?? null,
              issuedAt: norm.issuedAt ? new Date(String(norm.issuedAt)) : null,
              expiresAt: norm.expiresAt ? new Date(String(norm.expiresAt)) : null,
              skillsEarned: Array.isArray(norm.skillsEarned) ? (norm.skillsEarned as string[]) : [],
              version: { increment: 1 },
            },
          })
          return res.count
        },
      )
    }

    case 'PROJECT_INTERNSHIP': {
      const student = resolveStudentOrThrow(ctx, String(norm.enrollmentNumber))
      const startDate = norm.startDate ? new Date(String(norm.startDate)) : null
      const endDate = norm.endDate ? new Date(String(norm.endDate)) : null
      if (norm.recordType === 'PROJECT') {
        const existing = await prisma.studentProject.findFirst({
          where: { institutionId, studentProfileId: student.id, title: String(norm.titleOrOrganization), startDate },
          select: { id: true },
        })
        if (existing) {
          if (conflictMode === 'SKIP_EXISTING') return { outcome: 'SKIPPED', targetModel: 'StudentProject', targetRecordId: existing.id }
          if (conflictMode === 'CREATE_ONLY') throw new Error('Project already exists.')
          const beforeSnapshot = await snapshotTargetRecord(institutionId, 'StudentProject', existing.id)
          await prisma.studentProject.update({
            where: { institutionId_id: { institutionId, id: existing.id } },
            data: {
              facultyGuide: (norm.facultyGuide as string | null) ?? null,
              techStack: Array.isArray(norm.techStack) ? (norm.techStack as string[]) : [],
              outcomes: (norm.outcomes as string | null) ?? null,
              repositoryUrl: (norm.repositoryUrl as string | null) ?? null,
              endDate,
            },
          })
          return { outcome: 'UPDATED', targetModel: 'StudentProject', targetRecordId: existing.id, beforeSnapshot }
        }
        const created = await prisma.studentProject.create({
          data: {
            institutionId,
            studentProfileId: student.id,
            title: String(norm.titleOrOrganization),
            facultyGuide: (norm.facultyGuide as string | null) ?? null,
            techStack: Array.isArray(norm.techStack) ? (norm.techStack as string[]) : [],
            outcomes: (norm.outcomes as string | null) ?? null,
            repositoryUrl: (norm.repositoryUrl as string | null) ?? null,
            startDate,
            endDate,
          },
        })
        return { outcome: 'CREATED', targetModel: 'StudentProject', targetRecordId: created.id }
      }

      const existing = await prisma.studentInternship.findFirst({
        where: { institutionId, studentProfileId: student.id, organization: String(norm.titleOrOrganization), startDate },
        select: { id: true, verificationStatus: true, version: true },
      })
      return handleVerifiableUpdate(
        'INTERNSHIP',
        existing,
        async () => {
          const created = await prisma.studentInternship.create({
            data: {
              institutionId,
              studentProfileId: student.id,
              organization: String(norm.titleOrOrganization),
              role: (norm.role as string | null) ?? null,
              facultyGuide: (norm.facultyGuide as string | null) ?? null,
              techStack: Array.isArray(norm.techStack) ? (norm.techStack as string[]) : [],
              outcomes: (norm.outcomes as string | null) ?? null,
              startDate,
              endDate,
              stipendAmount: (norm.stipendAmount as string | null) ?? null,
              offerType: norm.offerType as 'NONE' | 'PPO_OFFERED' | 'CONVERTED_TO_JOB',
              ...provFields,
            },
          })
          return created.id
        },
        async (id, version) => {
          const res = await prisma.studentInternship.updateMany({
            where: { institutionId, id, version },
            data: {
              role: (norm.role as string | null) ?? null,
              facultyGuide: (norm.facultyGuide as string | null) ?? null,
              techStack: Array.isArray(norm.techStack) ? (norm.techStack as string[]) : [],
              outcomes: (norm.outcomes as string | null) ?? null,
              endDate,
              stipendAmount: (norm.stipendAmount as string | null) ?? null,
              offerType: norm.offerType as 'NONE' | 'PPO_OFFERED' | 'CONVERTED_TO_JOB',
              version: { increment: 1 },
            },
          })
          return res.count
        },
      )
    }

    case 'PLACEMENT_OUTCOME': {
      const student = resolveStudentOrThrow(ctx, String(norm.enrollmentNumber))
      const offeredAt = norm.offeredAt ? new Date(String(norm.offeredAt)) : null
      if (norm.recordType === 'GRADUATE_OUTCOME') {
        const existing = await prisma.studentGraduateOutcome.findUnique({
          where: { institutionId_studentProfileId: { institutionId, studentProfileId: student.id } },
          select: { id: true, verificationStatus: true, version: true },
        })
        return handleVerifiableUpdate(
          'GRADUATE_OUTCOME',
          existing,
          async () => {
            const created = await prisma.studentGraduateOutcome.create({
              data: {
                institutionId,
                studentProfileId: student.id,
                outcomeType: norm.outcomeType as 'PLACED' | 'HIGHER_STUDIES' | 'ENTREPRENEURSHIP' | 'ALUMNI' | 'SEEKING' | 'OTHER',
                organizationOrUniversity: String(norm.companyOrInstitution),
                programOrRole: String(norm.roleOrProgram),
                location: (norm.location as string | null) ?? null,
                recordedAt: offeredAt ?? new Date(),
                ...provFields,
              },
            })
            return created.id
          },
          async (id, version) => {
            const res = await prisma.studentGraduateOutcome.updateMany({
              where: { institutionId, id, version },
              data: {
                outcomeType: norm.outcomeType as 'PLACED' | 'HIGHER_STUDIES' | 'ENTREPRENEURSHIP' | 'ALUMNI' | 'SEEKING' | 'OTHER',
                organizationOrUniversity: String(norm.companyOrInstitution),
                programOrRole: String(norm.roleOrProgram),
                location: (norm.location as string | null) ?? null,
                version: { increment: 1 },
              },
            })
            return res.count
          },
        )
      }

      const existing = await prisma.studentPlacementOffer.findFirst({
        where: {
          institutionId,
          studentProfileId: student.id,
          companyName: String(norm.companyOrInstitution),
          role: String(norm.roleOrProgram),
        },
        select: { id: true, verificationStatus: true, version: true },
      })
      return handleVerifiableUpdate(
        'PLACEMENT_OFFER',
        existing,
        async () => {
          const created = await prisma.studentPlacementOffer.create({
            data: {
              institutionId,
              studentProfileId: student.id,
              companyName: String(norm.companyOrInstitution),
              role: String(norm.roleOrProgram),
              packageCtc: (norm.packageCtc as string | null) ?? null,
              status: norm.offerStatus as 'OFFERED' | 'ACCEPTED' | 'DECLINED',
              offeredAt,
              ...provFields,
            },
          })
          return created.id
        },
        async (id, version) => {
          const res = await prisma.studentPlacementOffer.updateMany({
            where: { institutionId, id, version },
            data: {
              packageCtc: (norm.packageCtc as string | null) ?? null,
              status: norm.offerStatus as 'OFFERED' | 'ACCEPTED' | 'DECLINED',
              offeredAt,
              version: { increment: 1 },
            },
          })
          return res.count
        },
      )
    }

    case 'FACULTY_QUALIFICATION': {
      const faculty = resolveFacultyOrThrow(ctx, String(norm.employeeId))
      const existing = await prisma.facultyEducation.findFirst({
        where: {
          institutionId,
          facultyProfileId: faculty.id,
          qualification: String(norm.qualification),
          institutionName: String(norm.institutionName),
          yearCompleted: (norm.yearCompleted as number | null) ?? null,
        },
        select: { id: true },
      })
      if (existing) {
        if (conflictMode === 'SKIP_EXISTING') return { outcome: 'SKIPPED', targetModel: 'FacultyEducation', targetRecordId: existing.id }
        if (conflictMode === 'CREATE_ONLY') throw new Error('Faculty qualification already exists.')
        const beforeSnapshot = await snapshotTargetRecord(institutionId, 'FacultyEducation', existing.id)
        await prisma.facultyEducation.update({
          where: { institutionId_id: { institutionId, id: existing.id } },
          data: { fieldOfStudy: (norm.fieldOfStudy as string | null) ?? null },
        })
        return { outcome: 'UPDATED', targetModel: 'FacultyEducation', targetRecordId: existing.id, beforeSnapshot }
      }
      const created = await prisma.facultyEducation.create({
        data: {
          institutionId,
          facultyProfileId: faculty.id,
          qualification: String(norm.qualification),
          institutionName: String(norm.institutionName),
          fieldOfStudy: (norm.fieldOfStudy as string | null) ?? null,
          yearCompleted: (norm.yearCompleted as number | null) ?? null,
        },
      })
      return { outcome: 'CREATED', targetModel: 'FacultyEducation', targetRecordId: created.id }
    }

    case 'FACULTY_EXPERIENCE': {
      const faculty = resolveFacultyOrThrow(ctx, String(norm.employeeId))
      const startDate = norm.startDate ? new Date(String(norm.startDate)) : null
      const endDate = norm.endDate ? new Date(String(norm.endDate)) : null
      const existing = await prisma.facultyExperience.findFirst({
        where: {
          institutionId,
          facultyProfileId: faculty.id,
          type: norm.type as 'TEACHING' | 'INDUSTRY',
          organization: String(norm.organization),
          title: String(norm.title),
          startDate,
        },
        select: { id: true },
      })
      if (existing) {
        if (conflictMode === 'SKIP_EXISTING') return { outcome: 'SKIPPED', targetModel: 'FacultyExperience', targetRecordId: existing.id }
        if (conflictMode === 'CREATE_ONLY') throw new Error('Faculty experience already exists.')
        const beforeSnapshot = await snapshotTargetRecord(institutionId, 'FacultyExperience', existing.id)
        await prisma.facultyExperience.update({
          where: { institutionId_id: { institutionId, id: existing.id } },
          data: { endDate, description: (norm.description as string | null) ?? null },
        })
        return { outcome: 'UPDATED', targetModel: 'FacultyExperience', targetRecordId: existing.id, beforeSnapshot }
      }
      const created = await prisma.facultyExperience.create({
        data: {
          institutionId,
          facultyProfileId: faculty.id,
          type: norm.type as 'TEACHING' | 'INDUSTRY',
          organization: String(norm.organization),
          title: String(norm.title),
          startDate,
          endDate,
          description: (norm.description as string | null) ?? null,
        },
      })
      return { outcome: 'CREATED', targetModel: 'FacultyExperience', targetRecordId: created.id }
    }

    case 'FACULTY_FDP': {
      const faculty = resolveFacultyOrThrow(ctx, String(norm.employeeId))
      const startDate = new Date(String(norm.startDate))
      const endDate = new Date(String(norm.endDate))
      const attr = await resolveHistoricalFacultyAttribution({
        institutionId,
        facultyProfileId: faculty.id,
        activityDate: startDate,
        fallbackDepartmentId: faculty.departmentId,
      })
      const existing = await prisma.facultyDevelopmentProgram.findFirst({
        where: {
          institutionId,
          facultyProfileId: faculty.id,
          title: String(norm.title),
          organizer: String(norm.organizer),
          startDate,
        },
        select: { id: true, verificationStatus: true, version: true },
      })
      return handleVerifiableUpdate(
        'FACULTY_FDP',
        existing,
        async () => {
          const created = await prisma.facultyDevelopmentProgram.create({
            data: {
              institutionId,
              facultyProfileId: faculty.id,
              departmentId: attr.departmentId,
              programType: String(norm.programType),
              title: String(norm.title),
              organizer: String(norm.organizer),
              mode: String(norm.mode),
              durationDays: (norm.durationDays as number | null) ?? null,
              startDate,
              endDate,
              ...provFields,
            },
          })
          return created.id
        },
        async (id, version) => {
          const res = await prisma.facultyDevelopmentProgram.updateMany({
            where: { institutionId, id, version },
            data: {
              programType: String(norm.programType),
              mode: String(norm.mode),
              durationDays: (norm.durationDays as number | null) ?? null,
              endDate,
              version: { increment: 1 },
            },
          })
          return res.count
        },
      )
    }

    case 'RESEARCH_PUBLICATION': {
      const faculty = resolveFacultyOrThrow(ctx, String(norm.employeeId))
      const doi = (norm.doi as string | null) ?? null
      const publishedAt = norm.publishedAt ? new Date(String(norm.publishedAt)) : null
      const existingPub = doi
        ? await prisma.canonicalPublication.findUnique({
            where: { institutionId_doi: { institutionId, doi } },
            select: { id: true, verificationStatus: true, version: true },
          })
        : await prisma.canonicalPublication.findFirst({
            where: { institutionId, title: String(norm.title), publishedAt },
            select: { id: true, verificationStatus: true, version: true },
          })

      if (!existingPub) {
        const created = await prisma.$transaction(async (tx) => {
          const pub = await tx.canonicalPublication.create({
            data: {
              institutionId,
              title: String(norm.title),
              publicationType: String(norm.publicationType),
              journalOrConference: (norm.journalOrConference as string | null) ?? null,
              publisher: (norm.publisher as string | null) ?? null,
              doi,
              issnOrIsbn: (norm.issnOrIsbn as string | null) ?? null,
              indexing: (norm.indexing as string | null) ?? null,
              authorsText: (norm.authorsText as string | null) ?? null,
              publishedAt,
              createdByUserId: principal.userId,
              ...provFields,
            },
          })
          await tx.publicationContributor.create({
            data: {
              institutionId,
              canonicalPublicationId: pub.id,
              facultyProfileId: faculty.id,
              authorOrder: Number(norm.authorOrder ?? 1),
            },
          })
          return pub
        })
        return { outcome: 'CREATED', targetModel: 'CANONICAL_PUBLICATION', targetRecordId: created.id }
      }

      // Link contributor if not already linked
      const existingContrib = await prisma.publicationContributor.findUnique({
        where: {
          institutionId_canonicalPublicationId_facultyProfileId: {
            institutionId,
            canonicalPublicationId: existingPub.id,
            facultyProfileId: faculty.id,
          },
        },
      })
      if (!existingContrib) {
        await prisma.publicationContributor.create({
          data: {
            institutionId,
            canonicalPublicationId: existingPub.id,
            facultyProfileId: faculty.id,
            authorOrder: Number(norm.authorOrder ?? 1),
          },
        })
        return { outcome: 'UPDATED', targetModel: 'CANONICAL_PUBLICATION', targetRecordId: existingPub.id }
      }

      if (conflictMode === 'SKIP_EXISTING') {
        return { outcome: 'SKIPPED', targetModel: 'CANONICAL_PUBLICATION', targetRecordId: existingPub.id }
      }
      if (conflictMode === 'CREATE_ONLY') {
        throw new Error('Publication and contributor already exist.')
      }
      if (existingPub.verificationStatus === 'VERIFIED') {
        throw new Error('Skipped/protected: existing VERIFIED publication cannot be silently overwritten.')
      }
      const beforeSnapshot = await snapshotTargetRecord(institutionId, 'CANONICAL_PUBLICATION', existingPub.id)
      const res = await prisma.canonicalPublication.updateMany({
        where: { institutionId, id: existingPub.id, version: existingPub.version },
        data: {
          journalOrConference: (norm.journalOrConference as string | null) ?? null,
          publisher: (norm.publisher as string | null) ?? null,
          indexing: (norm.indexing as string | null) ?? null,
          version: { increment: 1 },
        },
      })
      if (res.count === 0) throw new Error('Concurrency conflict updating publication.')
      return { outcome: 'UPDATED', targetModel: 'CANONICAL_PUBLICATION', targetRecordId: existingPub.id, beforeSnapshot }
    }

    case 'PATENT': {
      const patentNumber = (norm.patentNumber as string | null) ?? null
      const filedAt = norm.filedAt ? new Date(String(norm.filedAt)) : null
      if (norm.ownerType === 'STUDENT') {
        const student = resolveStudentOrThrow(ctx, String(norm.ownerIdentifier))
        const existing = await prisma.studentPatent.findFirst({
          where: {
            institutionId,
            studentProfileId: student.id,
            ...(patentNumber ? { patentNumber } : { title: String(norm.title) }),
          },
          select: { id: true, verificationStatus: true, version: true },
        })
        return handleVerifiableUpdate(
          'PATENT',
          existing,
          async () => {
            const c = await prisma.studentPatent.create({
              data: {
                institutionId,
                studentProfileId: student.id,
                title: String(norm.title),
                patentNumber,
                status: (norm.status as string | null) ?? null,
                filedAt,
                ...provFields,
              },
            })
            return c.id
          },
          async (id, version) => {
            const r = await prisma.studentPatent.updateMany({
              where: { institutionId, id, version },
              data: { title: String(norm.title), status: (norm.status as string | null) ?? null, filedAt, version: { increment: 1 } },
            })
            return r.count
          },
        )
      }

      const faculty = resolveFacultyOrThrow(ctx, String(norm.ownerIdentifier))
      const existing = await prisma.facultyPatent.findFirst({
        where: {
          institutionId,
          facultyProfileId: faculty.id,
          ...(patentNumber ? { patentNumber } : { title: String(norm.title) }),
        },
        select: { id: true, verificationStatus: true, version: true },
      })
      return handleVerifiableUpdate(
        'FACULTY_PATENT',
        existing,
        async () => {
          const c = await prisma.facultyPatent.create({
            data: {
              institutionId,
              facultyProfileId: faculty.id,
              title: String(norm.title),
              patentNumber,
              status: (norm.status as string | null) ?? null,
              filedAt,
              ...provFields,
            },
          })
          return c.id
        },
        async (id, version) => {
          const r = await prisma.facultyPatent.updateMany({
            where: { institutionId, id, version },
            data: { title: String(norm.title), status: (norm.status as string | null) ?? null, filedAt, version: { increment: 1 } },
          })
          return r.count
        },
      )
    }

    case 'CONSULTANCY_CONTRIBUTION': {
      const faculty = resolveFacultyOrThrow(ctx, String(norm.employeeId))
      const startDate = new Date(String(norm.startDate))
      const endDate = norm.endDate ? new Date(String(norm.endDate)) : null
      if (norm.recordType === 'CONSULTANCY') {
        const existing = await prisma.facultyConsultancy.findFirst({
          where: {
            institutionId,
            facultyProfileId: faculty.id,
            title: String(norm.title),
            clientOrganization: String(norm.organization),
            startDate,
          },
          select: { id: true, verificationStatus: true, version: true },
        })
        return handleVerifiableUpdate(
          'FACULTY_CONSULTANCY',
          existing,
          async () => {
            const c = await prisma.facultyConsultancy.create({
              data: {
                institutionId,
                facultyProfileId: faculty.id,
                title: String(norm.title),
                clientOrganization: String(norm.organization),
                role: (norm.role as string | null) ?? null,
                amount: (norm.amount as string | null) ?? null,
                startDate,
                endDate,
                outcomes: (norm.outcomesOrDescription as string | null) ?? null,
                ...provFields,
              },
            })
            return c.id
          },
          async (id, version) => {
            const r = await prisma.facultyConsultancy.updateMany({
              where: { institutionId, id, version },
              data: {
                role: (norm.role as string | null) ?? null,
                amount: (norm.amount as string | null) ?? null,
                endDate,
                outcomes: (norm.outcomesOrDescription as string | null) ?? null,
                version: { increment: 1 },
              },
            })
            return r.count
          },
        )
      }

      const existing = await prisma.facultyContribution.findFirst({
        where: {
          institutionId,
          facultyProfileId: faculty.id,
          contributionType: String(norm.contributionType),
          title: String(norm.title),
          startDate,
        },
        select: { id: true, verificationStatus: true, version: true },
      })
      return handleVerifiableUpdate(
        'FACULTY_CONTRIBUTION',
        existing,
        async () => {
          const c = await prisma.facultyContribution.create({
            data: {
              institutionId,
              facultyProfileId: faculty.id,
              contributionType: String(norm.contributionType),
              title: String(norm.title),
              organizationOrBody: String(norm.organization),
              role: (norm.role as string | null) ?? null,
              startDate,
              endDate,
              description: (norm.outcomesOrDescription as string | null) ?? null,
              ...provFields,
            },
          })
          return c.id
        },
        async (id, version) => {
          const r = await prisma.facultyContribution.updateMany({
            where: { institutionId, id, version },
            data: {
              organizationOrBody: String(norm.organization),
              role: (norm.role as string | null) ?? null,
              endDate,
              description: (norm.outcomesOrDescription as string | null) ?? null,
              version: { increment: 1 },
            },
          })
          return r.count
        },
      )
    }

    case 'TEACHING_WORKLOAD': {
      const faculty = resolveFacultyOrThrow(ctx, String(norm.employeeId))
      const subjectCode = (norm.subjectCode as string | null)?.trim().toUpperCase() || null
      const subjectName = String(norm.subjectName).trim()
      const divisionCode = typeof norm.divisionCode === 'string' ? norm.divisionCode.trim().replace(/\s+/g, ' ').toUpperCase() : ''
      const matches = await prisma.facultyTeachingLoad.findMany({
        where: {
          institutionId,
          facultyProfileId: faculty.id,
          academicYear: String(norm.academicYear),
          semester: Number(norm.semester),
          divisionCode,
          OR: [
            { subjectName: { equals: subjectName, mode: 'insensitive' } },
            ...(subjectCode ? [{ subjectCode: { equals: subjectCode, mode: 'insensitive' as const } }] : []),
          ],
        },
        select: { id: true },
        take: 2,
      })
      if (matches.length > 1) {
        throw new Error(
          'Ambiguous teaching workload conflict: subject name and subject code match different existing records.',
        )
      }
      const existing = matches[0] ?? null
      try {
        if (existing) {
          if (conflictMode === 'SKIP_EXISTING') return { outcome: 'SKIPPED', targetModel: 'FacultyTeachingLoad', targetRecordId: existing.id }
          if (conflictMode === 'CREATE_ONLY') throw new Error('Teaching load entry already exists.')
          const beforeSnapshot = await snapshotTargetRecord(institutionId, 'FacultyTeachingLoad', existing.id)
          await prisma.facultyTeachingLoad.update({
            where: { institutionId_id: { institutionId, id: existing.id } },
            data: {
              subjectCode,
              divisionCode,
              hoursPerWeek: Number(norm.hoursPerWeek),
              studentCount: (norm.studentCount as number | null) ?? null,
            },
          })
          return { outcome: 'UPDATED', targetModel: 'FacultyTeachingLoad', targetRecordId: existing.id, beforeSnapshot }
        }
        const created = await prisma.facultyTeachingLoad.create({
          data: {
            institutionId,
            facultyProfileId: faculty.id,
            academicYear: String(norm.academicYear),
            semester: Number(norm.semester),
            subjectName,
            subjectCode,
            divisionCode,
            hoursPerWeek: Number(norm.hoursPerWeek),
            studentCount: (norm.studentCount as number | null) ?? null,
          },
        })
        return { outcome: 'CREATED', targetModel: 'FacultyTeachingLoad', targetRecordId: created.id }
      } catch (err: unknown) {
        if (err && typeof err === 'object' && 'code' in err && (err as { code?: string }).code === 'P2002') {
          throw new Error('Duplicate teaching workload for the same academic year, semester, division, and subject.')
        }
        throw err
      }
    }
  }
}

interface BatchRowOutcome {
  id: string
  status: 'CREATED' | 'UPDATED' | 'SKIPPED' | 'FAILED'
  targetModel: string | null
  targetRecordId: string | null
  beforeSnapshotJson: Record<string, unknown> | null
  errorMessage: string | null
}

async function batchUpdateImportJobRows(
  institutionId: string,
  outcomes: BatchRowOutcome[],
): Promise<void> {
  if (outcomes.length === 0) return
  const payload = JSON.stringify(outcomes)
  await prisma.$executeRaw`
    UPDATE "ImportJobRow" AS r
    SET
      "status" = v."status"::"ImportRowStatus",
      "targetModel" = v."targetModel",
      "targetRecordId" = v."targetRecordId",
      "beforeSnapshotJson" = v."beforeSnapshotJson",
      "errorMessage" = v."errorMessage",
      "updatedAt" = NOW()
    FROM jsonb_to_recordset(${payload}::jsonb) AS v(
      "id" text,
      "status" text,
      "targetModel" text,
      "targetRecordId" text,
      "beforeSnapshotJson" jsonb,
      "errorMessage" text
    )
    WHERE r."institution_id" = ${institutionId} AND r."id" = v."id"
  `
}

async function tryFastBulkCreateBatch(input: {
  batch: Array<{ id: string; normalizedJson: Prisma.JsonValue }>
  ctx: LookupContext
  principal: AuthenticatedPrincipal
  importType: ImportTypeKey
  trustedProvenance: boolean
}): Promise<BatchRowOutcome[] | null> {
  const { batch, ctx, principal, importType, trustedProvenance } = input
  const { institutionId } = principal

  if (importType !== 'ACHIEVEMENT' && importType !== 'SEMESTER_RECORD') {
    return null
  }

  const provFields = trustedProvenance
    ? {
        verificationStatus: 'VERIFIED' as const,
        verifiedByUserId: principal.userId,
        verifiedAt: new Date(),
      }
    : {
        verificationStatus: 'PENDING' as const,
      }

  if (importType === 'ACHIEVEMENT') {
    const studentIds = new Set<string>()
    const titles = new Set<string>()
    const parsedRows: Array<{
      rowId: string
      student: { id: string; userId: string; departmentId: string | null; enrollmentNumber: string | null }
      norm: Record<string, unknown>
      awardedAt: Date | null
    }> = []
    const outcomes: BatchRowOutcome[] = []

    for (const row of batch) {
      const norm = row.normalizedJson as Record<string, unknown>
      const enr = String(norm.enrollmentNumber ?? '').toUpperCase()
      let student
      try {
        student = resolveStudentOrThrow(ctx, enr)
      } catch (err) {
        outcomes.push({
          id: row.id,
          status: 'FAILED',
          targetModel: null,
          targetRecordId: null,
          beforeSnapshotJson: null,
          errorMessage: err instanceof Error ? err.message : `Student "${enr}" not found in institution.`,
        })
        continue
      }
      studentIds.add(student.id)
      titles.add(String(norm.title))
      parsedRows.push({
        rowId: row.id,
        student,
        norm,
        awardedAt: norm.awardedAt ? new Date(String(norm.awardedAt)) : null,
      })
    }

    if (parsedRows.length === 0) return outcomes

    const [existingRows, transferEvents] = await Promise.all([
      prisma.achievement.findMany({
        where: {
          institutionId,
          studentProfileId: { in: [...studentIds] },
          title: { in: [...titles] },
        },
        select: { studentProfileId: true, title: true, category: true, awardedAt: true },
      }),
      prisma.studentLifecycleEvent.findMany({
        where: {
          institutionId,
          studentProfileId: { in: [...studentIds] },
          eventType: 'DEPARTMENT_TRANSFER',
        },
        orderBy: { effectiveDate: 'asc' },
        select: { studentProfileId: true, effectiveDate: true, fromDepartmentId: true, fromCourseId: true },
      }),
    ])

    const existingKeys = new Set(
      existingRows.map(
        (e) =>
          `${e.studentProfileId}::${e.title}::${e.category}::${e.awardedAt ? e.awardedAt.toISOString() : ''}`,
      ),
    )
    const transfersByStudent = new Map<string, typeof transferEvents>()
    for (const ev of transferEvents) {
      const list = transfersByStudent.get(ev.studentProfileId) ?? []
      list.push(ev)
      transfersByStudent.set(ev.studentProfileId, list)
    }

    const toCreate: Prisma.AchievementCreateManyInput[] = []
    for (const item of parsedRows) {
      const key = `${item.student.id}::${String(item.norm.title)}::${String(item.norm.category)}::${item.awardedAt ? item.awardedAt.toISOString() : ''}`
      if (existingKeys.has(key)) {
        outcomes.push({
          id: item.rowId,
          status: 'FAILED',
          targetModel: 'ACHIEVEMENT',
          targetRecordId: null,
          beforeSnapshotJson: null,
          errorMessage: 'Achievement already exists (CREATE_ONLY mode).',
        })
        continue
      }
      existingKeys.add(key)

      let departmentId = item.student.departmentId
      let courseId: string | null = null
      if (item.awardedAt) {
        const list = transfersByStudent.get(item.student.id)
        if (list) {
          const later = list.find((t) => t.effectiveDate > item.awardedAt!)
          if (later) {
            departmentId = later.fromDepartmentId ?? departmentId
            courseId = later.fromCourseId ?? null
          }
        }
      }

      const newId = randomUUID()
      toCreate.push({
        id: newId,
        institutionId,
        studentProfileId: item.student.id,
        departmentId,
        courseId,
        title: String(item.norm.title),
        category: item.norm.category as 'TECHNICAL' | 'NON_TECHNICAL' | 'SPORTS' | 'CULTURAL',
        status: item.norm.status as 'PARTICIPATION' | 'WINNER',
        categoryCode: (item.norm.categoryCode as string | null) ?? null,
        participationLevel: (item.norm.participationLevel as string | null) ?? null,
        awardedAt: item.awardedAt,
        organizer: (item.norm.organizer as string | null) ?? null,
        role: (item.norm.role as string | null) ?? null,
        result: (item.norm.result as string | null) ?? null,
        description: (item.norm.description as string | null) ?? null,
        ...provFields,
      })
      outcomes.push({
        id: item.rowId,
        status: 'CREATED',
        targetModel: 'ACHIEVEMENT',
        targetRecordId: newId,
        beforeSnapshotJson: null,
        errorMessage: null,
      })
    }

    if (toCreate.length > 0) {
      await prisma.achievement.createMany({ data: toCreate })
    }
    return outcomes
  }

  // SEMESTER_RECORD fast bulk create
  const studentIds = new Set<string>()
  const parsedRows: Array<{
    rowId: string
    student: { id: string }
    norm: Record<string, unknown>
    semesterNumber: number
  }> = []
  const outcomes: BatchRowOutcome[] = []

  for (const row of batch) {
    const norm = row.normalizedJson as Record<string, unknown>
    const enr = String(norm.enrollmentNumber ?? '').toUpperCase()
    let student
    try {
      student = resolveStudentOrThrow(ctx, enr)
    } catch (err) {
      outcomes.push({
        id: row.id,
        status: 'FAILED',
        targetModel: null,
        targetRecordId: null,
        beforeSnapshotJson: null,
        errorMessage: err instanceof Error ? err.message : `Student "${enr}" not found in institution.`,
      })
      continue
    }
    const semNum = Number(norm.semesterNumber)
    const chronologyErr = validateCompletedSemesterChronology(semNum, student)
    if (chronologyErr) {
      outcomes.push({
        id: row.id,
        status: 'FAILED',
        targetModel: null,
        targetRecordId: null,
        beforeSnapshotJson: null,
        errorMessage: chronologyErr,
      })
      continue
    }
    studentIds.add(student.id)
    parsedRows.push({
      rowId: row.id,
      student,
      norm,
      semesterNumber: semNum,
    })
  }

  if (parsedRows.length === 0) return outcomes

  const existingRows = await prisma.studentSemesterRecord.findMany({
    where: { institutionId, studentProfileId: { in: [...studentIds] } },
    select: { studentProfileId: true, semesterNumber: true },
  })
  const existingKeys = new Set(existingRows.map((e) => `${e.studentProfileId}::${e.semesterNumber}`))
  const toCreate: Prisma.StudentSemesterRecordCreateManyInput[] = []

  for (const item of parsedRows) {
    const key = `${item.student.id}::${item.semesterNumber}`
    if (existingKeys.has(key)) {
      outcomes.push({
        id: item.rowId,
        status: 'FAILED',
        targetModel: 'StudentSemesterRecord',
        targetRecordId: null,
        beforeSnapshotJson: null,
        errorMessage: `Semester ${item.semesterNumber} record already exists.`,
      })
      continue
    }
    existingKeys.add(key)
    const newId = randomUUID()
    toCreate.push({
      id: newId,
      institutionId,
      studentProfileId: item.student.id,
      semesterNumber: item.semesterNumber,
      sgpa: Number(item.norm.sgpa),
      cgpaAtSemester: Number(item.norm.cgpaAtSemester),
      backlogCount: Number(item.norm.backlogCount ?? 0),
      gradingScaleType: String(item.norm.gradingScaleType ?? 'CGPA_10'),
      gradingScaleMax: Number(item.norm.gradingScaleMax ?? 10),
    })
    outcomes.push({
      id: item.rowId,
      status: 'CREATED',
      targetModel: 'StudentSemesterRecord',
      targetRecordId: newId,
      beforeSnapshotJson: null,
      errorMessage: null,
    })
  }

  if (toCreate.length > 0) {
    await prisma.studentSemesterRecord.createMany({ data: toCreate })
  }
  return outcomes
}

export async function processImportJob(input: {
  institutionId: string
  id: string
  actorPrincipal?: AuthenticatedPrincipal
}) {
  const job = await prisma.importJob.findUnique({
    where: { institutionId_id: { institutionId: input.institutionId, id: input.id } },
  })
  if (!job) throw new Error('Import job not found.')
  if (!isImportTypeKey(job.importType)) throw new Error('Unknown import type on job.')

  const principal =
    input.actorPrincipal ?? (await resolvePrincipalForJob(job.institutionId, job.requestedByUserId))
  const importType = job.importType
  const trustedProvenance = job.trustProvenance === 'INSTITUTIONAL_TRUSTED'

  if (job.status === 'CANCELLED') {
    return job
  }

  if (job.status === 'QUEUED') {
    await prisma.importJob.update({
      where: { institutionId_id: { institutionId: job.institutionId, id: job.id } },
      data: {
        status: 'PROCESSING',
        startedAt: job.startedAt ?? new Date(),
        heartbeatAt: new Date(),
        leaseExpiresAt: new Date(Date.now() + WORKER_LEASE_MS),
      },
    })
  }

  // Recompute cumulative counts from persisted ImportJobRow states so crash recovery / resume is exact
  const statusGroups = await prisma.importJobRow.groupBy({
    by: ['status'],
    where: { institutionId: job.institutionId, importJobId: job.id },
    _count: { _all: true },
  })
  const countMap = new Map(statusGroups.map((g) => [g.status, g._count._all]))
  let createdCount = countMap.get('CREATED') ?? 0
  let updatedCount = countMap.get('UPDATED') ?? 0
  let skippedCount = countMap.get('SKIPPED') ?? 0
  let failedCount = (countMap.get('FAILED') ?? 0) + (countMap.get('INVALID') ?? 0)
  let processedRows = createdCount + updatedCount + skippedCount + failedCount
  const generatedCredentials: Array<{ email: string; roleKey: 'STUDENT' | 'FACULTY'; temporaryPassword: string }> = []

  try {
    let cursorRowNumber = 0
    while (true) {
      const currentJobState = await prisma.importJob.findUnique({
        where: { institutionId_id: { institutionId: job.institutionId, id: job.id } },
        select: { status: true },
      })
      if (currentJobState?.status === 'CANCELLED') {
        return prisma.importJob.update({
          where: { institutionId_id: { institutionId: job.institutionId, id: job.id } },
          data: {
            processedRows,
            createdCount,
            updatedCount,
            skippedCount,
            failedCount,
            leaseExpiresAt: null,
          },
        })
      }
      const batch = await prisma.importJobRow.findMany({
        where: {
          institutionId: job.institutionId,
          importJobId: job.id,
          status: 'VALID',
          rowNumber: { gt: cursorRowNumber },
        },
        orderBy: { rowNumber: 'asc' },
        take: BATCH_SIZE,
      })

      if (batch.length === 0) break
      cursorRowNumber = batch[batch.length - 1].rowNumber

      const norms = batch
        .map((r) => r.normalizedJson)
        .filter(
          (n): n is Prisma.JsonObject =>
            Boolean(n && typeof n === 'object' && !Array.isArray(n)),
        ) as Array<Record<string, unknown>>

      const ctx = await buildLookupContext(principal, importType, norms)

      let batchOutcomes: BatchRowOutcome[] | null = null
      if (job.conflictMode === 'CREATE_ONLY') {
        batchOutcomes = await tryFastBulkCreateBatch({
          batch,
          ctx,
          principal,
          importType,
          trustedProvenance,
        })
      }

      if (batchOutcomes) {
        await batchUpdateImportJobRows(job.institutionId, batchOutcomes)
        for (const o of batchOutcomes) {
          processedRows += 1
          if (o.status === 'CREATED') createdCount += 1
          else if (o.status === 'UPDATED') updatedCount += 1
          else if (o.status === 'SKIPPED') skippedCount += 1
          else failedCount += 1
        }
      } else {
        const rowOutcomes: BatchRowOutcome[] = []
        for (const row of batch) {
          processedRows += 1
          try {
            const norm = row.normalizedJson as Record<string, unknown>
            const result = await applySingleImportRow({
              ctx,
              principal,
              importType,
              conflictMode: job.conflictMode,
              trustedProvenance,
              norm,
            })

            rowOutcomes.push({
              id: row.id,
              status: result.outcome,
              targetModel: result.targetModel,
              targetRecordId: result.targetRecordId,
              beforeSnapshotJson: result.beforeSnapshot ?? null,
              errorMessage: null,
            })

            if (result.outcome === 'CREATED') {
              createdCount += 1
              if ('generatedCredential' in result && result.generatedCredential) {
                generatedCredentials.push(result.generatedCredential)
              }
            } else if (result.outcome === 'UPDATED') updatedCount += 1
            else skippedCount += 1
          } catch (err) {
            failedCount += 1
            const message = err instanceof Error ? err.message : 'Row execution failed.'
            rowOutcomes.push({
              id: row.id,
              status: 'FAILED',
              targetModel: null,
              targetRecordId: null,
              beforeSnapshotJson: null,
              errorMessage: message,
            })
          }
        }
        await batchUpdateImportJobRows(job.institutionId, rowOutcomes)
      }

      await prisma.importJob.update({
        where: { institutionId_id: { institutionId: job.institutionId, id: job.id } },
        data: {
          processedRows,
          createdCount,
          updatedCount,
          skippedCount,
          failedCount,
          heartbeatAt: new Date(),
          leaseExpiresAt: new Date(Date.now() + WORKER_LEASE_MS),
        },
      })
    }

    const finalStatus =
      failedCount === 0
        ? 'COMPLETED'
        : createdCount + updatedCount + skippedCount > 0
          ? 'PARTIALLY_FAILED'
          : 'FAILED'

    invalidateInstitutionOverviewCache(job.institutionId)

    const finalJob = await prisma.importJob.update({
      where: { institutionId_id: { institutionId: job.institutionId, id: job.id } },
      data: {
        status: finalStatus,
        processedRows: job.totalRows,
        createdCount,
        updatedCount,
        skippedCount,
        failedCount,
        leaseExpiresAt: null,
        completedAt: new Date(),
      },
    })
    return { ...finalJob, generatedCredentials }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Import job failed.'
    const canRetry =
      !(err instanceof AuthorizationError) &&
      job.attemptCount < job.maxAttempts

    return prisma.importJob.update({
      where: { institutionId_id: { institutionId: job.institutionId, id: job.id } },
      data: {
        status: canRetry ? 'QUEUED' : 'FAILED',
        errorMessage: message.slice(0, 500),
        leaseExpiresAt: null,
        ...(canRetry ? {} : { completedAt: new Date() }),
      },
    })
  }
}

export async function retryImportJob(input: {
  principal: AuthenticatedPrincipal
  jobId: string
}) {
  assertCanAccessImportCenter(input.principal)
  const { institutionId } = input.principal
  const job = await prisma.importJob.findUnique({
    where: { institutionId_id: { institutionId, id: input.jobId } },
  })
  if (!job) throw new Error('Import job not found.')
  if (job.status !== 'FAILED' && job.status !== 'PARTIALLY_FAILED' && job.status !== 'CANCELLED') {
    throw new Error(`Cannot retry import job in status ${job.status}.`)
  }
  return prisma.importJob.update({
    where: { institutionId_id: { institutionId, id: job.id } },
    data: {
      status: 'QUEUED',
      attemptCount: 0,
      leaseExpiresAt: null,
      errorMessage: null,
      cancelledAt: null,
      completedAt: null,
    },
  })
}

export async function previewImportJobRollback(input: {
  principal: AuthenticatedPrincipal
  jobId: string
}) {
  assertCanAccessImportCenter(input.principal)
  return previewImportRollback(input)
}

export async function rollbackImportJob(input: {
  principal: AuthenticatedPrincipal
  jobId: string
}) {
  assertCanAccessImportCenter(input.principal)
  return executeConflictAwareRollback(input)
}

export async function listImportJobs(principal: AuthenticatedPrincipal, limit = 25) {
  assertCanAccessImportCenter(principal)
  const allowedDepts = await resolveDepartmentScope(principal)
  return prisma.importJob.findMany({
    where: {
      institutionId: principal.institutionId,
      ...(allowedDepts !== null ? { requestedByUserId: principal.userId } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: {
      id: true,
      importType: true,
      fileName: true,
      fileFormat: true,
      conflictMode: true,
      trustProvenance: true,
      status: true,
      totalRows: true,
      validRows: true,
      invalidRows: true,
      processedRows: true,
      createdCount: true,
      updatedCount: true,
      skippedCount: true,
      failedCount: true,
      errorMessage: true,
      createdAt: true,
      completedAt: true,
      rolledBackAt: true,
    },
  })
}

export async function getImportJobStatus(principal: AuthenticatedPrincipal, jobId: string) {
  assertCanAccessImportCenter(principal)
  const job = await prisma.importJob.findUnique({
    where: { institutionId_id: { institutionId: principal.institutionId, id: jobId } },
  })
  if (!job) throw new Error('Import job not found.')
  return job
}

export async function getImportJobErrorReportCsv(principal: AuthenticatedPrincipal, jobId: string) {
  assertCanAccessImportCenter(principal)
  const job = await prisma.importJob.findUnique({
    where: { institutionId_id: { institutionId: principal.institutionId, id: jobId } },
    select: { id: true, fileName: true },
  })
  if (!job) throw new Error('Import job not found.')

  const errorRows = await prisma.importJobRow.findMany({
    where: {
      institutionId: principal.institutionId,
      importJobId: job.id,
      status: { in: ['INVALID', 'FAILED'] },
    },
    orderBy: { rowNumber: 'asc' },
    select: {
      rowNumber: true,
      status: true,
      matchKey: true,
      errorMessage: true,
      rawPayloadJson: true,
    },
  })

  return {
    filename: `import-errors-${job.id}.csv`,
    csv: buildImportErrorReportCsv(errorRows),
    errorCount: errorRows.length,
  }
}
