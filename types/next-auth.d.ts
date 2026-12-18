import type { DefaultSession } from 'next-auth'

declare module 'next-auth' {
  interface Session {
    sessionId?: string
    issuedAt?: number
    lastActivityAt?: number
    user: {
      id: string
      institutionId: string
      roleId: string
      roleKey: string
      permissions: string[]
      mustChangePassword: boolean
    } & DefaultSession['user']
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    sessionId?: string
    institutionId?: string
    roleId?: string
    roleKey?: string
    permissions?: string[]
    mustChangePassword?: boolean
    issuedAt?: number
    lastActivityAt?: number
    sessionExpired?: boolean
  }
}
