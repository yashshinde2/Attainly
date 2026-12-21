import 'server-only'
import { compare } from 'bcryptjs'
import { prisma } from '@/lib/server/db'
import { checkSharedRateLimit, resetSharedRateLimit } from '@/lib/server/rate-limit'
import { logOperationalEvent } from '@/lib/server/logger'
import type { AuthenticatedAccount, CredentialAuthenticator } from '../auth-options'

const LOGIN_MAX_ATTEMPTS = 10
const LOGIN_WINDOW_MS = 15 * 60 * 1000
// Valid bcrypt cost-12 hash used for constant-work rejection when email is unknown or passwordHash is missing.
const DUMMY_BCRYPT_HASH = '$2b$12$C6UzMDM.H6dfI/f/IKcEe.9Z9m8T2h8k5G1u9S2p2f7e8z4n8Y0aK'

export class PrismaCredentialAuthenticator implements CredentialAuthenticator {
  async authenticate(email: string, password: string): Promise<AuthenticatedAccount | null> {
    const normalizedEmail = email.trim().toLowerCase()
    const rateKey = `login:${normalizedEmail}`

    let rate: Awaited<ReturnType<typeof checkSharedRateLimit>>
    let matches: Array<{
      id: string
      email: string
      firstName: string
      lastName: string
      institutionId: string
      roleId: string
      passwordHash: string | null
      mustChangePassword: boolean
      roleKey: string
      permissionKeys: string[] | null
    }>

    try {
      // Part D optimization: collapse Prisma's 4 sequential nested-select queries into 1 single SQL query
      ;[rate, matches] = await Promise.all([
        checkSharedRateLimit(rateKey, LOGIN_MAX_ATTEMPTS, LOGIN_WINDOW_MS),
        prisma.$queryRaw<typeof matches>`
          SELECT
            u."id",
            u."email",
            u."firstName",
            u."lastName",
            u."institution_id" AS "institutionId",
            u."roleId",
            u."passwordHash",
            u."mustChangePassword",
            r."key" AS "roleKey",
            ARRAY_REMOVE(ARRAY_AGG(DISTINCT p."key"), NULL) AS "permissionKeys"
          FROM "User" u
          INNER JOIN "Role" r
            ON r."institution_id" = u."institution_id" AND r."id" = u."roleId"
          LEFT JOIN "RolePermission" rp
            ON rp."institution_id" = r."institution_id" AND rp."roleId" = r."id"
          LEFT JOIN "Permission" p
            ON p."institution_id" = rp."institution_id" AND p."id" = rp."permissionId"
          WHERE u."email" = ${normalizedEmail}
            AND u."isActive" = true
          GROUP BY
            u."id", u."email", u."firstName", u."lastName",
            u."institution_id", u."roleId", u."passwordHash", u."mustChangePassword", r."key"
          LIMIT 2
        `,
      ])
    } catch (err) {
      logOperationalEvent('error', 'auth.db_unavailable', {
        code: (err as { code?: string } | null)?.code ?? 'UNKNOWN',
      })
      throw new Error('SERVICE_UNAVAILABLE')
    }

    if (!rate.allowed) {
      logOperationalEvent('warn', 'auth.rate_limited', { retryAfterSeconds: rate.retryAfterSeconds })
      return null
    }

    if (matches.length !== 1) {
      await compare(password, DUMMY_BCRYPT_HASH)
      return null
    }
    const user = matches[0]
    if (Buffer.byteLength(password, 'utf8') > 72) return null
    if (!user.passwordHash) {
      await compare(password, DUMMY_BCRYPT_HASH)
      return null
    }
    if (!(await compare(password, user.passwordHash))) return null

    // Reset rate limit asynchronously so successful sign-in does not wait an extra DB round-trip
    void resetSharedRateLimit(rateKey).catch(() => {})
    return {
      userId: user.id,
      email: user.email,
      name: `${user.firstName} ${user.lastName}`,
      institutionId: user.institutionId,
      roleId: user.roleId,
      roleKey: user.roleKey,
      permissions: user.permissionKeys ?? [],
      mustChangePassword: user.mustChangePassword,
    }
  }
}
