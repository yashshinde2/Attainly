import { NextResponse, type NextRequest } from 'next/server'
import { getServerSession } from 'next-auth/next'
import { authOptions } from '@/lib/auth'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { AuthenticationRequiredError } from '@/lib/server/action-guard'
import { AuthorizationError } from '@/lib/server/authorization'
import { prisma } from '@/lib/server/db'
import { logOperationalEvent } from '@/lib/server/logger'
import {
  getGitHubOAuthConfig,
  isGitHubEnabled,
  isUserEligibleForGitHubRollout,
  sanitizeGitHubReturnPath,
} from '@/lib/server/github/config'
import {
  decryptGitHubSecret,
  encryptGitHubSecret,
  hashOAuthState,
} from '@/lib/server/github/crypto'
import { exchangeGitHubAuthorizationCode, fetchGitHubUser } from '@/lib/server/github/client'
import { tokenAad } from '@/lib/server/github/service'

export const dynamic = 'force-dynamic'

function redirectWithStatus(request: NextRequest, path: string, status: string) {
  const url = new URL(path, request.url)
  url.searchParams.set('github', status)
  return NextResponse.redirect(url, {
    status: 302,
    headers: { 'Cache-Control': 'private, no-store' },
  })
}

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

    const oauthError = request.nextUrl.searchParams.get('error')
    const state = request.nextUrl.searchParams.get('state')?.trim()
    const code = request.nextUrl.searchParams.get('code')?.trim()

    if (!state) {
      return redirectWithStatus(request, '/student/projects', 'invalid_state')
    }

    const stateHash = hashOAuthState(state)
    const txRecord = await prisma.gitHubOAuthTransaction.findUnique({
      where: { stateHash },
    })

    if (
      !txRecord ||
      txRecord.consumedAt !== null ||
      txRecord.expiresAt.getTime() <= Date.now() ||
      txRecord.institutionId !== principal.institutionId ||
      txRecord.userId !== principal.userId ||
      txRecord.sessionId !== sessionId
    ) {
      return redirectWithStatus(request, '/student/projects', 'invalid_state')
    }

    // Consume atomically (single-use state, replay protection)
    const consumed = await prisma.gitHubOAuthTransaction.updateMany({
      where: {
        institutionId: principal.institutionId,
        id: txRecord.id,
        consumedAt: null,
      },
      data: { consumedAt: new Date() },
    })
    if (consumed.count !== 1) {
      return redirectWithStatus(request, '/student/projects', 'invalid_state')
    }

    const returnTo = sanitizeGitHubReturnPath(txRecord.returnTo)

    // Re-check rollout eligibility during callback: if user was removed from allowlist
    // mid-OAuth, state is already consumed above; do NOT exchange or store any credentials.
    if (!isUserEligibleForGitHubRollout(principal)) {
      logOperationalEvent('warn', 'github.oauth_ineligible_at_callback', {})
      return redirectWithStatus(request, returnTo, 'not_eligible')
    }

    if (oauthError || !code) {
      logOperationalEvent('info', 'github.oauth_declined', {})
      return redirectWithStatus(request, returnTo, 'declined')
    }

    const cfg = getGitHubOAuthConfig()
    const verifier = decryptGitHubSecret(
      txRecord.codeVerifierEncrypted,
      cfg.encryptionKey,
      tokenAad(principal.institutionId, principal.userId, 'pkce'),
    )

    const exchanged = await exchangeGitHubAuthorizationCode({
      oauthBaseUrl: cfg.oauthBaseUrl,
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret,
      code,
      redirectUri: cfg.callbackUrl,
      codeVerifier: verifier,
    })

    const ghUser = await fetchGitHubUser(cfg.apiBaseUrl, exchanged.accessToken)

    // A08: Refuse silent replacement of an already-connected DIFFERENT GitHub identity.
    const existingOwn = await prisma.gitHubConnection.findUnique({
      where: {
        institutionId_userId: {
          institutionId: principal.institutionId,
          userId: principal.userId,
        },
      },
      select: { state: true, githubUserId: true },
    })
    if (
      existingOwn &&
      existingOwn.state === 'CONNECTED' &&
      existingOwn.githubUserId !== ghUser.id
    ) {
      logOperationalEvent('warn', 'github.account_replacement_blocked', {})
      return redirectWithStatus(request, returnTo, 'account_mismatch')
    }

    // Prevent two different Attainly users in the same institution claiming one GitHub identity.
    const claimed = await prisma.gitHubConnection.findUnique({
      where: {
        institutionId_githubUserId: {
          institutionId: principal.institutionId,
          githubUserId: ghUser.id,
        },
      },
      select: { userId: true },
    })
    if (claimed && claimed.userId !== principal.userId) {
      logOperationalEvent('warn', 'github.duplicate_identity_blocked', {})
      return redirectWithStatus(request, returnTo, 'already_linked')
    }

    const accessEnc = encryptGitHubSecret(
      exchanged.accessToken,
      cfg.encryptionKey,
      tokenAad(principal.institutionId, principal.userId, 'access'),
    )
    const refreshEnc = exchanged.refreshToken
      ? encryptGitHubSecret(
          exchanged.refreshToken,
          cfg.encryptionKey,
          tokenAad(principal.institutionId, principal.userId, 'refresh'),
        )
      : null

    await prisma.gitHubConnection.upsert({
      where: {
        institutionId_userId: {
          institutionId: principal.institutionId,
          userId: principal.userId,
        },
      },
      create: {
        institutionId: principal.institutionId,
        userId: principal.userId,
        githubUserId: ghUser.id,
        githubLogin: ghUser.login,
        githubProfileUrl: ghUser.htmlUrl,
        githubAvatarUrl: ghUser.avatarUrl,
        accessTokenEncrypted: accessEnc,
        refreshTokenEncrypted: refreshEnc,
        encryptionKeyVersion: cfg.encryptionKeyVersion,
        accessTokenExpiresAt: exchanged.accessTokenExpiresAt,
        refreshTokenExpiresAt: exchanged.refreshTokenExpiresAt,
        state: 'CONNECTED',
        connectedAt: new Date(),
        disconnectedAt: null,
      },
      update: {
        githubUserId: ghUser.id,
        githubLogin: ghUser.login,
        githubProfileUrl: ghUser.htmlUrl,
        githubAvatarUrl: ghUser.avatarUrl,
        accessTokenEncrypted: accessEnc,
        refreshTokenEncrypted: refreshEnc,
        encryptionKeyVersion: cfg.encryptionKeyVersion,
        accessTokenExpiresAt: exchanged.accessTokenExpiresAt,
        refreshTokenExpiresAt: exchanged.refreshTokenExpiresAt,
        state: 'CONNECTED',
        disconnectedAt: null,
        version: { increment: 1 },
      },
    })

    logOperationalEvent('info', 'github.connected', {})
    return redirectWithStatus(request, returnTo, 'connected')
  } catch (err) {
    if (err instanceof AuthenticationRequiredError) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 })
    }
    if (err instanceof AuthorizationError) {
      return NextResponse.json({ error: 'Forbidden.' }, { status: 403 })
    }
    logOperationalEvent('warn', 'github.oauth_callback_failed', {})
    return redirectWithStatus(request, '/student/projects', 'error')
  }
}
