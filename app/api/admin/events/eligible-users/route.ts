import { NextResponse, type NextRequest } from 'next/server'
import { Prisma } from '@/generated/prisma/client'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { apiErrorResponse, ClientError } from '@/lib/server/api-error'
import { AuthorizationError } from '@/lib/server/authorization'
import { prisma } from '@/lib/server/db'
import { assertDepartmentAccess, resolveDepartmentScope } from '@/lib/server/services/admin-command'

export async function GET(request: NextRequest) {
  try {
    const principal = await getCurrentPrincipal()
    const hasEventPerm =
      principal.permissions.includes('event:create') ||
      principal.permissions.includes('event:enter_results')
    if (!hasEventPerm) {
      throw new AuthorizationError('Missing permission to search event participants.')
    }

    const { searchParams } = new URL(request.url)
    const eventId = searchParams.get('eventId')?.trim() || ''
    const q = searchParams.get('q')?.trim() || ''
    const mode = searchParams.get('mode') === 'results' ? 'results' : 'participants'
    const limitRaw = Number.parseInt(searchParams.get('limit') || '25', 10)
    const limit = Number.isFinite(limitRaw) ? Math.min(25, Math.max(1, limitRaw)) : 25

    const allowedDepts = await resolveDepartmentScope(principal)

    let effectiveDeptIds: string[] | null = allowedDepts
    let allowedRoles: string[] = ['STUDENT', 'FACULTY']
    let eligibleBatches: number[] = []

    if (eventId) {
      const event = await prisma.event.findUnique({
        where: { institutionId_id: { institutionId: principal.institutionId, id: eventId } },
        select: {
          id: true,
          departmentId: true,
          eligibilityRoles: true,
          eligibleDepartmentIds: true,
          eligibleBatches: true,
        },
      })
      if (!event) {
        throw new ClientError('Event not found.', 404)
      }
      assertDepartmentAccess(allowedDepts, event.departmentId)

      if (event.eligibilityRoles.length > 0) {
        allowedRoles = event.eligibilityRoles
      }
      if (event.eligibleDepartmentIds.length > 0) {
        effectiveDeptIds = allowedDepts
          ? allowedDepts.filter((d) => event.eligibleDepartmentIds.includes(d))
          : event.eligibleDepartmentIds
      }
      eligibleBatches = event.eligibleBatches
    }

    const roleConditions: Prisma.UserWhereInput[] = []
    if (allowedRoles.includes('STUDENT')) {
      roleConditions.push({
        role: { key: 'STUDENT' },
        student: {
          is: {
            ...(effectiveDeptIds ? { departmentId: { in: effectiveDeptIds } } : {}),
            ...(eligibleBatches.length > 0 ? { admissionYear: { in: eligibleBatches } } : {}),
          },
        },
      })
    }
    if (allowedRoles.includes('FACULTY')) {
      roleConditions.push({
        role: { key: 'FACULTY' },
        faculty: {
          is: {
            ...(effectiveDeptIds ? { departmentId: { in: effectiveDeptIds } } : {}),
          },
        },
      })
    }
    if (mode === 'results' && eventId) {
      roleConditions.push({
        eventEntries: { some: { institutionId: principal.institutionId, eventId } },
        ...(allowedDepts
          ? {
              OR: [
                { student: { is: { departmentId: { in: allowedDepts } } } },
                { faculty: { is: { departmentId: { in: allowedDepts } } } },
              ],
            }
          : {}),
      })
    }

    const where: Prisma.UserWhereInput = {
      institutionId: principal.institutionId,
      isActive: true,
      ...(roleConditions.length > 0 ? { OR: roleConditions } : { id: '__none__' }),
      ...(q
        ? {
            AND: [
              {
                OR: [
                  { firstName: { contains: q, mode: 'insensitive' } },
                  { lastName: { contains: q, mode: 'insensitive' } },
                  { email: { contains: q, mode: 'insensitive' } },
                  { student: { enrollmentNumber: { contains: q, mode: 'insensitive' } } },
                  { faculty: { employeeId: { contains: q, mode: 'insensitive' } } },
                ],
              },
            ],
          }
        : {}),
    }

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          role: { select: { key: true } },
          student: { select: { enrollmentNumber: true, department: { select: { code: true } } } },
          faculty: { select: { employeeId: true, department: { select: { code: true } } } },
        },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }],
        take: limit,
      }),
      prisma.user.count({ where }),
    ])

    const items = users.map((u) => ({
      id: u.id,
      firstName: u.firstName,
      lastName: u.lastName,
      email: u.email,
      roleKey: u.role.key,
      departmentCode: u.student?.department?.code ?? u.faculty?.department?.code ?? null,
      identifier: u.student?.enrollmentNumber ?? u.faculty?.employeeId ?? null,
    }))

    return NextResponse.json({ items, total })
  } catch (error) {
    return apiErrorResponse(error, 'Failed to search eligible event users.')
  }
}
