import 'server-only'
import { prisma } from '@/lib/server/db'
import { ClientError } from '@/lib/server/api-error'
import type { Achievement } from '@/generated/prisma/client'
import type { StudentAchievementInput, StudentAchievementRepository } from '../services/student-achievements'

export class PrismaStudentAchievementRepository implements StudentAchievementRepository<Achievement> {
  async listByUser(input: { institutionId: string; userId: string }): Promise<Achievement[]> {
    return prisma.achievement.findMany({
      where: { institutionId: input.institutionId, studentProfile: { userId: input.userId } },
      orderBy: { createdAt: 'desc' },
    })
  }

  async createByUser(input: { institutionId: string; userId: string; data: StudentAchievementInput }): Promise<Achievement> {
    const profile = await prisma.studentProfile.upsert({
      where: { institutionId_userId: { institutionId: input.institutionId, userId: input.userId } },
      create: { institutionId: input.institutionId, userId: input.userId },
      update: {},
      select: { id: true },
    })

    return prisma.achievement.create({
      data: {
        ...input.data,
        verificationStatus: 'PENDING',
        institutionId: input.institutionId,
        studentProfileId: profile.id,
      },
    })
  }

  async updateByUser(input: {
    institutionId: string
    userId: string
    id: string
    data: StudentAchievementInput
    expectedVersion?: number
  }): Promise<Achievement> {
    const profile = await prisma.studentProfile.findUnique({
      where: { institutionId_userId: { institutionId: input.institutionId, userId: input.userId } },
      select: { id: true },
    })
    if (!profile) throw new Error('Student profile not found.')

    const existing = await prisma.achievement.findFirst({
      where: { id: input.id, institutionId: input.institutionId, studentProfileId: profile.id },
      select: { id: true, version: true },
    })
    if (!existing) throw new Error('Achievement not found.')

    const targetVersion = input.expectedVersion ?? existing.version
    const updated = await prisma.achievement.updateMany({
      where: {
        institutionId: input.institutionId,
        id: input.id,
        studentProfileId: profile.id,
        version: targetVersion,
      },
      data: {
        ...input.data,
        verificationStatus: 'PENDING', // Reset verification on edit
        verifiedByUserId: null,
        verifiedAt: null,
        rejectionReason: null,
        version: { increment: 1 },
      },
    })
    if (updated.count !== 1) {
      throw new ClientError('This achievement was modified in another session. Refresh and try again.', 409)
    }

    return prisma.achievement.findUniqueOrThrow({
      where: { institutionId_id: { institutionId: input.institutionId, id: input.id } },
    })
  }

  async deleteByUser(input: { institutionId: string; userId: string; id: string }): Promise<void> {
    const profile = await prisma.studentProfile.findUnique({
      where: { institutionId_userId: { institutionId: input.institutionId, userId: input.userId } },
      select: { id: true },
    })
    if (!profile) throw new Error('Student profile not found.')

    const existing = await prisma.achievement.findFirst({
      where: { id: input.id, institutionId: input.institutionId, studentProfileId: profile.id },
    })
    if (!existing) throw new Error('Achievement not found.')

    await prisma.achievement.delete({
      where: { institutionId_id: { institutionId: input.institutionId, id: input.id } },
    })
  }
}
