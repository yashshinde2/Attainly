import 'server-only'
import type { AuthenticatedPrincipal } from '@/lib/server/authorization'

export type GitHubRolloutMode = 'disabled' | 'allowlist' | 'all'

const COMPOSITE_PRINCIPAL_ID_RE = /^[A-Za-z0-9_-]{6,64}:[A-Za-z0-9_-]{6,64}$/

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
 * Server-only global fail-closed feature flag. Default is FALSE.
 * When false, GitHub tables must never be queried from existing pages or routes.
 */
export function isGitHubEnabled(): boolean {
  return process.env.ATTAINLY_GITHUB_ENABLED === 'true'
}

/**
 * Server-only rollout mode resolver. Missing, empty, or invalid values fail closed to 'disabled'.
 */
export function getGitHubRolloutMode(): GitHubRolloutMode {
  const raw = process.env.ATTAINLY_GITHUB_ROLLOUT_MODE?.trim().toLowerCase()
  if (raw === 'allowlist') return 'allowlist'
  if (raw === 'all') return 'all'
  return 'disabled'
}

/**
 * Parses immutable composite allowlist entries in the exact format `<institutionId>:<userId>`.
 * Rejects emails, wildcards, bare user IDs, and malformed entries.
 * Server-only: never expose this set to client components.
 */
export function getGitHubAllowedPrincipalKeys(): Set<string> {
  const raw = process.env.ATTAINLY_GITHUB_ALLOWED_USER_IDS
  const allowed = new Set<string>()
  if (!raw) return allowed
  for (const part of raw.split(',')) {
    const entry = part.trim()
    if (!entry || entry.includes('@') || entry.includes('*')) continue
    if (COMPOSITE_PRINCIPAL_ID_RE.test(entry)) {
      allowed.add(entry)
    }
  }
  return allowed
}

export function isGitHubRoleEligible(principal: AuthenticatedPrincipal): boolean {
  return (
    principal.permissions.includes('student_profile:edit_own') ||
    principal.permissions.includes('faculty_profile:edit_own')
  )
}

/**
 * Centralized server-only eligibility resolver for GitHub connection, import,
 * preferences, contribution graph retrieval, and synchronization.
 * Allowlist membership never overrides role, institution, ownership, or active-account checks.
 */
export function isUserEligibleForGitHubRollout(
  principal: AuthenticatedPrincipal | null | undefined,
): boolean {
  if (!isGitHubEnabled() || !principal?.institutionId || !principal?.userId) {
    return false
  }
  if (!isGitHubRoleEligible(principal)) {
    return false
  }
  const mode = getGitHubRolloutMode()
  if (mode === 'disabled') return false
  if (mode === 'all') return true
  const allowed = getGitHubAllowedPrincipalKeys()
  if (allowed.size === 0) return false
  return allowed.has(`${principal.institutionId}:${principal.userId}`)
}

/**
 * Previously connected users may always disconnect and delete stored credentials
 * whenever the global GitHub flag is enabled, even if rollout mode is restricted.
 */
export function canUserDisconnectGitHub(
  principal: AuthenticatedPrincipal | null | undefined,
): boolean {
  return isGitHubEnabled() && Boolean(principal?.institutionId && principal?.userId)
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
  '/faculty/projects',
  '/faculty/profile',
])

export function sanitizeGitHubReturnPath(raw: string | null | undefined, fallback = '/student/projects'): string {
  if (!raw) return fallback
  const trimmed = raw.trim()
  return ALLOWED_RETURN_PATHS.has(trimmed) ? trimmed : fallback
}
