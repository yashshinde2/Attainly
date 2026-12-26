import 'server-only'

export interface GitHubOAuthConfig {
  clientId: string
  clientSecret: string
  callbackUrl: string
  encryptionKey: Buffer
  encryptionKeyVersion: number
  apiBaseUrl: string
  oauthBaseUrl: string
}

/**
 * Server-only feature flag. Default is FALSE.
 * When false, GitHub tables must never be queried from existing pages or routes.
 */
export function isGitHubEnabled(): boolean {
  return process.env.ATTAINLY_GITHUB_ENABLED === 'true'
}

export function isGitHubContributionsEnabled(): boolean {
  return isGitHubEnabled() && process.env.ATTAINLY_GITHUB_CONTRIBUTIONS_ENABLED !== 'false'
}

export function parseEncryptionKey(raw: string | undefined): Buffer {
  const trimmed = raw?.trim()
  if (!trimmed) {
    throw new Error('ATTAINLY_GITHUB_TOKEN_ENCRYPTION_KEY is required.')
  }
  const nextAuthSecret = process.env.NEXTAUTH_SECRET?.trim()
  if (nextAuthSecret && trimmed === nextAuthSecret) {
    throw new Error('ATTAINLY_GITHUB_TOKEN_ENCRYPTION_KEY must not reuse NEXTAUTH_SECRET.')
  }
  // Accept 64-char hex or 32-byte base64
  if (/^[0-9a-f]{64}$/i.test(trimmed)) {
    return Buffer.from(trimmed, 'hex')
  }
  const buf = Buffer.from(trimmed, 'base64')
  if (buf.length !== 32) {
    throw new Error('ATTAINLY_GITHUB_TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes.')
  }
  return buf
}

export function getGitHubOAuthConfig(): GitHubOAuthConfig {
  const clientId = process.env.ATTAINLY_GITHUB_CLIENT_ID?.trim()
  const clientSecret = process.env.ATTAINLY_GITHUB_CLIENT_SECRET?.trim()
  const callbackUrl = process.env.ATTAINLY_GITHUB_CALLBACK_URL?.trim()
  if (!clientId || !clientSecret || !callbackUrl) {
    throw new Error(
      'GitHub OAuth configuration is incomplete (client ID, client secret, and callback URL are required).',
    )
  }
  const parsedCallback = new URL(callbackUrl)
  const isLoopback = parsedCallback.hostname === '127.0.0.1' || parsedCallback.hostname === 'localhost'
  if (parsedCallback.protocol !== 'https:' && !isLoopback) {
    throw new Error('ATTAINLY_GITHUB_CALLBACK_URL must use HTTPS outside localhost.')
  }

  return {
    clientId,
    clientSecret,
    callbackUrl,
    encryptionKey: parseEncryptionKey(process.env.ATTAINLY_GITHUB_TOKEN_ENCRYPTION_KEY),
    encryptionKeyVersion: 1,
    apiBaseUrl: 'https://api.github.com',
    oauthBaseUrl: 'https://github.com',
  }
}

const ALLOWED_RETURN_PATHS = new Set([
  '/student/projects',
  '/student/profile',
  '/faculty/profile',
])

export function sanitizeGitHubReturnPath(raw: string | null | undefined, fallback = '/student/projects'): string {
  if (!raw) return fallback
  const trimmed = raw.trim()
  return ALLOWED_RETURN_PATHS.has(trimmed) ? trimmed : fallback
}
