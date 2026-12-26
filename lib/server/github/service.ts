import 'server-only'
import { prisma } from '@/lib/server/db'
import { ClientError } from '@/lib/server/api-error'
import type { AuthenticatedPrincipal } from '@/lib/server/authorization'
import { logOperationalEvent } from '@/lib/server/logger'
import { getGitHubOAuthConfig, isGitHubEnabled } from './config'
import { decryptGitHubSecret, encryptGitHubSecret } from './crypto'
import {
  fetchGitHubContributionCalendar,
  fetchGitHubOwnedPublicRepos,
  readableProjectTitleFromRepoName,
  refreshGitHubAccessToken,
  type GitHubContributionCalendar,
  type GitHubRepoRecord,
} from './client'

export interface GitHubConnectionSummary {
  connected: boolean
  state: 'CONNECTED' | 'RECONNECT_REQUIRED' | 'DISCONNECTED' | 'NOT_CONNECTED'
  githubLogin: string | null
  githubProfileUrl: string | null
  githubAvatarUrl: string | null
  connectedAt: string | null
  lastSyncedAt: string | null
  showContributionGraph: boolean
  showContributionTotal: boolean
  showActiveDays: boolean
  showProfileLink: boolean
}

const inflightRefreshes = new Map<string, Promise<string>>()
const CONTRIBUTION_CACHE_TTL_MS = 12 * 60 * 60 * 1000
const MAX_FEATURED_PROJECTS = 6

export function tokenAad(institutionId: string, userId: string, kind: 'access' | 'refresh' | 'pkce'): string {
  return `${institutionId}:${userId}:github:${kind}`
}

export async function getGitHubConnectionSummary(
  principal: AuthenticatedPrincipal,
): Promise<GitHubConnectionSummary> {
  if (!isGitHubEnabled()) {
    return {
      connected: false,
      state: 'NOT_CONNECTED',
      githubLogin: null,
      githubProfileUrl: null,
      githubAvatarUrl: null,
      connectedAt: null,
      lastSyncedAt: null,
      showContributionGraph: false,
      showContributionTotal: true,
      showActiveDays: true,
      showProfileLink: true,
    }
  }
  const conn = await prisma.gitHubConnection.findUnique({
    where: { institutionId_userId: { institutionId: principal.institutionId, userId: principal.userId } },
    select: {
      state: true,
      githubLogin: true,
      githubProfileUrl: true,
      githubAvatarUrl: true,
      connectedAt: true,
      lastSyncedAt: true,
      showContributionGraph: true,
      showContributionTotal: true,
      showActiveDays: true,
      showProfileLink: true,
    },
  })
  if (!conn || conn.state === 'DISCONNECTED') {
    return {
      connected: false,
      state: conn?.state === 'DISCONNECTED' ? 'DISCONNECTED' : 'NOT_CONNECTED',
      githubLogin: null,
      githubProfileUrl: null,
      githubAvatarUrl: null,
      connectedAt: null,
      lastSyncedAt: null,
      showContributionGraph: false,
      showContributionTotal: true,
      showActiveDays: true,
      showProfileLink: true,
    }
  }
  return {
    connected: conn.state === 'CONNECTED',
    state: conn.state as 'CONNECTED' | 'RECONNECT_REQUIRED',
    githubLogin: conn.githubLogin,
    githubProfileUrl: conn.githubProfileUrl,
    githubAvatarUrl: conn.githubAvatarUrl,
    connectedAt: conn.connectedAt.toISOString(),
    lastSyncedAt: conn.lastSyncedAt ? conn.lastSyncedAt.toISOString() : null,
    showContributionGraph: conn.showContributionGraph,
    showContributionTotal: conn.showContributionTotal,
    showActiveDays: conn.showActiveDays,
    showProfileLink: conn.showProfileLink,
  }
}

/**
 * Returns a valid decrypted GitHub access token, serializing concurrent refreshes
 * and guaranteeing a disconnect during refresh can never restore credentials.
 */
export async function getValidGitHubAccessToken(
  principal: AuthenticatedPrincipal,
): Promise<{ accessToken: string; githubUserId: bigint; githubLogin: string }> {
  const cfg = getGitHubOAuthConfig()
  const conn = await prisma.gitHubConnection.findUnique({
    where: { institutionId_userId: { institutionId: principal.institutionId, userId: principal.userId } },
    select: {
      id: true,
      state: true,
      version: true,
      githubUserId: true,
      githubLogin: true,
      accessTokenEncrypted: true,
      refreshTokenEncrypted: true,
      accessTokenExpiresAt: true,
    },
  })
  if (!conn || conn.state !== 'CONNECTED' || !conn.accessTokenEncrypted) {
    throw new ClientError('GitHub account is not connected or requires reconnection.', 409)
  }

  const expiringSoon =
    conn.accessTokenExpiresAt !== null &&
    conn.accessTokenExpiresAt.getTime() <= Date.now() + 2 * 60 * 1000

  if (!expiringSoon) {
    const token = decryptGitHubSecret(
      conn.accessTokenEncrypted,
      cfg.encryptionKey,
      tokenAad(principal.institutionId, principal.userId, 'access'),
    )
    return { accessToken: token, githubUserId: conn.githubUserId, githubLogin: conn.githubLogin }
  }

  if (!conn.refreshTokenEncrypted) {
    await prisma.gitHubConnection.updateMany({
      where: { institutionId: principal.institutionId, id: conn.id, state: 'CONNECTED' },
      data: { state: 'RECONNECT_REQUIRED', accessTokenEncrypted: null },
    })
    throw new ClientError('GitHub session expired. Please reconnect your GitHub account.', 409)
  }

  const flightKey = `${principal.institutionId}:${principal.userId}`
  let refreshPromise = inflightRefreshes.get(flightKey)
  if (!refreshPromise) {
    refreshPromise = (async () => {
      const refreshToken = decryptGitHubSecret(
        conn.refreshTokenEncrypted!,
        cfg.encryptionKey,
        tokenAad(principal.institutionId, principal.userId, 'refresh'),
      )
      const rotated = await refreshGitHubAccessToken({
        oauthBaseUrl: cfg.oauthBaseUrl,
        clientId: cfg.clientId,
        clientSecret: cfg.clientSecret,
        refreshToken,
      })
      const newAccessEnc = encryptGitHubSecret(
        rotated.accessToken,
        cfg.encryptionKey,
        tokenAad(principal.institutionId, principal.userId, 'access'),
      )
      const newRefreshEnc = rotated.refreshToken
        ? encryptGitHubSecret(
            rotated.refreshToken,
            cfg.encryptionKey,
            tokenAad(principal.institutionId, principal.userId, 'refresh'),
          )
        : conn.refreshTokenEncrypted

      // Atomic conditional update: fails cleanly if user disconnected or rotated concurrently.
      const updated = await prisma.gitHubConnection.updateMany({
        where: {
          institutionId: principal.institutionId,
          id: conn.id,
          state: 'CONNECTED',
          version: conn.version,
        },
        data: {
          accessTokenEncrypted: newAccessEnc,
          refreshTokenEncrypted: newRefreshEnc,
          accessTokenExpiresAt: rotated.accessTokenExpiresAt,
          refreshTokenExpiresAt: rotated.refreshTokenExpiresAt,
          version: { increment: 1 },
        },
      })
      if (updated.count !== 1) {
        throw new ClientError('GitHub connection state changed during token refresh.', 409)
      }
      return rotated.accessToken
    })().finally(() => {
      inflightRefreshes.delete(flightKey)
    })
    inflightRefreshes.set(flightKey, refreshPromise)
  }

  const accessToken = await refreshPromise
  return { accessToken, githubUserId: conn.githubUserId, githubLogin: conn.githubLogin }
}

export async function listEligibleGitHubRepositories(
  principal: AuthenticatedPrincipal,
  options: { search?: string; language?: string; page?: number; pageSize?: number } = {},
) {
  if (!isGitHubEnabled()) {
    throw new ClientError('GitHub integration is currently disabled.', 403)
  }
  const cfg = getGitHubOAuthConfig()
  const { accessToken, githubUserId } = await getValidGitHubAccessToken(principal)
  const rawRepos = await fetchGitHubOwnedPublicRepos(cfg.apiBaseUrl, accessToken, githubUserId, 1, 100)

  const existingSources = await prisma.gitHubProjectSource.findMany({
    where: {
      institutionId: principal.institutionId,
      ownerUserId: principal.userId,
      githubOwnerId: githubUserId,
    },
    select: { githubRepoId: true, studentProjectId: true, facultyProjectId: true },
  })
  const importedSet = new Set(existingSources.map((s) => s.githubRepoId.toString()))

  const q = options.search?.trim().toLowerCase() ?? ''
  const lang = options.language?.trim().toLowerCase() ?? ''

  const filtered = rawRepos.filter((r) => {
    if (q && !r.name.toLowerCase().includes(q) && !(r.description ?? '').toLowerCase().includes(q)) {
      return false
    }
    if (lang && (r.language ?? '').toLowerCase() !== lang) {
      return false
    }
    return true
  })

  const pageSize = Math.min(50, Math.max(1, options.pageSize ?? 20))
  const page = Math.max(1, options.page ?? 1)
  const start = (page - 1) * pageSize
  const slice = filtered.slice(start, start + pageSize)

  return {
    total: filtered.length,
    page,
    pageSize,
    languages: [...new Set(rawRepos.map((r) => r.language).filter((l): l is string => Boolean(l)))].sort(),
    items: slice.map((r: GitHubRepoRecord) => ({
      repoId: r.id.toString(),
      name: r.name,
      suggestedTitle: readableProjectTitleFromRepoName(r.name),
      description: r.description,
      htmlUrl: r.htmlUrl,
      homepage: r.homepage,
      language: r.language,
      topics: r.topics,
      isArchived: r.isArchived,
      updatedAt: r.updatedAt,
      alreadyImported: importedSet.has(r.id.toString()),
    })),
  }
}

export async function importSelectedGitHubRepositories(
  principal: AuthenticatedPrincipal,
  input: {
    target: 'STUDENT' | 'FACULTY'
    repos: Array<{
      repoId: string
      title?: string
      description?: string | null
      techStack?: string[]
      homepage?: string | null
      isFeatured?: boolean
    }>
  },
) {
  if (!isGitHubEnabled()) {
    throw new ClientError('GitHub integration is currently disabled.', 403)
  }
  if (input.repos.length === 0) {
    throw new ClientError('Select at least one repository to import.', 400)
  }

  const cfg = getGitHubOAuthConfig()
  const { accessToken, githubUserId } = await getValidGitHubAccessToken(principal)
  const verifiedRepos = await fetchGitHubOwnedPublicRepos(cfg.apiBaseUrl, accessToken, githubUserId, 1, 100)
  const verifiedMap = new Map(verifiedRepos.map((r) => [r.id.toString(), r]))

  const profileId =
    input.target === 'STUDENT'
      ? (
          await prisma.studentProfile.findUnique({
            where: { institutionId_userId: { institutionId: principal.institutionId, userId: principal.userId } },
            select: { id: true },
          })
        )?.id
      : (
          await prisma.facultyProfile.findUnique({
            where: { institutionId_userId: { institutionId: principal.institutionId, userId: principal.userId } },
            select: { id: true },
          })
        )?.id

  if (!profileId) {
    throw new ClientError('Profile not found for current user.', 404)
  }

  const currentFeatured = await prisma.gitHubProjectSource.count({
    where: {
      institutionId: principal.institutionId,
      ownerUserId: principal.userId,
      isFeatured: true,
    },
  })
  let featuredSlotsLeft = Math.max(0, MAX_FEATURED_PROJECTS - currentFeatured)

  const imported: string[] = []
  const skipped: Array<{ repoId: string; reason: string }> = []

  for (const req of input.repos) {
    const repo = verifiedMap.get(req.repoId)
    if (!repo) {
      skipped.push({ repoId: req.repoId, reason: 'Repository not found or not eligible.' })
      continue
    }
    const existing = await prisma.gitHubProjectSource.findUnique({
      where: {
        institutionId_githubOwnerId_githubRepoId: {
          institutionId: principal.institutionId,
          githubOwnerId: githubUserId,
          githubRepoId: repo.id,
        },
      },
      select: { id: true },
    })
    if (existing) {
      skipped.push({ repoId: req.repoId, reason: 'Already imported.' })
      continue
    }

    const title = (req.title?.trim() || readableProjectTitleFromRepoName(repo.name)).slice(0, 140)
    const description = (req.description ?? repo.description ?? null)?.slice(0, 1200) ?? null
    const techStack = [
      ...new Set([
        ...(req.techStack ?? []),
        ...(repo.language ? [repo.language] : []),
        ...repo.topics.slice(0, 5),
      ]),
    ].slice(0, 12)
    const isFeatured = Boolean(req.isFeatured) && featuredSlotsLeft > 0
    if (isFeatured) featuredSlotsLeft--

    await prisma.$transaction(async (tx) => {
      if (input.target === 'STUDENT') {
        const created = await tx.studentProject.create({
          data: {
            institutionId: principal.institutionId,
            studentProfileId: profileId,
            title,
            description,
            techStack,
            repositoryUrl: repo.htmlUrl,
            evidenceUrl: req.homepage ?? repo.homepage,
          },
          select: { id: true },
        })
        await tx.gitHubProjectSource.create({
          data: {
            institutionId: principal.institutionId,
            ownerUserId: principal.userId,
            githubOwnerId: githubUserId,
            githubRepoId: repo.id,
            repoName: repo.name,
            canonicalUrl: repo.htmlUrl,
            studentProjectId: created.id,
            visibilityState: 'PRIVATE_REVIEW',
            isFeatured,
            availabilityState: repo.isArchived ? 'ARCHIVED' : 'AVAILABLE',
            ownershipVerifiedAt: new Date(),
          },
        })
      } else {
        const created = await tx.facultyProject.create({
          data: {
            institutionId: principal.institutionId,
            facultyProfileId: profileId,
            title,
            description,
            techStack,
            repositoryUrl: repo.htmlUrl,
            evidenceUrl: req.homepage ?? repo.homepage,
          },
          select: { id: true },
        })
        await tx.gitHubProjectSource.create({
          data: {
            institutionId: principal.institutionId,
            ownerUserId: principal.userId,
            githubOwnerId: githubUserId,
            githubRepoId: repo.id,
            repoName: repo.name,
            canonicalUrl: repo.htmlUrl,
            facultyProjectId: created.id,
            visibilityState: 'PRIVATE_REVIEW',
            isFeatured,
            availabilityState: repo.isArchived ? 'ARCHIVED' : 'AVAILABLE',
            ownershipVerifiedAt: new Date(),
          },
        })
      }
    })
    imported.push(repo.name)
    logOperationalEvent('info', 'github.project_imported', {
      target: input.target,
      repoId: repo.id.toString(),
    })
  }

  return { imported, skipped }
}

export async function getOrRefreshContributionCalendar(
  principal: AuthenticatedPrincipal,
  forceRefresh = false,
): Promise<{
  enabled: boolean
  calendar: GitHubContributionCalendar | null
  fetchedAt: string | null
  stale: boolean
}> {
  if (!isGitHubEnabled()) {
    return { enabled: false, calendar: null, fetchedAt: null, stale: false }
  }
  const conn = await prisma.gitHubConnection.findUnique({
    where: { institutionId_userId: { institutionId: principal.institutionId, userId: principal.userId } },
    select: { state: true, githubUserId: true, githubLogin: true, showContributionGraph: true },
  })
  if (!conn || conn.state !== 'CONNECTED' || !conn.showContributionGraph) {
    return { enabled: false, calendar: null, fetchedAt: null, stale: false }
  }

  const cached = await prisma.gitHubContributionCache.findUnique({
    where: { institutionId_userId: { institutionId: principal.institutionId, userId: principal.userId } },
  })
  if (!forceRefresh && cached && cached.expiresAt.getTime() > Date.now()) {
    return {
      enabled: true,
      calendar: cached.calendarJson as unknown as GitHubContributionCalendar,
      fetchedAt: cached.fetchedAt.toISOString(),
      stale: false,
    }
  }

  try {
    const cfg = getGitHubOAuthConfig()
    const { accessToken } = await getValidGitHubAccessToken(principal)
    const calendar = await fetchGitHubContributionCalendar(
      cfg.apiBaseUrl,
      accessToken,
      conn.githubLogin,
    )
    const now = new Date()
    const expiresAt = new Date(now.getTime() + CONTRIBUTION_CACHE_TTL_MS)
    await prisma.gitHubContributionCache.upsert({
      where: { institutionId_userId: { institutionId: principal.institutionId, userId: principal.userId } },
      create: {
        institutionId: principal.institutionId,
        userId: principal.userId,
        githubUserId: conn.githubUserId,
        totalContributions: calendar.totalContributions,
        activeDays: calendar.activeDays,
        calendarJson: calendar as unknown as object,
        fetchedAt: now,
        expiresAt,
      },
      update: {
        githubUserId: conn.githubUserId,
        totalContributions: calendar.totalContributions,
        activeDays: calendar.activeDays,
        calendarJson: calendar as unknown as object,
        fetchedAt: now,
        expiresAt,
      },
    })
    return { enabled: true, calendar, fetchedAt: now.toISOString(), stale: false }
  } catch {
    if (cached) {
      return {
        enabled: true,
        calendar: cached.calendarJson as unknown as GitHubContributionCalendar,
        fetchedAt: cached.fetchedAt.toISOString(),
        stale: true,
      }
    }
    return { enabled: true, calendar: null, fetchedAt: null, stale: false }
  }
}

export async function updateGitHubContributionPreferences(
  principal: AuthenticatedPrincipal,
  prefs: {
    showContributionGraph?: boolean
    showContributionTotal?: boolean
    showActiveDays?: boolean
    showProfileLink?: boolean
  },
) {
  if (!isGitHubEnabled()) {
    throw new ClientError('GitHub integration is currently disabled.', 403)
  }
  const updated = await prisma.gitHubConnection.updateMany({
    where: { institutionId: principal.institutionId, userId: principal.userId },
    data: {
      ...(typeof prefs.showContributionGraph === 'boolean'
        ? { showContributionGraph: prefs.showContributionGraph }
        : {}),
      ...(typeof prefs.showContributionTotal === 'boolean'
        ? { showContributionTotal: prefs.showContributionTotal }
        : {}),
      ...(typeof prefs.showActiveDays === 'boolean'
        ? { showActiveDays: prefs.showActiveDays }
        : {}),
      ...(typeof prefs.showProfileLink === 'boolean'
        ? { showProfileLink: prefs.showProfileLink }
        : {}),
    },
  })
  if (updated.count !== 1) {
    throw new ClientError('No GitHub connection found to update.', 404)
  }
  logOperationalEvent('info', 'github.preferences_updated', {})
  return getGitHubConnectionSummary(principal)
}

/**
 * Disconnects the user's GitHub connection cleanly:
 * - Removes encrypted access & refresh tokens immediately.
 * - Clears contribution cache.
 * - Preserves all previously imported StudentProject / FacultyProject records.
 */
export async function disconnectGitHubAccount(principal: AuthenticatedPrincipal) {
  if (!isGitHubEnabled()) {
    throw new ClientError('GitHub integration is currently disabled.', 403)
  }
  await prisma.$transaction(async (tx) => {
    await tx.gitHubConnection.updateMany({
      where: { institutionId: principal.institutionId, userId: principal.userId },
      data: {
        state: 'DISCONNECTED',
        accessTokenEncrypted: null,
        refreshTokenEncrypted: null,
        accessTokenExpiresAt: null,
        refreshTokenExpiresAt: null,
        showContributionGraph: false,
        disconnectedAt: new Date(),
        version: { increment: 1 },
      },
    })
    await tx.gitHubContributionCache.deleteMany({
      where: { institutionId: principal.institutionId, userId: principal.userId },
    })
  })
  logOperationalEvent('info', 'github.disconnected', {})
  return { disconnected: true }
}
