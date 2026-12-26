import { NextResponse, type NextRequest } from 'next/server'
import { getServerSession } from 'next-auth/next'
import { authOptions } from '@/lib/auth'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { AuthenticationRequiredError } from '@/lib/server/action-guard'
import { AuthorizationError } from '@/lib/server/authorization'
import { prisma } from '@/lib/server/db'
import {
  getGitHubOAuthConfig,
  isGitHubEnabled,
  isUserEligibleForGitHubRollout,
  sanitizeGitHubReturnPath,
} from '@/lib/server/github/config'
import {
  encryptGitHubSecret,
  generateOAuthState,
  generatePkcePair,
} from '@/lib/server/github/crypto'
import { tokenAad } from '@/lib/server/github/service'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  try {
    if (!isGitHubEnabled()) {
      return NextResponse.json({ error: 'GitHub integration is currently disabled.' }, { status: 403 })
    }
    const [principal, session] = await Promise.all([
      getCurrentPrincipal(),
      getServerSession(authOptions),
    ])
    const sessionId = session?.sessionId
    if (!sessionId) {
      return NextResponse.json({ error: 'Active session required.' }, { status: 401 })
    }

    const canUseGitHub =
      principal.permissions.includes('student_profile:edit_own') ||
      principal.permissions.includes('faculty_profile:edit_own')
    if (!canUseGitHub || !isUserEligibleForGitHubRollout(principal)) {
      return NextResponse.json({ error: 'GitHub connection is not available for this account.' }, { status: 403 })
    }

    const cfg = getGitHubOAuthConfig()
    const { state, stateHash } = generateOAuthState()
    const { verifier, challenge } = generatePkcePair()
    const returnTo = sanitizeGitHubReturnPath(
      request.nextUrl.searchParams.get('returnTo'),
      principal.permissions.includes('faculty_profile:edit_own')
        ? '/faculty/profile'
        : '/student/projects',
    )

    const encryptedVerifier = encryptGitHubSecret(
      verifier,
      cfg.encryptionKey,
      tokenAad(principal.institutionId, principal.userId, 'pkce'),
    )

    await prisma.gitHubOAuthTransaction.create({
      data: {
        institutionId: principal.institutionId,
        userId: principal.userId,
        sessionId,
        stateHash,
        codeVerifierEncrypted: encryptedVerifier,
        returnTo,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    })

    const authorizeUrl = new URL(`${cfg.oauthBaseUrl}/login/oauth/authorize`)
    authorizeUrl.searchParams.set('client_id', cfg.clientId)
    authorizeUrl.searchParams.set('redirect_uri', cfg.callbackUrl)
    authorizeUrl.searchParams.set('state', state)
    authorizeUrl.searchParams.set('code_challenge', challenge)
    authorizeUrl.searchParams.set('code_challenge_method', 'S256')
    authorizeUrl.searchParams.set('allow_signup', 'false')

    return NextResponse.redirect(authorizeUrl.toString(), {
      status: 302,
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } catch (err) {
    if (err instanceof AuthenticationRequiredError) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 })
    }
    if (err instanceof AuthorizationError) {
      return NextResponse.json({ error: 'Forbidden.' }, { status: 403 })
    }
    return NextResponse.json({ error: 'Unable to initiate GitHub authorization.' }, { status: 500 })
  }
}
