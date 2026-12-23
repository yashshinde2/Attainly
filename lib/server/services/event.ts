import 'server-only'
import { z } from 'zod'
import { prisma } from '@/lib/server/db'
import { ClientError } from '@/lib/server/api-error'
import { validateEventCategorySelection } from './classifications'
import { AuthorizationError, requirePermission, type AuthenticatedPrincipal } from '../authorization'
import { assertDepartmentAccess, resolveDepartmentScope } from './admin-command'
import {
  ATTENDANCE_WITHDRAWAL_REASON,
  DEFAULT_EVENT_CATEGORIES,
  checkEventEligibility,
  generateCertificateRef,
  mapCategoryToAchievementCategory,
  mapCategoryToLegacyType,
  resolveAttendanceTransition,
} from './event-rules'

const eventTypeEnum = z.enum(['TECHNICAL', 'NON_TECHNICAL', 'SPORTS', 'CULTURAL'])
const eventStatusEnum = z.enum(['DRAFT', 'PUBLISHED', 'COMPLETED', 'CANCELLED'])
const eventModeEnum = z.enum(['ONLINE', 'OFFLINE', 'HYBRID'])
const eventLevelEnum = z.enum(['INSTITUTION', 'DEPARTMENT', 'INTER_COLLEGIATE', 'STATE', 'NATIONAL', 'INTERNATIONAL'])

const eventInput = z
  .object({
    departmentId: z.string().min(1),
    title: z.string().trim().min(1).max(180),
    description: z.string().trim().max(5000).nullable().optional(),
    type: eventTypeEnum.optional(),
    categoryCode: z.string().trim().min(1).max(60).nullable().optional(),
    subcategory: z.string().trim().max(120).nullable().optional(),
    status: eventStatusEnum.default('PUBLISHED'),
    coordinatorUserId: z.string().trim().max(80).nullable().optional(),
    venue: z.string().trim().max(240).nullable().optional(),
    mode: eventModeEnum.default('OFFLINE'),
    level: eventLevelEnum.default('INSTITUTION'),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date(),
    registrationDeadline: z.coerce.date().nullable().optional(),
    capacity: z.coerce.number().int().min(1).max(50000).nullable().optional(),
    allowTeamRegistration: z.boolean().default(false),
    maxTeamSize: z.coerce.number().int().min(2).max(50).nullable().optional(),
    eligibilityRoles: z.array(z.enum(['STUDENT', 'FACULTY'])).default(['STUDENT', 'FACULTY']),
    eligibleDepartmentIds: z.array(z.string().min(1)).default([]),
    eligibleBatches: z.array(z.coerce.number().int().min(1990).max(2100)).default([]),
    supportingDocUrls: z.array(z.string().trim().max(2000)).default([]),
    certificateTemplateEnabled: z.boolean().default(false),
  })
  .refine((event) => event.endsAt >= event.startsAt, {
    message: 'Event end must be later than or equal to its start.',
    path: ['endsAt'],
  })

const participationResultItem = z.object({
  userId: z.string().min(1),
  role: z.enum(['PARTICIPANT', 'WINNER', 'ORGANIZER']),
  position: z.string().trim().max(80).nullable().optional(),
  certificateUrl: z.string().trim().max(2000).nullable().optional(),
})

const resultInput = z.array(participationResultItem).min(1).max(500)

export type EventInput = z.infer<typeof eventInput> & { type: 'TECHNICAL' | 'NON_TECHNICAL' | 'SPORTS' | 'CULTURAL' }
export type EventResultInput = z.infer<typeof resultInput>
export type ParticipationResultItem = z.infer<typeof participationResultItem>

export interface EventRepository<TEvent, TParticipation> {
  create(input: { institutionId: string; actorUserId: string; data: EventInput }): Promise<TEvent>
  update(input: { institutionId: string; eventId: string; data: Partial<EventInput> }): Promise<TEvent>
  archive(input: { institutionId: string; eventId: string }): Promise<void>
  list(input: { institutionId: string; departmentId?: string; includeParticipants?: boolean }): Promise<TEvent[]>
  getById(input: { institutionId: string; eventId: string }): Promise<TEvent | null>
  addParticipant(input: { institutionId: string; eventId: string; userId: string }): Promise<unknown>
  enterResults(input: { institutionId: string; eventId: string; results: EventResultInput }): Promise<void>
  listUserParticipations(input: { institutionId: string; userId: string }): Promise<TParticipation[]>
}

export async function createEvent<TEvent, TParticipation>(input: {
  principal: AuthenticatedPrincipal
  repository: EventRepository<TEvent, TParticipation>
  data: unknown
}): Promise<TEvent> {
  requirePermission(input.principal, 'event:create')
  const parsed = eventInput.parse(input.data)
  const allowedDepts = await resolveDepartmentScope(input.principal)
  assertDepartmentAccess(allowedDepts, parsed.departmentId)
  if (parsed.categoryCode) {
    const catCheck = await validateEventCategorySelection(
      input.principal.institutionId,
      parsed.categoryCode,
      parsed.subcategory,
    )
    if (!catCheck.valid) {
      throw new ClientError(catCheck.reason ?? 'Invalid event category selection.', 400)
    }
  }
  const resolvedType = parsed.type ?? mapCategoryToLegacyType(parsed.categoryCode)
  return input.repository.create({
    institutionId: input.principal.institutionId,
    actorUserId: input.principal.userId,
    data: { ...parsed, type: resolvedType },
  })
}

export async function updateEvent<TEvent, TParticipation>(input: {
  principal: AuthenticatedPrincipal
  repository: EventRepository<TEvent, TParticipation>
  eventId: string
  data: unknown
}): Promise<TEvent> {
  requirePermission(input.principal, 'event:create')
  const eventId = z.string().min(1).parse(input.eventId)
  const existing = await input.repository.getById({
    institutionId: input.principal.institutionId,
    eventId,
  })
  if (!existing) throw new Error('Event not found.')
  const allowedDepts = await resolveDepartmentScope(input.principal)
  const existingDeptId = (existing as { departmentId?: string }).departmentId ?? null
  assertDepartmentAccess(allowedDepts, existingDeptId)

  const parsed = eventInput.partial().parse(input.data)
  if (parsed.departmentId) assertDepartmentAccess(allowedDepts, parsed.departmentId)
  const existingCat = (existing as { categoryCode?: string | null; subcategory?: string | null })
  const effectiveCatCode = parsed.categoryCode !== undefined ? parsed.categoryCode : existingCat.categoryCode
  const effectiveSubcat = parsed.subcategory !== undefined ? parsed.subcategory : existingCat.subcategory
  if (parsed.categoryCode !== undefined || parsed.subcategory !== undefined) {
    const catCheck = await validateEventCategorySelection(
      input.principal.institutionId,
      effectiveCatCode,
      effectiveSubcat,
      {
        existingCategoryCode: existingCat.categoryCode ?? null,
        existingSubcategory: existingCat.subcategory ?? null,
      },
    )
    if (!catCheck.valid) {
      throw new ClientError(catCheck.reason ?? 'Invalid event category selection.', 400)
    }
  }
  const resolvedType = parsed.type ?? (parsed.categoryCode ? mapCategoryToLegacyType(parsed.categoryCode) : undefined)
  return input.repository.update({
    institutionId: input.principal.institutionId,
    eventId,
    data: { ...parsed, ...(resolvedType ? { type: resolvedType } : {}) },
  })
}

export async function archiveEvent<TEvent, TParticipation>(input: {
  principal: AuthenticatedPrincipal
  repository: EventRepository<TEvent, TParticipation>
  eventId: string
}): Promise<void> {
  requirePermission(input.principal, 'event:create')
  const eventId = z.string().min(1).parse(input.eventId)
  const existing = await input.repository.getById({
    institutionId: input.principal.institutionId,
    eventId,
  })
  if (existing) {
    const allowedDepts = await resolveDepartmentScope(input.principal)
    assertDepartmentAccess(allowedDepts, (existing as { departmentId?: string }).departmentId ?? null)
    const status = (existing as { status?: string }).status
    if (status && status !== 'COMPLETED') {
      throw new Error('Event must be marked COMPLETED before entering and syncing results.')
    }
  }
  return input.repository.archive({
    institutionId: input.principal.institutionId,
    eventId,
  })
}

export async function listInstitutionEvents<TEvent, TParticipation>(input: {
  principal: AuthenticatedPrincipal
  repository: EventRepository<TEvent, TParticipation>
  departmentId?: string
  includeParticipants?: boolean
}): Promise<TEvent[]> {
  return input.repository.list({
    institutionId: input.principal.institutionId,
    departmentId: input.departmentId,
    includeParticipants: input.includeParticipants,
  })
}

export type ParticipantStatusFilter = 'ALL' | 'ACTIVE' | 'CANCELLED' | 'PENDING' | 'PRESENT' | 'ABSENT' | 'CONFIRMED'

export interface EventParticipantsQueryOptions {
  search?: string
  status?: ParticipantStatusFilter
  page?: number
  pageSize?: number
}

export async function getEventParticipantsForManagement(
  principal: AuthenticatedPrincipal,
  eventId: string,
  options?: EventParticipantsQueryOptions,
) {
  const hasPerm =
    principal.permissions.includes('event:create') ||
    principal.permissions.includes('event:enter_results')
  if (!hasPerm) {
    throw new AuthorizationError('Missing permission to view event participants.')
  }
  const allowedDepts = await resolveDepartmentScope(principal)
  const event = await prisma.event.findUnique({
    where: { institutionId_id: { institutionId: principal.institutionId, id: eventId } },
    select: { id: true, departmentId: true },
  })
  if (!event) {
    return {
      items: [],
      total: 0,
      allCount: 0,
      page: 1,
      pageSize: Math.min(Math.max(1, Math.trunc(options?.pageSize ?? 25)), 100),
      totalPages: 1,
    }
  }
  assertDepartmentAccess(allowedDepts, event.departmentId)

  const pageSize = Math.min(Math.max(1, Math.trunc(options?.pageSize ?? 25)), 100)
  const requestedPage = Math.max(1, Math.trunc(options?.page ?? 1))
  const status: ParticipantStatusFilter = options?.status ?? 'ALL'
  const q = (options?.search ?? '').trim()

  const baseWhere = { institutionId: principal.institutionId, eventId }
  const statusWhere =
    status === 'ACTIVE'
      ? { registrationStatus: { not: 'CANCELLED' } }
      : status === 'CANCELLED'
        ? { registrationStatus: 'CANCELLED' }
        : status === 'CONFIRMED'
          ? { registrationStatus: { in: ['CONFIRMED', 'ATTENDED'] }, attendanceStatus: { not: 'ABSENT' } }
          : status === 'ABSENT'
            ? { registrationStatus: { not: 'CANCELLED' }, attendanceStatus: 'ABSENT' }
            : status === 'PRESENT'
              ? {
                  registrationStatus: { not: 'CANCELLED' },
                  OR: [
                    { attendanceStatus: { in: ['PRESENT', 'ATTENDED'] } },
                    { registrationStatus: 'ATTENDED', attendanceStatus: { not: 'ABSENT' } },
                  ],
                }
              : status === 'PENDING'
                ? {
                    registrationStatus: { notIn: ['CANCELLED', 'ATTENDED'] },
                    attendanceStatus: { notIn: ['ABSENT', 'PRESENT', 'ATTENDED'] },
                  }
                : {}

  const searchWhere = q
    ? {
        user: {
          OR: [
            { firstName: { contains: q, mode: 'insensitive' as const } },
            { lastName: { contains: q, mode: 'insensitive' as const } },
            { email: { contains: q, mode: 'insensitive' as const } },
            { student: { enrollmentNumber: { contains: q, mode: 'insensitive' as const } } },
            { faculty: { employeeId: { contains: q, mode: 'insensitive' as const } } },
          ],
        },
      }
    : {}

  const where = { ...baseWhere, ...statusWhere, ...searchWhere }

  const [allCount, total] = await Promise.all([
    prisma.eventParticipation.count({ where: baseWhere }),
    prisma.eventParticipation.count({ where }),
  ])
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(requestedPage, totalPages)

  const items = await prisma.eventParticipation.findMany({
    where,
    include: {
      user: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          student: { select: { enrollmentNumber: true, department: { select: { code: true } } } },
          faculty: { select: { employeeId: true, department: { select: { code: true } } } },
        },
      },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    skip: (page - 1) * pageSize,
    take: pageSize,
  })

  return { items, total, allCount, page, pageSize, totalPages }
}

export async function getInstitutionEvent<TEvent, TParticipation>(input: {
  principal: AuthenticatedPrincipal
  repository: EventRepository<TEvent, TParticipation>
  eventId: string
}): Promise<TEvent | null> {
  const eventId = z.string().min(1).parse(input.eventId)
  return input.repository.getById({
    institutionId: input.principal.institutionId,
    eventId,
  })
}

export async function registerForEvent<TEvent, TParticipation>(input: {
  principal: AuthenticatedPrincipal
  repository: EventRepository<TEvent, TParticipation>
  eventId: string
}): Promise<unknown> {
  requirePermission(input.principal, 'event:participate')
  const eventId = z.string().min(1).parse(input.eventId)
  return input.repository.addParticipant({
    institutionId: input.principal.institutionId,
    eventId,
    userId: input.principal.userId,
  })
}

export async function enterEventResults<TEvent, TParticipation>(input: {
  principal: AuthenticatedPrincipal
  repository: EventRepository<TEvent, TParticipation>
  eventId: string
  results: unknown
}): Promise<void> {
  requirePermission(input.principal, 'event:enter_results')
  const { institutionId } = input.principal
  const eventId = z.string().min(1).parse(input.eventId)
  const results = resultInput.parse(input.results)
  if (new Set(results.map((result) => result.userId)).size !== results.length) {
    throw new Error('Each participant may only appear once per event result entry.')
  }
  const existing = await input.repository.getById({
    institutionId,
    eventId,
  })
  if (existing) {
    const allowedDepts = await resolveDepartmentScope(input.principal)
    assertDepartmentAccess(allowedDepts, (existing as { departmentId?: string }).departmentId ?? null)
    const status = (existing as { status?: string }).status
    if (status && status !== 'COMPLETED') {
      throw new Error('Event must be marked COMPLETED before entering and syncing results.')
    }
  }

  // F02: Execute result update and profile synchronization inside one atomic transaction
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Event" WHERE institution_id = ${institutionId} AND id = ${eventId} FOR UPDATE`
    const lockedEvent = await tx.event.findUnique({
      where: { institutionId_id: { institutionId, id: eventId } },
      include: {
        institution: { select: { name: true } },
        department: { select: { name: true, code: true } },
      },
    })
    if (!lockedEvent) throw new Error('Event not found.')
    if (lockedEvent.status !== 'COMPLETED') {
      throw new Error('Event must be marked COMPLETED before entering and syncing results.')
    }

    for (const result of results) {
      const part = await tx.eventParticipation.findUnique({
        where: {
          institutionId_eventId_userId: { institutionId, eventId, userId: result.userId },
        },
        select: { id: true, registrationStatus: true },
      })
      if (!part || part.registrationStatus === 'CANCELLED') {
        throw new Error(`Participant ${result.userId} must be actively registered before entering results.`)
      }
      await tx.eventParticipation.update({
        where: {
          institutionId_eventId_userId: { institutionId, eventId, userId: result.userId },
        },
        data: {
          role: result.role,
          position: result.position ?? null,
          certificateUrl: result.certificateUrl ?? null,
        },
      })
    }

    await syncEventParticipationsInTx(
      tx,
      input.principal,
      lockedEvent,
      results.map((r) => r.userId),
    )
  })
}

export async function listOwnEventParticipations<TEvent, TParticipation>(input: {
  principal: AuthenticatedPrincipal
  repository: EventRepository<TEvent, TParticipation>
}): Promise<TParticipation[]> {
  return input.repository.listUserParticipations({
    institutionId: input.principal.institutionId,
    userId: input.principal.userId,
  })
}

// ============================================================================
// Phase 5 Extensions: Categories, Eligibility Registration, Attendance,
// Idempotent Profile Synchronization, Completion Summaries & Reports
// ============================================================================

const categoryConfigSchema = z.object({
  code: z.string().trim().min(2).max(50).transform((s) => s.toUpperCase().replace(/[^A-Z0-9_]/g, '_')),
  label: z.string().trim().min(2).max(100),
  subcategories: z.array(z.string().trim().min(1).max(80)).default([]),
  isActive: z.boolean().default(true),
})

export async function listEventCategories(principal: AuthenticatedPrincipal) {
  const existing = await prisma.eventCategoryConfig.findMany({
    where: { institutionId: principal.institutionId },
    orderBy: { label: 'asc' },
  })
  if (existing.length > 0) return existing

  // Auto-seed defaults on first access
  await prisma.eventCategoryConfig.createMany({
    data: DEFAULT_EVENT_CATEGORIES.map((c) => ({
      institutionId: principal.institutionId,
      code: c.code,
      label: c.label,
      subcategories: c.subcategories,
      isActive: true,
    })),
    skipDuplicates: true,
  })
  return prisma.eventCategoryConfig.findMany({
    where: { institutionId: principal.institutionId },
    orderBy: { label: 'asc' },
  })
}

export async function upsertEventCategory(principal: AuthenticatedPrincipal, raw: unknown) {
  requirePermission(principal, 'event:create')
  const data = categoryConfigSchema.parse(raw)
  return prisma.eventCategoryConfig.upsert({
    where: { institutionId_code: { institutionId: principal.institutionId, code: data.code } },
    update: { label: data.label, subcategories: data.subcategories, isActive: data.isActive },
    create: { institutionId: principal.institutionId, ...data },
  })
}

const completionSchema = z.object({
  eventId: z.string().min(1),
  completionSummary: z.string().trim().min(1).max(5000),
  completionReportUrl: z.string().trim().max(2000).nullable().optional(),
  completionPhotoUrls: z.array(z.string().trim().max(2000)).max(20).default([]),
  feedbackSummary: z.string().trim().max(3000).nullable().optional(),
  markCompleted: z.boolean().default(true),
})

export async function saveEventCompletionSummary(principal: AuthenticatedPrincipal, raw: unknown) {
  requirePermission(principal, 'event:create')
  const data = completionSchema.parse(raw)
  const event = await prisma.event.findUnique({
    where: { institutionId_id: { institutionId: principal.institutionId, id: data.eventId } },
  })
  if (!event) throw new Error('Event not found.')
  const allowedDepts = await resolveDepartmentScope(principal)
  assertDepartmentAccess(allowedDepts, event.departmentId)

  return prisma.event.update({
    where: { institutionId_id: { institutionId: principal.institutionId, id: data.eventId } },
    data: {
      completionSummary: data.completionSummary,
      completionReportUrl: data.completionReportUrl ?? null,
      completionPhotoUrls: data.completionPhotoUrls,
      feedbackSummary: data.feedbackSummary ?? null,
      ...(data.markCompleted ? { status: 'COMPLETED', completedAt: new Date() } : {}),
    },
  })
}

export async function listDiscoverableEventsForUser(principal: AuthenticatedPrincipal) {
  const { institutionId, userId } = principal
  const [user, events, myParticipations] = await Promise.all([
    prisma.user.findUnique({
      where: { institutionId_id: { institutionId, id: userId } },
      select: {
        role: { select: { key: true } },
        student: { select: { departmentId: true, admissionYear: true } },
        faculty: { select: { departmentId: true } },
      },
    }),
    prisma.event.findMany({
      where: {
        institutionId,
        status: { in: ['PUBLISHED', 'COMPLETED'] },
      },
      include: {
        department: { select: { id: true, name: true, code: true } },
        _count: { select: { participation: true } },
      },
      orderBy: { startsAt: 'asc' },
    }),
    prisma.eventParticipation.findMany({
      where: { institutionId, userId },
      orderBy: { createdAt: 'desc' },
    }),
  ])

  const portalRole: 'STUDENT' | 'FACULTY' | 'ADMIN' =
    user?.role.key === 'STUDENT' ? 'STUDENT' : user?.role.key === 'FACULTY' ? 'FACULTY' : 'ADMIN'
  const departmentId = user?.student?.departmentId ?? user?.faculty?.departmentId ?? null
  const admissionYear = user?.student?.admissionYear ?? null
  const myByEvent = new Map(myParticipations.map((p) => [p.eventId, p]))

  return events.map((evt) => {
    const myParticipation = myByEvent.get(evt.id) ?? null
    const isActiveReg =
      myParticipation !== null && myParticipation.registrationStatus !== 'CANCELLED'
    const eligibility = checkEventEligibility(
      {
        status: evt.status,
        registrationDeadline: evt.registrationDeadline,
        capacity: evt.capacity,
        eligibilityRoles: evt.eligibilityRoles,
        eligibleDepartmentIds: evt.eligibleDepartmentIds,
        eligibleBatches: evt.eligibleBatches,
        currentParticipantCount: evt._count.participation,
        isAlreadyRegistered: isActiveReg,
      },
      { portalRole, departmentId, admissionYear },
    )
    return {
      ...evt,
      myParticipation,
      eligibility,
    }
  })
}

const detailedRegistrationSchema = z.object({
  eventId: z.string().min(1),
  teamName: z.string().trim().max(120).nullable().optional(),
  teamRole: z.enum(['LEADER', 'MEMBER']).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
})

export async function registerForEventWithEligibility(
  principal: AuthenticatedPrincipal,
  raw: unknown,
) {
  requirePermission(principal, 'event:participate')
  const { institutionId, userId } = principal
  const data = detailedRegistrationSchema.parse(raw)

  const [event, activeParticipantCount, user, existing] = await Promise.all([
    prisma.event.findUnique({
      where: { institutionId_id: { institutionId, id: data.eventId } },
    }),
    prisma.eventParticipation.count({
      where: {
        institutionId,
        eventId: data.eventId,
        registrationStatus: { not: 'CANCELLED' },
      },
    }),
    prisma.user.findUnique({
      where: { institutionId_id: { institutionId, id: userId } },
      select: {
        role: { select: { key: true } },
        student: { select: { departmentId: true, admissionYear: true } },
        faculty: { select: { departmentId: true } },
      },
    }),
    prisma.eventParticipation.findUnique({
      where: { institutionId_eventId_userId: { institutionId, eventId: data.eventId, userId } },
    }),
  ])

  if (!event) throw new Error('Event not found.')
  if (existing && ['CONFIRMED', 'ATTENDED'].includes(existing.registrationStatus)) {
    throw new Error('Your participation is already confirmed for this event.')
  }

  const portalRole: 'STUDENT' | 'FACULTY' | 'ADMIN' =
    user?.role.key === 'STUDENT' ? 'STUDENT' : user?.role.key === 'FACULTY' ? 'FACULTY' : 'ADMIN'
  const eligibility = checkEventEligibility(
    {
      status: event.status,
      registrationDeadline: event.registrationDeadline,
      capacity: event.capacity,
      eligibilityRoles: event.eligibilityRoles,
      eligibleDepartmentIds: event.eligibleDepartmentIds,
      eligibleBatches: event.eligibleBatches,
      currentParticipantCount: activeParticipantCount,
      isAlreadyRegistered: existing !== null && existing.registrationStatus !== 'CANCELLED',
    },
    {
      portalRole,
      departmentId: user?.student?.departmentId ?? user?.faculty?.departmentId ?? null,
      admissionYear: user?.student?.admissionYear ?? null,
    },
  )

  if (!eligibility.eligible) {
    throw new Error(eligibility.reason || 'You are not eligible to register for this event.')
  }

  if (data.teamName && !event.allowTeamRegistration) {
    throw new Error('This event does not accept team registrations.')
  }

  return prisma.$transaction(async (tx) => {
    // Lock Event row and re-read state to serialize concurrent capacity/status/deadline checks under READ COMMITTED
    await tx.$queryRaw`SELECT id FROM "Event" WHERE institution_id = ${institutionId} AND id = ${data.eventId} FOR UPDATE`
    const lockedEvent = await tx.event.findUnique({
      where: { institutionId_id: { institutionId, id: data.eventId } },
    })
    if (!lockedEvent) throw new Error('Event not found.')
    if (!['PUBLISHED', 'ONGOING'].includes(lockedEvent.status)) {
      throw new Error('Registrations are closed for this event.')
    }
    if (lockedEvent.registrationDeadline && new Date() > lockedEvent.registrationDeadline) {
      throw new Error('Registration deadline has passed.')
    }
    if (data.teamName && !lockedEvent.allowTeamRegistration) {
      throw new Error('This event does not accept team registrations.')
    }

    const [activeCount, freshExisting] = await Promise.all([
      tx.eventParticipation.count({
        where: {
          institutionId,
          eventId: data.eventId,
          registrationStatus: { not: 'CANCELLED' },
        },
      }),
      tx.eventParticipation.findUnique({
        where: { institutionId_eventId_userId: { institutionId, eventId: data.eventId, userId } },
      }),
    ])
    const isRejoining = !freshExisting || freshExisting.registrationStatus === 'CANCELLED'
    if (lockedEvent.capacity !== null && isRejoining && activeCount >= lockedEvent.capacity) {
      throw new Error('This event has reached full capacity.')
    }

    return tx.eventParticipation.upsert({
      where: { institutionId_eventId_userId: { institutionId, eventId: data.eventId, userId } },
      create: {
        institutionId,
        eventId: data.eventId,
        userId,
        role: 'PARTICIPANT',
        registrationStatus: 'REGISTERED',
        attendanceStatus: 'PENDING',
        teamName: data.teamName ?? null,
        teamRole: data.teamName ? (data.teamRole ?? 'MEMBER') : null,
        notes: data.notes ?? null,
      },
      update: {
        registrationStatus: 'REGISTERED',
        attendanceStatus: 'PENDING',
        teamName: data.teamName ?? null,
        teamRole: data.teamName ? (data.teamRole ?? 'MEMBER') : null,
        notes: data.notes ?? null,
      },
    })
  })
}

export async function cancelEventRegistration(principal: AuthenticatedPrincipal, eventId: string) {
  requirePermission(principal, 'event:participate')
  const { institutionId, userId } = principal
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Event" WHERE institution_id = ${institutionId} AND id = ${eventId} FOR UPDATE`
    const existing = await tx.eventParticipation.findUnique({
      where: {
        institutionId_eventId_userId: { institutionId, eventId, userId },
      },
    })
    if (!existing) throw new Error('Registration not found.')
    if (['CONFIRMED', 'ATTENDED'].includes(existing.registrationStatus)) {
      throw new Error('Cannot cancel after participation has been confirmed.')
    }
    return tx.eventParticipation.update({
      where: {
        institutionId_eventId_userId: { institutionId, eventId, userId },
      },
      data: {
        registrationStatus: 'CANCELLED',
        attendanceStatus: 'PENDING',
        confirmedAt: null,
        confirmedByUserId: null,
      },
    })
  })
}

const bulkImportSchema = z.object({
  eventId: z.string().min(1),
  userIds: z.array(z.string().min(1)).min(1).max(500),
  role: z.enum(['PARTICIPANT', 'WINNER', 'ORGANIZER']).default('PARTICIPANT'),
  registrationStatus: z.enum(['REGISTERED', 'CONFIRMED']).default('REGISTERED'),
  teamName: z.string().trim().max(120).nullable().optional(),
})

export interface BulkImportParticipantsResult {
  selected: number
  uniqueSelected: number
  duplicateSelections: number
  created: number
  updated: number
  alreadyRegistered: number
  alreadyConfirmed: number
  cancelledSkipped: number
  absentSkipped: number
  otherRejected: number
}

export async function bulkImportEventParticipants(
  principal: AuthenticatedPrincipal,
  raw: unknown,
): Promise<BulkImportParticipantsResult> {
  requirePermission(principal, 'event:enter_results')
  const { institutionId } = principal
  const data = bulkImportSchema.parse(raw)
  const event = await prisma.event.findUnique({
    where: { institutionId_id: { institutionId, id: data.eventId } },
  })
  if (!event) throw new Error('Event not found.')
  const allowedDepts = await resolveDepartmentScope(principal)
  assertDepartmentAccess(allowedDepts, event.departmentId)

  const uniqueIds = [...new Set(data.userIds)]
  const counts: BulkImportParticipantsResult = {
    selected: data.userIds.length,
    uniqueSelected: uniqueIds.length,
    duplicateSelections: data.userIds.length - uniqueIds.length,
    created: 0,
    updated: 0,
    alreadyRegistered: 0,
    alreadyConfirmed: 0,
    cancelledSkipped: 0,
    absentSkipped: 0,
    otherRejected: 0,
  }

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Event" WHERE institution_id = ${institutionId} AND id = ${data.eventId} FOR UPDATE`
    const lockedEvent = await tx.event.findUnique({
      where: { institutionId_id: { institutionId, id: data.eventId } },
      include: {
        institution: { select: { name: true } },
        department: { select: { name: true, code: true } },
      },
    })
    if (!lockedEvent) throw new Error('Event not found.')
    if (['ARCHIVED', 'CANCELLED'].includes(lockedEvent.status)) {
      throw new Error('Cannot import participants into an archived or cancelled event.')
    }
    if (data.registrationStatus === 'CONFIRMED' && lockedEvent.status !== 'COMPLETED') {
      throw new Error('Event must be marked COMPLETED before confirming and syncing participations.')
    }

    const validUsers = await tx.user.findMany({
      where: { institutionId, id: { in: uniqueIds }, isActive: true },
      select: {
        id: true,
        role: { select: { key: true } },
        student: { select: { departmentId: true } },
        faculty: { select: { departmentId: true } },
      },
    })
    const validUserSet = new Set(validUsers.map((u) => u.id))
    for (const uid of uniqueIds) {
      if (!validUserSet.has(uid)) {
        throw new Error(`User ${uid} is not an active member of this institution.`)
      }
    }
    if (lockedEvent.eligibleDepartmentIds.length > 0) {
      for (const u of validUsers) {
        const deptId = u.student?.departmentId ?? u.faculty?.departmentId ?? null
        if (!deptId || !lockedEvent.eligibleDepartmentIds.includes(deptId)) {
          throw new Error(`User ${u.id} is outside eligible event departments.`)
        }
      }
    }

    const existingParts = await tx.eventParticipation.findMany({
      where: { institutionId, eventId: data.eventId, registrationStatus: { not: 'CANCELLED' } },
      select: { userId: true },
    })
    const activeUserSet = new Set(existingParts.map((p) => p.userId))

    const existingForImport = await tx.eventParticipation.findMany({
      where: { institutionId, eventId: data.eventId, userId: { in: uniqueIds } },
      select: {
        id: true,
        userId: true,
        role: true,
        registrationStatus: true,
        attendanceStatus: true,
        position: true,
        teamName: true,
        certificateRef: true,
        certificateUrl: true,
        confirmedAt: true,
        confirmedByUserId: true,
        syncedAchievementId: true,
        syncedContributionId: true,
      },
    })
    const existingByUser = new Map(existingForImport.map((p) => [p.userId, p]))

    // Part 4: Capacity check is based strictly on actual NEW active registrations after skip decisions
    const actualNewCount = uniqueIds.filter((uid) => !existingByUser.has(uid)).length
    if (lockedEvent.capacity !== null && activeUserSet.size + actualNewCount > lockedEvent.capacity) {
      throw new Error(
        `Bulk import exceeds event capacity (${activeUserSet.size} active + ${actualNewCount} new > ${lockedEvent.capacity} capacity).`,
      )
    }

    const toSyncIds: string[] = []

    for (const uid of uniqueIds) {
      const existingPart = existingByUser.get(uid)
      if (!existingPart) {
        await tx.eventParticipation.create({
          data: {
            institutionId,
            eventId: data.eventId,
            userId: uid,
            role: data.role,
            registrationStatus: data.registrationStatus,
            attendanceStatus: data.registrationStatus === 'CONFIRMED' ? 'PRESENT' : 'PENDING',
            teamName: data.teamName ?? null,
            ...(data.registrationStatus === 'CONFIRMED'
              ? { confirmedAt: new Date(), confirmedByUserId: principal.userId }
              : {}),
          },
        })
        counts.created += 1
        if (data.registrationStatus === 'CONFIRMED') toSyncIds.push(uid)
        continue
      }

      // A02: Never reactivate CANCELLED or ABSENT rows silently, and never downgrade CONFIRMED/ATTENDED or WINNER rows via bulk import
      if (existingPart.registrationStatus === 'CANCELLED') {
        counts.cancelledSkipped += 1
        continue
      }
      if (existingPart.registrationStatus === 'ABSENT') {
        counts.absentSkipped += 1
        continue
      }
      const alreadyConfirmed =
        existingPart.registrationStatus === 'CONFIRMED' || existingPart.registrationStatus === 'ATTENDED'
      if (alreadyConfirmed && data.registrationStatus === 'REGISTERED') {
        counts.alreadyConfirmed += 1
        continue
      }

      const preservedRole =
        existingPart.role === 'WINNER' && data.role !== 'WINNER' ? existingPart.role : data.role

      if (data.registrationStatus === 'CONFIRMED') {
        if (alreadyConfirmed && existingPart.role === preservedRole && !data.teamName) {
          counts.alreadyConfirmed += 1
          continue
        }
        const transition = resolveAttendanceTransition({
          existing: existingPart,
          attendanceStatus: 'PRESENT',
          confirmParticipation: true,
          actorUserId: principal.userId,
        })
        await tx.eventParticipation.update({
          where: { institutionId_eventId_userId: { institutionId, eventId: data.eventId, userId: uid } },
          data: {
            role: preservedRole,
            registrationStatus: transition.registrationStatus,
            attendanceStatus: transition.attendanceStatus,
            confirmedAt: transition.confirmedAt,
            confirmedByUserId: transition.confirmedByUserId,
            ...(data.teamName ? { teamName: data.teamName } : {}),
          },
        })
        counts.updated += 1
        if (transition.shouldSync) toSyncIds.push(uid)
      } else {
        const nextTeamName = data.teamName ?? existingPart.teamName
        if (existingPart.role === preservedRole && nextTeamName === existingPart.teamName) {
          counts.alreadyRegistered += 1
          continue
        }
        await tx.eventParticipation.update({
          where: { institutionId_eventId_userId: { institutionId, eventId: data.eventId, userId: uid } },
          data: {
            role: preservedRole,
            ...(data.teamName ? { teamName: data.teamName } : {}),
          },
        })
        counts.updated += 1
      }
    }

    if (toSyncIds.length > 0) {
      await syncEventParticipationsInTx(tx, principal, lockedEvent, toSyncIds)
    }
  })

  return counts
}

const attendanceUpdateSchema = z.object({
  eventId: z.string().min(1),
  entries: z
    .array(
      z.object({
        userId: z.string().min(1),
        attendanceStatus: z.enum(['PENDING', 'PRESENT', 'ABSENT']),
        confirmParticipation: z.boolean().default(false),
      }),
    )
    .min(1)
    .max(500),
})

export async function updateEventAttendance(principal: AuthenticatedPrincipal, raw: unknown) {
  requirePermission(principal, 'event:enter_results')
  const { institutionId } = principal
  const data = attendanceUpdateSchema.parse(raw)
  const event = await prisma.event.findUnique({
    where: { institutionId_id: { institutionId, id: data.eventId } },
  })
  if (!event) throw new Error('Event not found.')
  const allowedDepts = await resolveDepartmentScope(principal)
  assertDepartmentAccess(allowedDepts, event.departmentId)

  const hasConfirm = data.entries.some((e) => e.confirmParticipation && e.attendanceStatus === 'PRESENT')
  if (hasConfirm && event.status !== 'COMPLETED') {
    throw new Error('Event must be marked COMPLETED before confirming and syncing participations.')
  }

  const toSync: string[] = []
  await prisma.$transaction(async (tx) => {
    // A06: Serialize concurrent attendance updates, confirmations, and cancellations per event
    await tx.$queryRaw`SELECT id FROM "Event" WHERE institution_id = ${institutionId} AND id = ${data.eventId} FOR UPDATE`
    const lockedEvent = await tx.event.findUnique({
      where: { institutionId_id: { institutionId, id: data.eventId } },
      include: {
        institution: { select: { name: true } },
        department: { select: { name: true, code: true } },
      },
    })
    if (!lockedEvent) throw new Error('Event not found.')

    for (const entry of data.entries) {
      const existingPart = await tx.eventParticipation.findUnique({
        where: {
          institutionId_eventId_userId: {
            institutionId,
            eventId: data.eventId,
            userId: entry.userId,
          },
        },
        select: {
          id: true,
          registrationStatus: true,
          attendanceStatus: true,
          role: true,
          position: true,
          certificateRef: true,
          certificateUrl: true,
          confirmedAt: true,
          confirmedByUserId: true,
          syncedAchievementId: true,
          syncedContributionId: true,
        },
      })
      if (!existingPart) {
        throw new Error('Participant record not found for this event.')
      }

      const transition = resolveAttendanceTransition({
        existing: existingPart,
        attendanceStatus: entry.attendanceStatus,
        confirmParticipation: entry.confirmParticipation,
        actorUserId: principal.userId,
      })

      if (transition.shouldSync && lockedEvent.status !== 'COMPLETED') {
        throw new Error('Event must be marked COMPLETED before confirming and syncing participations.')
      }

      const updatedPart = await tx.eventParticipation.update({
        where: {
          institutionId_eventId_userId: {
            institutionId,
            eventId: data.eventId,
            userId: entry.userId,
          },
        },
        data: {
          attendanceStatus: transition.attendanceStatus,
          registrationStatus: transition.registrationStatus,
          confirmedAt: transition.confirmedAt,
          confirmedByUserId: transition.confirmedByUserId,
          ...(transition.shouldClearCertificateRef ? { certificateRef: null } : {}),
          ...(transition.shouldClearResultDetails ? { certificateUrl: null, position: null } : {}),
          ...(transition.downgradeWinnerToParticipant ? { role: 'PARTICIPANT' } : {}),
          ...(transition.shouldWithdrawSyncedRecord
            ? { syncedAchievementId: null, syncedContributionId: null }
            : {}),
        },
      })

      // A03: Non-destructive withdrawal of linked event-synced records (never deleteMany!)
      if (transition.shouldWithdrawSyncedRecord) {
        const now = new Date()
        if (existingPart.syncedAchievementId) {
          await tx.achievement.updateMany({
            where: {
              institutionId,
              id: existingPart.syncedAchievementId,
              sourceEventId: data.eventId,
              studentProfile: { userId: entry.userId },
              verificationStatus: { not: 'REJECTED' },
            },
            data: {
              verificationStatus: 'REJECTED',
              rejectionReason: ATTENDANCE_WITHDRAWAL_REASON,
              verifiedByUserId: principal.userId,
              verifiedAt: now,
              version: { increment: 1 },
            },
          })
        } else {
          await tx.achievement.updateMany({
            where: {
              institutionId,
              sourceEventId: data.eventId,
              studentProfile: { userId: entry.userId },
              verificationStatus: { not: 'REJECTED' },
            },
            data: {
              verificationStatus: 'REJECTED',
              rejectionReason: ATTENDANCE_WITHDRAWAL_REASON,
              verifiedByUserId: principal.userId,
              verifiedAt: now,
              version: { increment: 1 },
            },
          })
        }

        if (existingPart.syncedContributionId) {
          await tx.facultyContribution.updateMany({
            where: {
              institutionId,
              id: existingPart.syncedContributionId,
              sourceEventId: data.eventId,
              facultyProfile: { userId: entry.userId },
              verificationStatus: { not: 'REJECTED' },
            },
            data: {
              verificationStatus: 'REJECTED',
              rejectionReason: ATTENDANCE_WITHDRAWAL_REASON,
              verifiedByUserId: principal.userId,
              verifiedAt: now,
              version: { increment: 1 },
            },
          })
        } else {
          await tx.facultyContribution.updateMany({
            where: {
              institutionId,
              sourceEventId: data.eventId,
              facultyProfile: { userId: entry.userId },
              verificationStatus: { not: 'REJECTED' },
            },
            data: {
              verificationStatus: 'REJECTED',
              rejectionReason: ATTENDANCE_WITHDRAWAL_REASON,
              verifiedByUserId: principal.userId,
              verifiedAt: now,
              version: { increment: 1 },
            },
          })
        }
      }

      if (
        transition.shouldWithdrawSyncedRecord ||
        transition.shouldClearCertificateRef ||
        transition.downgradeWinnerToParticipant
      ) {
        await tx.verificationAuditLog.create({
          data: {
            institutionId,
            itemType: 'EVENT_PARTICIPATION',
            itemId: existingPart.id,
            action: 'EVENT_ATTENDANCE_CORRECTION',
            actorUserId: principal.userId,
            comment: `${existingPart.registrationStatus}/${existingPart.attendanceStatus} -> ${transition.registrationStatus}/${transition.attendanceStatus}; certCleared=${transition.shouldClearCertificateRef}; winnerDowngraded=${transition.downgradeWinnerToParticipant}; syncedWithdrawn=${transition.shouldWithdrawSyncedRecord}`,
          },
        })
      }

      if (transition.shouldSync && updatedPart.registrationStatus === 'CONFIRMED') {
        toSync.push(entry.userId)
      }
    }

    if (toSync.length > 0) {
      await syncEventParticipationsInTx(tx, principal, lockedEvent, toSync)
    }
  })
}

/**
 * Idempotently confirms participation (sets registrationStatus='CONFIRMED', attendanceStatus='PRESENT',
 * issues unique certificateRef if enabled) and creates or updates corresponding Student Achievement
 * and FacultyContribution records linked via sourceEventId.
 * Running this multiple times for the same event/user NEVER creates duplicate profile records.
 */
async function syncEventParticipationsInTx(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  principal: AuthenticatedPrincipal,
  event: {
    id: string
    institutionId: string
    title: string
    description: string | null
    type: string
    categoryCode: string | null
    subcategory: string | null
    level: string
    status: string
    startsAt: Date
    endsAt: Date
    certificateTemplateEnabled: boolean
    institution: { name: string }
    department: { name: string; code: string }
  },
  targetUserIds?: string[],
): Promise<{ syncedStudents: number; syncedFaculty: number }> {
  const { institutionId } = principal
  if (event.status !== 'COMPLETED') {
    throw new Error('Event must be marked COMPLETED before syncing participations to profiles.')
  }

  const participations = await tx.eventParticipation.findMany({
    where: {
      institutionId,
      eventId: event.id,
      ...(targetUserIds?.length ? { userId: { in: targetUserIds } } : {}),
      registrationStatus: 'CONFIRMED',
      attendanceStatus: { in: ['PRESENT', 'ATTENDED'] },
    },
    include: {
      user: {
        select: {
          id: true,
          student: { select: { id: true } },
          faculty: { select: { id: true } },
        },
      },
    },
  })

  const organizerName = `${event.institution.name} (${event.department.code})`
  const eventYear = new Date(event.startsAt).getFullYear()
  const achCategory = mapCategoryToAchievementCategory(event.categoryCode, event.type)
  let syncedStudents = 0
  let syncedFaculty = 0

  for (const part of participations) {
    const certRef =
      part.certificateRef ??
      (event.certificateTemplateEnabled ? generateCertificateRef(event.id, part.userId, eventYear) : null)

    let syncedAchievementId = part.syncedAchievementId
    let syncedContributionId = part.syncedContributionId

    if (part.user.student) {
      const achStatus = part.role === 'WINNER' ? 'WINNER' : 'PARTICIPATION'
      const existingAch = await tx.achievement.findUnique({
        where: {
          institutionId_studentProfileId_sourceEventId: {
            institutionId,
            studentProfileId: part.user.student.id,
            sourceEventId: event.id,
          },
        },
        select: { verificationStatus: true, rejectionReason: true },
      })
      // Preserve manual human rejections; allow re-verification when previously auto-withdrawn by attendance correction
      const preserveRejected =
        existingAch?.verificationStatus === 'REJECTED' &&
        existingAch.rejectionReason !== ATTENDANCE_WITHDRAWAL_REASON

      const achievement = await tx.achievement.upsert({
        where: {
          institutionId_studentProfileId_sourceEventId: {
            institutionId,
            studentProfileId: part.user.student.id,
            sourceEventId: event.id,
          },
        },
        create: {
          institutionId,
          studentProfileId: part.user.student.id,
          sourceEventId: event.id,
          title: event.title,
          category: achCategory,
          categoryCode: event.categoryCode ?? event.type,
          subcategory: event.subcategory ?? null,
          status: achStatus,
          participationLevel: event.level,
          teamType: part.teamName ? 'TEAM' : 'INDIVIDUAL',
          teamName: part.teamName ?? null,
          result: part.position ?? (part.role === 'WINNER' ? 'Winner' : part.role === 'ORGANIZER' ? 'Organizer' : 'Participated'),
          organizer: organizerName,
          role: part.role,
          documentUrls: part.certificateUrl ? [part.certificateUrl] : [],
          verificationStatus: 'VERIFIED',
          verifiedByUserId: principal.userId,
          verifiedAt: new Date(),
          awardedAt: event.endsAt,
          description: event.description ?? null,
        },
        update: {
          title: event.title,
          category: achCategory,
          categoryCode: event.categoryCode ?? event.type,
          subcategory: event.subcategory ?? null,
          status: achStatus,
          participationLevel: event.level,
          teamType: part.teamName ? 'TEAM' : 'INDIVIDUAL',
          teamName: part.teamName ?? null,
          result: part.position ?? (part.role === 'WINNER' ? 'Winner' : part.role === 'ORGANIZER' ? 'Organizer' : 'Participated'),
          organizer: organizerName,
          role: part.role,
          // A01: Always align synced evidence with current certificateUrl so withdrawn/obsolete URLs never reappear
          documentUrls: part.certificateUrl ? [part.certificateUrl] : [],
          ...(preserveRejected
            ? {}
            : { verificationStatus: 'VERIFIED', rejectionReason: null, verifiedByUserId: principal.userId, verifiedAt: new Date() }),
          awardedAt: event.endsAt,
        },
      })
      syncedAchievementId = achievement.id
      syncedStudents++
    }

    if (part.user.faculty) {
      const contributionType =
        part.role === 'ORGANIZER'
          ? 'EVENT_ORGANIZATION'
          : part.role === 'WINNER'
            ? 'EVENT_RECOGNITION'
            : 'EVENT_PARTICIPATION'
      const existingContrib = await tx.facultyContribution.findUnique({
        where: {
          institutionId_facultyProfileId_sourceEventId: {
            institutionId,
            facultyProfileId: part.user.faculty.id,
            sourceEventId: event.id,
          },
        },
        select: { verificationStatus: true, rejectionReason: true },
      })
      // Preserve manual human rejections; allow re-verification when previously auto-withdrawn by attendance correction
      const preserveRejectedContrib =
        existingContrib?.verificationStatus === 'REJECTED' &&
        existingContrib.rejectionReason !== ATTENDANCE_WITHDRAWAL_REASON

      const contribution = await tx.facultyContribution.upsert({
        where: {
          institutionId_facultyProfileId_sourceEventId: {
            institutionId,
            facultyProfileId: part.user.faculty.id,
            sourceEventId: event.id,
          },
        },
        create: {
          institutionId,
          facultyProfileId: part.user.faculty.id,
          sourceEventId: event.id,
          contributionType,
          title: event.title,
          organizationOrBody: organizerName,
          role: part.position ? `${part.role} (${part.position})` : part.role,
          startDate: event.startsAt,
          endDate: event.endsAt,
          description: event.description ?? null,
          documentUrl: part.certificateUrl ?? null,
          verificationStatus: 'VERIFIED',
          verifiedByUserId: principal.userId,
          verifiedAt: new Date(),
        },
        update: {
          contributionType,
          title: event.title,
          organizationOrBody: organizerName,
          role: part.position ? `${part.role} (${part.position})` : part.role,
          startDate: event.startsAt,
          endDate: event.endsAt,
          // A01: Always align synced evidence with current certificateUrl so withdrawn/obsolete URLs never reappear
          documentUrl: part.certificateUrl ?? null,
          ...(preserveRejectedContrib
            ? {}
            : { verificationStatus: 'VERIFIED', rejectionReason: null, verifiedByUserId: principal.userId, verifiedAt: new Date() }),
        },
      })
      syncedContributionId = contribution.id
      syncedFaculty++
    }

    await tx.eventParticipation.update({
      where: {
        institutionId_eventId_userId: {
          institutionId,
          eventId: event.id,
          userId: part.userId,
        },
      },
      data: {
        registrationStatus: 'CONFIRMED',
        attendanceStatus: part.attendanceStatus === 'ABSENT' ? 'ABSENT' : 'PRESENT',
        confirmedAt: part.confirmedAt ?? new Date(),
        confirmedByUserId: part.confirmedByUserId ?? principal.userId,
        certificateRef: certRef,
        syncedAchievementId,
        syncedContributionId,
      },
    })
  }

  return { syncedStudents, syncedFaculty }
}

export async function confirmAndSyncEventParticipations(
  principal: AuthenticatedPrincipal,
  eventId: string,
  targetUserIds?: string[],
): Promise<{ syncedStudents: number; syncedFaculty: number }> {
  requirePermission(principal, 'event:enter_results')
  const { institutionId } = principal

  const eventMeta = await prisma.event.findUnique({
    where: { institutionId_id: { institutionId, id: eventId } },
    select: { id: true, departmentId: true },
  })
  if (!eventMeta) throw new Error('Event not found.')
  const allowedDepts = await resolveDepartmentScope(principal)
  assertDepartmentAccess(allowedDepts, eventMeta.departmentId)

  // A03: Lock Event row and revalidate status INSIDE transaction
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Event" WHERE institution_id = ${institutionId} AND id = ${eventId} FOR UPDATE`
    const lockedEvent = await tx.event.findUnique({
      where: { institutionId_id: { institutionId, id: eventId } },
      include: {
        institution: { select: { name: true } },
        department: { select: { name: true, code: true } },
      },
    })
    if (!lockedEvent) throw new Error('Event not found.')
    if (lockedEvent.status !== 'COMPLETED') {
      throw new Error('Event must be marked COMPLETED before syncing participations to profiles.')
    }
    return syncEventParticipationsInTx(tx, principal, lockedEvent, targetUserIds)
  })
}

export async function getEventReportsSummary(
  principal: AuthenticatedPrincipal,
  filters?: { departmentId?: string; academicYearId?: string },
) {
  requirePermission(principal, 'report:view')
  const { institutionId } = principal
  const allowedDepts = await resolveDepartmentScope(principal)
  if (filters?.departmentId) assertDepartmentAccess(allowedDepts, filters.departmentId)

  let dateFilter: { gte?: Date; lte?: Date } | undefined
  if (filters?.academicYearId) {
    const ay = await prisma.academicYear.findUnique({
      where: { institutionId_id: { institutionId, id: filters.academicYearId } },
    })
    if (ay) dateFilter = { gte: ay.startDate, lte: ay.endDate }
  }

  const eventWhere = {
    institutionId,
    ...(filters?.departmentId
      ? { departmentId: filters.departmentId }
      : allowedDepts
        ? { departmentId: { in: allowedDepts } }
        : {}),
    ...(dateFilter ? { startsAt: dateFilter } : {}),
  }

  const events = await prisma.event.findMany({
    where: eventWhere,
    select: {
      id: true,
      title: true,
      departmentId: true,
      categoryCode: true,
      type: true,
      subcategory: true,
      level: true,
      mode: true,
      status: true,
      startsAt: true,
      endsAt: true,
      completionSummary: true,
      department: { select: { id: true, name: true, code: true } },
    },
    orderBy: { startsAt: 'desc' },
  })

  const eventIds = events.map((e) => e.id)
  const aggRows =
    eventIds.length === 0
      ? []
      : await prisma.$queryRaw<
          Array<{
            event_id: string
            active_count: number
            confirmed_count: number
            attended_count: number
            absent_count: number
            pending_count: number
            cancelled_count: number
            winners_count: number
            certs_count: number
            synced_count: number
          }>
        >`
          SELECT
            "eventId" AS event_id,
            COUNT(*) FILTER (WHERE "registrationStatus" <> 'CANCELLED')::int AS active_count,
            COUNT(*) FILTER (
              WHERE "registrationStatus" <> 'CANCELLED'
                AND "attendanceStatus" <> 'ABSENT'
                AND "registrationStatus" IN ('CONFIRMED', 'ATTENDED')
            )::int AS confirmed_count,
            COUNT(*) FILTER (
              WHERE "registrationStatus" <> 'CANCELLED'
                AND (
                  "attendanceStatus" IN ('PRESENT', 'ATTENDED')
                  OR ("attendanceStatus" <> 'ABSENT' AND "registrationStatus" = 'ATTENDED')
                )
            )::int AS attended_count,
            COUNT(*) FILTER (
              WHERE "registrationStatus" <> 'CANCELLED' AND "attendanceStatus" = 'ABSENT'
            )::int AS absent_count,
            COUNT(*) FILTER (
              WHERE "registrationStatus" <> 'CANCELLED'
                AND "attendanceStatus" <> 'ABSENT'
                AND "attendanceStatus" NOT IN ('PRESENT', 'ATTENDED')
                AND "registrationStatus" <> 'ATTENDED'
            )::int AS pending_count,
            COUNT(*) FILTER (
              WHERE "registrationStatus" = 'CANCELLED'
            )::int AS cancelled_count,
            COUNT(*) FILTER (
              WHERE "registrationStatus" <> 'CANCELLED' AND "role" = 'WINNER'
            )::int AS winners_count,
            COUNT(*) FILTER (
              WHERE "registrationStatus" <> 'CANCELLED' AND "certificateRef" IS NOT NULL AND "certificateRef" <> ''
            )::int AS certs_count,
            COUNT(*) FILTER (
              WHERE "registrationStatus" <> 'CANCELLED'
                AND ("syncedAchievementId" IS NOT NULL OR "syncedContributionId" IS NOT NULL)
            )::int AS synced_count
          FROM "EventParticipation"
          WHERE institution_id = ${institutionId}
            AND "eventId" = ANY(${eventIds})
          GROUP BY "eventId"
        `

  const aggByEventId = new Map(aggRows.map((r) => [r.event_id, r]))

  const deptStatsMap = new Map<
    string,
    {
      departmentId: string
      code: string
      name: string
      events: number
      completed: number
      registrations: number
      confirmed: number
      attended: number
      absent: number
      pending: number
      cancelled: number
      winners: number
    }
  >()
  const categoryMap = new Map<string, { category: string; events: number; participants: number }>()

  let totalRegistrations = 0
  let totalConfirmed = 0
  let totalAttended = 0
  let totalAbsent = 0
  let totalPending = 0
  let totalCancelled = 0
  let totalWinners = 0
  let certificatesIssued = 0
  let syncedRecords = 0

  const eventRows = events.map((evt) => {
    const agg = aggByEventId.get(evt.id)
    const activeCount = agg?.active_count ?? 0
    const confirmedCount = agg?.confirmed_count ?? 0
    const attendedCount = agg?.attended_count ?? 0
    const absentCount = agg?.absent_count ?? 0
    const pendingCount = agg?.pending_count ?? 0
    const cancelledCount = agg?.cancelled_count ?? 0
    const winnersCount = agg?.winners_count ?? 0
    const certsCount = agg?.certs_count ?? 0
    const syncedCount = agg?.synced_count ?? 0

    totalRegistrations += activeCount
    totalConfirmed += confirmedCount
    totalAttended += attendedCount
    totalAbsent += absentCount
    totalPending += pendingCount
    totalCancelled += cancelledCount
    totalWinners += winnersCount
    certificatesIssued += certsCount
    syncedRecords += syncedCount

    const deptEntry = deptStatsMap.get(evt.departmentId) ?? {
      departmentId: evt.departmentId,
      code: evt.department.code,
      name: evt.department.name,
      events: 0,
      completed: 0,
      registrations: 0,
      confirmed: 0,
      attended: 0,
      absent: 0,
      pending: 0,
      cancelled: 0,
      winners: 0,
    }
    deptEntry.events += 1
    if (evt.status === 'COMPLETED') deptEntry.completed += 1
    deptEntry.registrations += activeCount
    deptEntry.confirmed += confirmedCount
    deptEntry.attended += attendedCount
    deptEntry.absent += absentCount
    deptEntry.pending += pendingCount
    deptEntry.cancelled += cancelledCount
    deptEntry.winners += winnersCount
    deptStatsMap.set(evt.departmentId, deptEntry)

    const catKey = evt.categoryCode ?? evt.type
    const catEntry = categoryMap.get(catKey) ?? { category: catKey, events: 0, participants: 0 }
    catEntry.events += 1
    catEntry.participants += activeCount
    categoryMap.set(catKey, catEntry)

    return {
      id: evt.id,
      title: evt.title,
      departmentName: evt.department.name,
      departmentCode: evt.department.code,
      category: catKey,
      subcategory: evt.subcategory,
      level: evt.level,
      mode: evt.mode,
      status: evt.status,
      startsAt: evt.startsAt,
      endsAt: evt.endsAt,
      registeredCount: activeCount,
      confirmedCount,
      attendedCount,
      absentCount,
      pendingCount,
      cancelledCount,
      winnersCount,
      certificatesIssued: certsCount,
      hasCompletionSummary: Boolean(evt.completionSummary),
    }
  })

  return {
    kpis: {
      totalEvents: events.length,
      publishedEvents: events.filter((e) => e.status === 'PUBLISHED').length,
      completedEvents: events.filter((e) => e.status === 'COMPLETED').length,
      draftEvents: events.filter((e) => e.status === 'DRAFT').length,
      totalRegistrations,
      totalConfirmed,
      totalAttended,
      totalAbsent,
      totalPending,
      totalCancelled,
      totalWinners,
      certificatesIssued,
      syncedRecords,
    },
    departmentStats: Array.from(deptStatsMap.values()).sort((a, b) => b.events - a.events),
    categoryStats: Array.from(categoryMap.values()).sort((a, b) => b.events - a.events),
    eventRows,
  }
}
