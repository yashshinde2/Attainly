import 'server-only'

/**
 * Builds canonical public verification URLs from the trusted configured origin.
 * Never trusts arbitrary incoming Host or X-Forwarded-Host headers.
 */
export function resolveTrustedPublicOrigin(): string {
  const raw =
    process.env.ATTAINLY_PUBLIC_ORIGIN?.trim() ||
    process.env.NEXTAUTH_URL?.trim() ||
    'http://localhost:3000'
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return 'http://localhost:3000'
    }
    return parsed.origin
  } catch {
    return 'http://localhost:3000'
  }
}

export function buildPublicVerificationUrl(publicToken: string): string {
  return `${resolveTrustedPublicOrigin()}/verify/${encodeURIComponent(publicToken)}`
}
