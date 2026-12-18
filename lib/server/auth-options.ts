import 'server-only'
import CredentialsProvider from 'next-auth/providers/credentials'
import type { NextAuthOptions } from 'next-auth'
import { z } from 'zod'
import { SESSION_ABSOLUTE_LIMIT_MS, evaluateSessionTimeouts } from '@/lib/session-policy'
import { createAuthSessionRecord } from '@/lib/server/auth-session-registry'

export interface AuthenticatedAccount {
  userId: string
  email: string
  name: string
  institutionId: string
  roleId: string
  roleKey: string
  permissions: string[]
  mustChangePassword: boolean
}

export interface CredentialAuthenticator {
  authenticate(email: string, password: string): Promise<AuthenticatedAccount | null>
}

const credentialsSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
})

export function createAuthOptions(authenticator: CredentialAuthenticator, secret?: string): NextAuthOptions {
  return {
    ...(secret ? { secret } : {}),
    session: { strategy: 'jwt', maxAge: Math.floor(SESSION_ABSOLUTE_LIMIT_MS / 1000) },
    useSecureCookies: process.env.NODE_ENV === 'production' && (process.env.NEXTAUTH_URL?.startsWith('https://') ?? true),
    providers: [
      CredentialsProvider({
        name: 'Email and password',
        credentials: {
          email: { label: 'Email', type: 'email' },
          password: { label: 'Password', type: 'password' },
        },
        async authorize(input) {
          const parsed = credentialsSchema.safeParse(input)
          if (!parsed.success) return null
          const account = await authenticator.authenticate(parsed.data.email, parsed.data.password)
          if (!account) return null
          return {
            id: account.userId,
            email: account.email,
            name: account.name,
            institutionId: account.institutionId,
            roleId: account.roleId,
            roleKey: account.roleKey,
            permissions: account.permissions,
            mustChangePassword: account.mustChangePassword,
          }
        },
      }),
    ],
    callbacks: {
      async jwt({ token, user, trigger }) {
        const now = Date.now()
        if (user) {
          const account = user as typeof user & Partial<AuthenticatedAccount>
          const userId = account.userId ?? account.id
          const institutionId = account.institutionId ?? ''
          const created = await createAuthSessionRecord({
            institutionId,
            userId,
            now: new Date(now),
          })
          token.sub = userId
          token.sessionId = created.sessionId
          token.institutionId = institutionId
          token.roleId = account.roleId
          token.roleKey = account.roleKey
          token.permissions = account.permissions ?? []
          token.mustChangePassword = Boolean(account.mustChangePassword)
          token.issuedAt = created.issuedAt
          token.lastActivityAt = created.lastActivityAt
          token.sessionExpired = false
          return token
        }

        const timeoutCheck = evaluateSessionTimeouts(token, now)
        if (!timeoutCheck.valid) {
          token.sessionExpired = true
          token.sessionId = ''
          token.sub = ''
          token.institutionId = ''
          token.roleId = ''
          token.roleKey = ''
          token.permissions = []
          return token
        }

        if (trigger === 'update') {
          token.lastActivityAt = now
        }
        return token
      },
      async session({ session, token }) {
        const timeoutCheck = evaluateSessionTimeouts(token, Date.now())
        if (!timeoutCheck.valid || !token.sub) {
          return {
            ...session,
            expires: new Date(0).toISOString(),
            user: undefined as never,
          }
        }
        session.sessionId = typeof token.sessionId === 'string' ? token.sessionId : undefined
        session.issuedAt = typeof token.issuedAt === 'number' ? token.issuedAt : undefined
        session.lastActivityAt = typeof token.lastActivityAt === 'number' ? token.lastActivityAt : undefined
        if (session.user) {
          session.user.id = token.sub ?? ''
          session.user.institutionId = typeof token.institutionId === 'string' ? token.institutionId : ''
          session.user.roleId = typeof token.roleId === 'string' ? token.roleId : ''
          session.user.roleKey = typeof token.roleKey === 'string' ? token.roleKey : ''
          session.user.permissions = Array.isArray(token.permissions) ? token.permissions.filter((value): value is string => typeof value === 'string') : []
          session.user.mustChangePassword = Boolean(token.mustChangePassword)
        }
        return session
      },
    },
  }
}
