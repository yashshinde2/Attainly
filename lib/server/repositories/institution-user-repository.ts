import 'server-only'
import { hash } from 'bcryptjs'
import { prisma } from '@/lib/server/db'
import type { Prisma, Role } from '@/generated/prisma/client'
import { generateTemporaryPassword } from '../password'
import type { CreateInstitutionUserInput, InstitutionUserRepository } from '../services/institution-user'

const SAFE_USER_SELECT = {
  id: true,
  institutionId: true,
  email: true,
  firstName: true,
  lastName: true,
  roleId: true,
  isActive: true,
  mustChangePassword: true,
  createdAt: true,
  updatedAt: true,
  role: true,
  student: { include: { department: true, course: true } },
  faculty: { include: { department: true } },
} satisfies Prisma.UserSelect

export type UserWithRole = Prisma.UserGetPayload<{
  select: typeof SAFE_USER_SELECT
}>

export class PrismaInstitutionUserRepository implements InstitutionUserRepository<UserWithRole, Role> {
  async listUsers(input: { institutionId: string }): Promise<UserWithRole[]> {
    return prisma.user.findMany({
      where: { institutionId: input.institutionId },
      select: SAFE_USER_SELECT,
      orderBy: { createdAt: 'desc' },
    })
  }

  async listRoles(input: { institutionId: string }): Promise<Role[]> {
    return prisma.role.findMany({
      where: { institutionId: input.institutionId },
      orderBy: { name: 'asc' },
    })
  }

  async createUser(input: {
    institutionId: string
    data: CreateInstitutionUserInput
  }): Promise<{ user: UserWithRole; temporaryPassword: string }> {
    const email = input.data.email.trim().toLowerCase()
    const isProdOrLive =
      process.env.NODE_ENV === 'production' ||
      process.env.ATTAINLY_ENV === 'production' ||
      process.env.ATTAINLY_ALLOW_LIVE_DEMO_SEED === 'true'
    if (
      (isProdOrLive || process.env.ATTAINLY_PREVENT_AMBIGUOUS_CROSS_TENANT_EMAIL === 'true') &&
      process.env.ATTAINLY_PREVENT_AMBIGUOUS_CROSS_TENANT_EMAIL !== 'false'
    ) {
      const crossTenantMatch = await prisma.user.findFirst({
        where: { email, institutionId: { not: input.institutionId } },
        select: { id: true },
      })
      if (crossTenantMatch) {
        throw new Error('Unable to provision this email address in this institution.')
      }
    }
    const role = await prisma.role.findUnique({
      where: {
        institutionId_key: {
          institutionId: input.institutionId,
          key: input.data.roleKey,
        },
      },
    })

    if (!role) {
      throw new Error(`Unknown role key: ${input.data.roleKey}`)
    }

    const temporaryPassword = generateTemporaryPassword(14)
    const passwordHash = await hash(temporaryPassword, 12)

    try {
      const user = await prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            institutionId: input.institutionId,
            email,
            firstName: input.data.firstName,
            lastName: input.data.lastName,
            roleId: role.id,
            passwordHash,
            mustChangePassword: true,
            isActive: true,
          },
          select: SAFE_USER_SELECT,
        })

        if (input.data.roleKey === 'STUDENT') {
          await tx.studentProfile.upsert({
            where: { institutionId_userId: { institutionId: input.institutionId, userId: created.id } },
            update: {},
            create: { institutionId: input.institutionId, userId: created.id },
          })
        } else if (input.data.roleKey === 'FACULTY') {
          await tx.facultyProfile.upsert({
            where: { institutionId_userId: { institutionId: input.institutionId, userId: created.id } },
            update: {},
            create: { institutionId: input.institutionId, userId: created.id },
          })
        }

        return tx.user.findUniqueOrThrow({
          where: { institutionId_id: { institutionId: input.institutionId, id: created.id } },
          select: SAFE_USER_SELECT,
        })
      })

      return { user, temporaryPassword }
    } catch (error: any) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
        throw new Error('A user with this email already exists.')
      }
      throw error
    }
  }

  async resetPassword(input: {
    institutionId: string
    userId: string
  }): Promise<{ user: UserWithRole; temporaryPassword: string }> {
    const user = await prisma.user.findFirst({
      where: { id: input.userId, institutionId: input.institutionId },
      select: { id: true, isActive: true },
    })

    if (!user) {
      throw new Error('User not found.')
    }
    if (!user.isActive) {
      throw new Error('Cannot reset password for a disabled account.')
    }

    const temporaryPassword = generateTemporaryPassword(14)
    const passwordHash = await hash(temporaryPassword, 12)

    const updated = await prisma.user.update({
      where: { institutionId_id: { institutionId: input.institutionId, id: input.userId } },
      data: {
        passwordHash,
        mustChangePassword: true,
      },
      select: SAFE_USER_SELECT,
    })

    return { user: updated, temporaryPassword }
  }
}
