import 'server-only'
import { compare } from 'bcryptjs'
import { prisma } from '@/lib/server/db'
import { checkSharedRateLimit, resetSharedRateLimit } from '@/lib/server/rate-limit'
import { logOperationalEvent } from '@/lib/server/logger'
import type { AuthenticatedAccount, CredentialAuthenticator } from '../auth-options'

const LOGIN_MAX_ATTEMPTS = 10
const LOGIN_WINDOW_MS = 15 * 60 * 1000

export class PrismaCredentialAuthenticator implements CredentialAuthenticator {
  async authenticate(email: string, password: string): Promise<AuthenticatedAccount | null> {
    const normalizedEmail = email.trim().toLowerCase()
    const rateKey = `login:${normalizedEmail}`
    const rate = await checkSharedRateLimit(rateKey, LOGIN_MAX_ATTEMPTS, LOGIN_WINDOW_MS)
    if (!rate.allowed) {
      logOperationalEvent('warn', 'auth.rate_limited', { retryAfterSeconds: rate.retryAfterSeconds })
      return null
    }

    const matches = await prisma.user.findMany({
      where: { email: normalizedEmail, isActive: true },
      include: {
        role: {
          include: {
            rolePermissions: { include: { permission: true } },
          },
        },
      },
      take: 2,
    })

    if (matches.length !== 1) return null
    const user = matches[0]
    if (!user.passwordHash || !(await compare(password, user.passwordHash))) return null

    await resetSharedRateLimit(rateKey)
    return {
      userId: user.id,
      email: user.email,
      name: `${user.firstName} ${user.lastName}`,
      institutionId: user.institutionId,
      roleId: user.roleId,
      roleKey: user.role.key,
      permissions: user.role.rolePermissions.map(({ permission }) => permission.key),
      mustChangePassword: user.mustChangePassword,
    }
  }
}
