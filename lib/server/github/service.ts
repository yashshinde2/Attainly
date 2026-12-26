import 'server-only'
import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/server/db'
import { ClientError } from '@/lib/server/api-error'
import type { AuthenticatedPrincipal } from '@/lib/server/authorization'
import { logOperationalEvent } from '@/lib/server/logger'
import {
  MAX_FEATURED_PROJECTS,
  normalizeVisibilitySelection,
  parseGitHubProjectVisibility,
} from '@/lib/github-visibility'
import { getGitHubOAuthConfig, isGitHubContributionsEnabled, isGitHubEnabled, isUserEligibleForGitHubRollout } from './config'
import { hasSprint708SyncColumns, hasUnlinkedAtColumn } from './sync-service'
import { decryptGitHubSecret, encryptGitHubSecret } from './crypto'
import {
  fetchAllGitHubOwnedPublicRepos,
  fetchGitHubContributionCalendar,
  fetchGitHubRepositoryById,
  readableProjectTitleFromRepoName,
  refreshGitHubAccessToken,
  sanitizeHomepageUrl,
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
const repoListCache = new Map<
  string,
  { ts: number; repos: GitHubRepoRecord[]; hasMore: boolean }
>()
const REPO_LIST_CACHE_TTL_MS = 60_000
import { canUserDisconnectGitHub } from './config'
const CONTRIBUTION_CACHE_TTL_MS = 12 * 60 * 60 * 1000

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
      // A07: Database-coordinated distributed refresh lease (safe across multiple serverless instances)
      const leaseOwner = randomUUID()
      const now = new Date()
      const leaseUntil = new Date(now.getTime() + 30_000)

      const acquired = await prisma.gitHubConnection.updateMany({
        where: {
          institutionId: principal.institutionId,
          id: conn.id,
          state: 'CONNECTED',
          version: conn.version,
          OR: [
            { refreshLeaseExpiresAt: null },
            { refreshLeaseExpiresAt: { lt: now } },
          ],
        },
        data: {
          refreshLeaseOwner: leaseOwner,
          refreshLeaseExpiresAt: leaseUntil,
        },
      })

      if (acquired.count !== 1) {
        // Another instance holds the lease; bounded wait & re-read fresh credentials from DB.
        for (let attempt = 0; attempt < 10; attempt++) {
          await new Promise((r) => setTimeout(r, 200))
          const fresh = await prisma.gitHubConnection.findUnique({
            where: { institutionId_userId: { institutionId: principal.institutionId, userId: principal.userId } },
            select: { state: true, version: true, accessTokenEncrypted: true },
          })
          if (!fresh || fresh.state !== 'CONNECTED' || !fresh.accessTokenEncrypted) {
            throw new ClientError('GitHub connection state changed during token refresh.', 409)
          }
          if (fresh.version > conn.version) {
            return decryptGitHubSecret(
              fresh.accessTokenEncrypted,
              cfg.encryptionKey,
              tokenAad(principal.institutionId, principal.userId, 'access'),
            )
          }
        }
        throw new ClientError('GitHub token refresh is already in progress. Please retry.', 409)
      }

      try {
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

        // Atomic conditional update: fails cleanly if user disconnected, identity changed, or lease expired.
        const updated = await prisma.gitHubConnection.updateMany({
          where: {
            institutionId: principal.institutionId,
            id: conn.id,
            userId: principal.userId,
            githubUserId: conn.githubUserId,
            version: conn.version,
            state: 'CONNECTED',
            refreshLeaseOwner: leaseOwner,
            refreshLeaseExpiresAt: { gt: new Date() },
          },
          data: {
            accessTokenEncrypted: newAccessEnc,
            refreshTokenEncrypted: newRefreshEnc,
            accessTokenExpiresAt: rotated.accessTokenExpiresAt,
            refreshTokenExpiresAt: rotated.refreshTokenExpiresAt,
            refreshLeaseOwner: null,
            refreshLeaseExpiresAt: null,
            version: { increment: 1 },
          },
        })
        if (updated.count !== 1) {
          throw new ClientError('GitHub connection state changed during token refresh.', 409)
        }
        return rotated.accessToken
      } catch (err) {
        // Safely release ONLY our own lease without touching another worker's lease.
        await prisma.gitHubConnection.updateMany({
          where: {
            institutionId: principal.institutionId,
            id: conn.id,
            refreshLeaseOwner: leaseOwner,
          },
          data: {
            refreshLeaseOwner: null,
            refreshLeaseExpiresAt: null,
          },
        }).catch(() => undefined)
        throw err
      }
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
  options: {
    search?: string
    language?: string
    sort?: 'updated' | 'name'
    filter?: 'all' | 'available' | 'imported' | 'archived'
    page?: number
    pageSize?: number
  } = {},
) {
  if (!isUserEligibleForGitHubRollout(principal)) {
    throw new ClientError('GitHub integration is not available for this account.', 403)
  }
  const cfg = getGitHubOAuthConfig()
  const { accessToken, githubUserId } = await getValidGitHubAccessToken(principal)
  const repoCacheKey = `${principal.institutionId}:${principal.userId}:${githubUserId.toString()}`
  const cachedList = repoListCache.get(repoCacheKey)
  let rawRepos: GitHubRepoRecord[]
  let hasMore: boolean
  if (cachedList && Date.now() - cachedList.ts < REPO_LIST_CACHE_TTL_MS) {
    rawRepos = cachedList.repos
    hasMore = cachedList.hasMore
  } else {
    const fetched = await fetchAllGitHubOwnedPublicRepos(
      cfg.apiBaseUrl,
      accessToken,
      githubUserId,
      10,
    )
    rawRepos = fetched.repos
    hasMore = fetched.hasMore
    if (repoListCache.size >= 50) {
      const oldest = repoListCache.keys().next().value
      if (oldest) repoListCache.delete(oldest)
    }
    repoListCache.set(repoCacheKey, { ts: Date.now(), repos: rawRepos, hasMore })
  }

  const hasUnlinkCol = await hasUnlinkedAtColumn()
  const existingSources = await prisma.gitHubProjectSource.findMany({
    where: {
      institutionId: principal.institutionId,
      ownerUserId: principal.userId,
      githubOwnerId: githubUserId,
      ...(hasUnlinkCol ? { unlinkedAt: null } : {}),
      OR: [{ studentProjectId: { not: null } }, { facultyProjectId: { not: null } }],
    },
    select: { githubRepoId: true, studentProjectId: true, facultyProjectId: true },
  })
  const importedSet = new Set(existingSources.map((s) => s.githubRepoId.toString()))

  const q = options.search?.trim().toLowerCase() ?? ''
  const lang = options.language?.trim().toLowerCase() ?? ''
  const filterMode = options.filter ?? 'all'

  const filtered = rawRepos.filter((r) => {
    const isImported = importedSet.has(r.id.toString())
    if (filterMode === 'available' && isImported) return false
    if (filterMode === 'imported' && !isImported) return false
    if (filterMode === 'archived' && !r.isArchived) return false
    if (q && !r.name.toLowerCase().includes(q) && !(r.description ?? '').toLowerCase().includes(q)) {
      return false
    }
    if (lang && (r.language ?? '').toLowerCase() !== lang) {
      return false
    }
    return true
  })

  if (options.sort === 'name') {
    filtered.sort((a, b) => a.name.localeCompare(b.name))
  } else {
    filtered.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
  }

  const pageSize = Math.min(50, Math.max(1, options.pageSize ?? 20))
  const page = Math.max(1, options.page ?? 1)
  const start = (page - 1) * pageSize
  const slice = filtered.slice(start, start + pageSize)

  return {
    total: filtered.length,
    hasMoreUpstream: hasMore,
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

export type GitHubImportSkipReasonCode =
  | 'ALREADY_IMPORTED'
  | 'PREVIOUSLY_UNLINKED'
  | 'REPOSITORY_UNAVAILABLE'
  | 'NOT_ELIGIBLE'
  | 'OWNERSHIP_CHANGED'
  | 'CONCURRENT_CHANGE'
  | 'VALIDATION_FAILED'
  | 'IMPORT_FAILED'

export interface GitHubImportSuccessItem {
  repoId: string
  repoName: string
  projectId: string
  visibilityState: 'PRIVATE_REVIEW' | 'PROFILE_VISIBLE'
  includeInResume: boolean
  isFeatured: boolean
  featuredDeclinedReason?: 'FEATURED_LIMIT_REACHED'
}

export interface GitHubImportSkippedItem {
  repoId: string
  repoName?: string
  reasonCode: GitHubImportSkipReasonCode
  reason: string
  suggestedAction?: 'VIEW_PROJECT' | 'RELINK_GITHUB' | 'RETRY'
  existingProjectId?: string
}

export interface GitHubImportSummary {
  importedCount: number
  skippedCount: number
  failedCount: number
  profileVisibleCount: number
  privateReviewCount: number
  resumeIncludedCount: number
  featuredCount: number
  featuredLimitReachedCount: number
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
      visibilityState?: 'PRIVATE_REVIEW' | 'PROFILE_VISIBLE'
      includeInResume?: boolean
      isFeatured?: boolean
      baselineDescription?: string | null
      baselineTechStack?: string[]
    }>
  },
) {
  if (!isUserEligibleForGitHubRollout(principal)) {
    throw new ClientError('GitHub integration is not available for this account.', 403)
  }
  if (input.repos.length === 0) {
    throw new ClientError('Select at least one repository to import.', 400)
  }

  const cfg = getGitHubOAuthConfig()
  const { accessToken, githubUserId } = await getValidGitHubAccessToken(principal)
  // A01: Validate each selected repository directly by ID — never restricted to first 100.
  const verifiedMap = new Map<string, GitHubRepoRecord>()
  for (const req of input.repos) {
    const found = await fetchGitHubRepositoryById(
      cfg.apiBaseUrl,
      accessToken,
      req.repoId,
      githubUserId,
    )
    if (found) verifiedMap.set(req.repoId, found)
  }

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

  const hasNewCols = await hasSprint708SyncColumns()
  const hasUnlinkCol = await hasUnlinkedAtColumn()
  const imported: string[] = []
  const importedItems: GitHubImportSuccessItem[] = []
  const skipped: GitHubImportSkippedItem[] = []

  for (const req of input.repos) {
    const repo = verifiedMap.get(req.repoId)
    if (!repo) {
      skipped.push({
        repoId: req.repoId,
        repoName: req.title?.trim() || undefined,
        reasonCode: 'NOT_ELIGIBLE',
        reason: 'GitHub could not return this repository or it is not eligible for import. Please try again later.',
        suggestedAction: 'RETRY',
      })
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
      select: {
        id: true,
        ownerUserId: true,
        studentProjectId: true,
        facultyProjectId: true,
        ...(hasUnlinkCol ? { unlinkedAt: true } : {}),
      },
    })
    const isIntentionallyUnlinked = hasUnlinkCol
      ? Boolean((existing as { unlinkedAt?: Date | null } | null)?.unlinkedAt)
      : false
    const hasExistingLocalProject =
      Boolean(existing) && (existing!.studentProjectId !== null || existing!.facultyProjectId !== null)
    if (hasExistingLocalProject) {
      const sameOwner = existing!.ownerUserId === principal.userId
      const ownedProjectId = sameOwner
        ? (input.target === 'STUDENT' ? existing!.studentProjectId : existing!.facultyProjectId) ?? undefined
        : undefined
      skipped.push({
        repoId: req.repoId,
        repoName: repo.name,
        reasonCode: isIntentionallyUnlinked ? 'PREVIOUSLY_UNLINKED' : 'ALREADY_IMPORTED',
        reason: isIntentionallyUnlinked
          ? 'This repository belongs to an existing project. Use Relink GitHub to reconnect it without creating a duplicate.'
          : 'This repository is already connected to an existing project.',
        suggestedAction: sameOwner
          ? isIntentionallyUnlinked
            ? 'RELINK_GITHUB'
            : 'VIEW_PROJECT'
          : undefined,
        existingProjectId: ownedProjectId,
      })
      continue
    }

    const title = (req.title?.trim() || readableProjectTitleFromRepoName(repo.name)).slice(0, 140)
    const description = (req.description ?? repo.description ?? null)?.slice(0, 1200) ?? null

    // Part C: Strictly respect user-reviewed technology selections (even if empty!).
    // Never silently re-add removed languages or force unrelated GitHub topics back in.
    const rawTechs =
      req.techStack !== undefined
        ? req.techStack
        : repo.language
          ? [repo.language]
          : []
    const seenTech = new Set<string>()
    const techStack: string[] = []
    for (const t of rawTechs) {
      const cleaned = t.trim().slice(0, 40)
      if (!cleaned) continue
      const key = cleaned.toLowerCase()
      if (!seenTech.has(key)) {
        seenTech.add(key)
        techStack.push(cleaned)
      }
      if (techStack.length >= 12) break
    }

    // Part G: Normalize visibility, resume/CV inclusion, and featured flags consistently.
    // PRIVATE_REVIEW can NEVER be featured or included in Resume / Academic CV.
    const parsedVisibility = req.visibilityState
      ? parseGitHubProjectVisibility(req.visibilityState)
      : 'PRIVATE_REVIEW'
    const normalizedVis = normalizeVisibilitySelection({
      visibilityState: parsedVisibility,
      includeInResume: Boolean(req.includeInResume),
      isFeatured: Boolean(req.isFeatured),
    })

    const txResult = await prisma.$transaction(async (tx): Promise<
      | { ok: false; reasonCode: GitHubImportSkipReasonCode; reason: string; suggestedAction?: 'VIEW_PROJECT' | 'RELINK_GITHUB' | 'RETRY' }
      | { ok: true; projectId: string; isFeatured: boolean; featuredDeclinedReason?: 'FEATURED_LIMIT_REACHED' }
    > => {
      // Recheck source state under FOR UPDATE row lock to prevent concurrent import/relink duplicates
      // or stripping privacy from an existing local project.
      if (existing) {
        const locked = await tx.$queryRaw<
          Array<{ studentProjectId: string | null; facultyProjectId: string | null }>
        >`
          SELECT "studentProjectId", "facultyProjectId"
          FROM "GitHubProjectSource"
          WHERE "institution_id" = ${principal.institutionId}
            AND "id" = ${existing.id}
          FOR UPDATE
        `
        const row = locked[0]
        if (row && (row.studentProjectId !== null || row.facultyProjectId !== null)) {
          return {
            ok: false,
            reasonCode: 'CONCURRENT_CHANGE',
            reason: 'This repository was updated in another session. Use Relink GitHub on the existing project if needed.',
            suggestedAction: 'RELINK_GITHUB',
          }
        }
      }

      // Deterministic owner-level advisory lock prevents concurrent featured count races.
      let isFeatured = false
      let featuredDeclinedReason: 'FEATURED_LIMIT_REACHED' | undefined
      if (normalizedVis.isFeatured) {
        const lockKey = `attainly:featured:${principal.institutionId}:${principal.userId}`
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`
        const activeFeatured = await tx.gitHubProjectSource.count({
          where: {
            institutionId: principal.institutionId,
            ownerUserId: principal.userId,
            isFeatured: true,
            OR: [{ studentProjectId: { not: null } }, { facultyProjectId: { not: null } }],
          },
        })
        if (activeFeatured < MAX_FEATURED_PROJECTS) {
          isFeatured = true
        } else {
          featuredDeclinedReason = 'FEATURED_LIMIT_REACHED'
        }
      }

      const now = new Date()
      // Respect explicitly cleared homepage URLs (req.homepage === null must NOT fall back to repo.homepage).
      const resolvedLiveDemoUrl =
        req.homepage !== undefined ? sanitizeHomepageUrl(req.homepage) : repo.homepage
      // G02: Persist original GitHub extraction baseline separately from user-edited values
      // so unchanged remote content never triggers false update suggestions.
      const baselineDesc =
        req.baselineDescription !== undefined ? req.baselineDescription : description
      const baselineTech =
        req.baselineTechStack !== undefined ? req.baselineTechStack : techStack
      const syncInitFields = hasNewCols
        ? {
            liveDemoUrl: resolvedLiveDemoUrl,
            previousSyncedDescription: baselineDesc,
            previousSyncedTechStack: baselineTech,
            removedTechSuggestions: [] as string[],
            lastCheckedAt: now,
            lastSyncedAt: now,
            ...(hasUnlinkCol ? { unlinkedAt: null } : {}),
          }
        : { lastSyncedAt: now, ...(hasUnlinkCol ? { unlinkedAt: null } : {}) }

      let createdProjectId: string
      if (input.target === 'STUDENT') {
        const created = await tx.studentProject.create({
          data: {
            institutionId: principal.institutionId,
            studentProfileId: profileId,
            title,
            description,
            techStack,
            repositoryUrl: repo.htmlUrl,
            // G05: Do not misclassify external live demo URLs as uploaded institutional evidence documents.
            evidenceUrl: null,
          },
          select: { id: true },
        })
        createdProjectId = created.id
        if (existing) {
          // B01/F01/F03: Restore/relink cleanly with explicit select (safe on 16- & 17-migration DBs).
          await tx.gitHubProjectSource.update({
            where: { institutionId_id: { institutionId: principal.institutionId, id: existing.id } },
            data: {
              ownerUserId: principal.userId,
              repoName: repo.name,
              canonicalUrl: repo.htmlUrl,
              studentProjectId: created.id,
              facultyProjectId: null,
              visibilityState: normalizedVis.visibilityState,
              includeInResume: normalizedVis.includeInResume,
              isFeatured,
              availabilityState: repo.isArchived ? 'ARCHIVED' : 'AVAILABLE',
              ownershipVerifiedAt: now,
              ...syncInitFields,
            },
            select: { id: true },
          })
        } else {
          await tx.gitHubProjectSource.create({
            data: {
              institutionId: principal.institutionId,
              ownerUserId: principal.userId,
              githubOwnerId: githubUserId,
              githubRepoId: repo.id,
              repoName: repo.name,
              canonicalUrl: repo.htmlUrl,
              studentProjectId: created.id,
              visibilityState: normalizedVis.visibilityState,
              includeInResume: normalizedVis.includeInResume,
              isFeatured,
              availabilityState: repo.isArchived ? 'ARCHIVED' : 'AVAILABLE',
              ownershipVerifiedAt: now,
              ...syncInitFields,
            },
            select: { id: true },
          })
        }
      } else {
        const created = await tx.facultyProject.create({
          data: {
            institutionId: principal.institutionId,
            facultyProfileId: profileId,
            title,
            description,
            techStack,
            repositoryUrl: repo.htmlUrl,
            // G05: Do not misclassify external live demo URLs as uploaded institutional evidence documents.
            evidenceUrl: null,
          },
          select: { id: true },
        })
        createdProjectId = created.id
        if (existing) {
          await tx.gitHubProjectSource.update({
            where: { institutionId_id: { institutionId: principal.institutionId, id: existing.id } },
            data: {
              ownerUserId: principal.userId,
              repoName: repo.name,
              canonicalUrl: repo.htmlUrl,
              studentProjectId: null,
              facultyProjectId: created.id,
              visibilityState: normalizedVis.visibilityState,
              includeInResume: normalizedVis.includeInResume,
              isFeatured,
              availabilityState: repo.isArchived ? 'ARCHIVED' : 'AVAILABLE',
              ownershipVerifiedAt: now,
              ...syncInitFields,
            },
            select: { id: true },
          })
        } else {
          await tx.gitHubProjectSource.create({
            data: {
              institutionId: principal.institutionId,
              ownerUserId: principal.userId,
              githubOwnerId: githubUserId,
              githubRepoId: repo.id,
              repoName: repo.name,
              canonicalUrl: repo.htmlUrl,
              facultyProjectId: created.id,
              visibilityState: normalizedVis.visibilityState,
              includeInResume: normalizedVis.includeInResume,
              isFeatured,
              availabilityState: repo.isArchived ? 'ARCHIVED' : 'AVAILABLE',
              ownershipVerifiedAt: now,
              ...syncInitFields,
            },
            select: { id: true },
          })
        }
      }
      return { ok: true, projectId: createdProjectId, isFeatured, featuredDeclinedReason }
    })
    if (!txResult.ok) {
      skipped.push({
        repoId: req.repoId,
        repoName: repo.name,
        reasonCode: txResult.reasonCode,
        reason: txResult.reason,
        suggestedAction: txResult.suggestedAction,
      })
      continue
    }
    imported.push(repo.name)
    importedItems.push({
      repoId: req.repoId,
      repoName: repo.name,
      projectId: txResult.projectId,
      visibilityState: normalizedVis.visibilityState,
      includeInResume: normalizedVis.includeInResume,
      isFeatured: txResult.isFeatured,
      ...(txResult.featuredDeclinedReason ? { featuredDeclinedReason: txResult.featuredDeclinedReason } : {}),
    })
    logOperationalEvent('info', 'github.project_imported', {
      target: input.target,
      repoId: repo.id.toString(),
    })
  }

  const summary: GitHubImportSummary = {
    importedCount: importedItems.length,
    skippedCount: skipped.filter((s) => s.reasonCode !== 'IMPORT_FAILED').length,
    failedCount: skipped.filter((s) => s.reasonCode === 'IMPORT_FAILED').length,
    profileVisibleCount: importedItems.filter((i) => i.visibilityState === 'PROFILE_VISIBLE').length,
    privateReviewCount: importedItems.filter((i) => i.visibilityState === 'PRIVATE_REVIEW').length,
    resumeIncludedCount: importedItems.filter((i) => i.includeInResume).length,
    featuredCount: importedItems.filter((i) => i.isFeatured).length,
    featuredLimitReachedCount: importedItems.filter((i) => i.featuredDeclinedReason === 'FEATURED_LIMIT_REACHED').length,
  }

  return { imported, skipped, importedItems, summary }
}

export async function getOrRefreshContributionCalendar(
  principal: AuthenticatedPrincipal,
  forceRefresh = false,
): Promise<{
  enabled: boolean
  calendar: GitHubContributionCalendar | null
  fetchedAt: string | null
  stale: boolean
  refreshed: boolean
}> {
  if (!isGitHubContributionsEnabled() || !isUserEligibleForGitHubRollout(principal)) {
    return { enabled: false, calendar: null, fetchedAt: null, stale: false, refreshed: false }
  }
  const conn = await prisma.gitHubConnection.findUnique({
    where: { institutionId_userId: { institutionId: principal.institutionId, userId: principal.userId } },
    select: { state: true, githubUserId: true, githubLogin: true, showContributionGraph: true },
  })
  if (!conn || conn.state !== 'CONNECTED' || !conn.showContributionGraph) {
    return { enabled: false, calendar: null, fetchedAt: null, stale: false, refreshed: false }
  }

  const cached = await prisma.gitHubContributionCache.findUnique({
    where: { institutionId_userId: { institutionId: principal.institutionId, userId: principal.userId } },
  })
  // B04: Never reuse cache belonging to a previously connected GitHub identity.
  const matchingCache = cached && cached.githubUserId === conn.githubUserId ? cached : null
  if (!forceRefresh && matchingCache && matchingCache.expiresAt.getTime() > Date.now()) {
    return {
      enabled: true,
      calendar: matchingCache.calendarJson as unknown as GitHubContributionCalendar,
      fetchedAt: matchingCache.fetchedAt.toISOString(),
      stale: false,
      refreshed: false,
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
    // B04: Re-verify connection identity, state & graph preference BEFORE writing cache.
    const stillValid = await prisma.gitHubConnection.findUnique({
      where: { institutionId_userId: { institutionId: principal.institutionId, userId: principal.userId } },
      select: { state: true, githubUserId: true, showContributionGraph: true },
    })
    if (
      !stillValid ||
      stillValid.state !== 'CONNECTED' ||
      stillValid.githubUserId !== conn.githubUserId ||
      !stillValid.showContributionGraph
    ) {
      return { enabled: false, calendar: null, fetchedAt: null, stale: false, refreshed: false }
    }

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
    return { enabled: true, calendar, fetchedAt: now.toISOString(), stale: false, refreshed: true }
  } catch {
    if (matchingCache) {
      return {
        enabled: true,
        calendar: matchingCache.calendarJson as unknown as GitHubContributionCalendar,
        fetchedAt: matchingCache.fetchedAt.toISOString(),
        stale: true,
        refreshed: false,
      }
    }
    return { enabled: true, calendar: null, fetchedAt: null, stale: false, refreshed: false }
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
  if (!isUserEligibleForGitHubRollout(principal)) {
    throw new ClientError('GitHub integration is not available for this account.', 403)
  }
  // Part A: When contributions feature flag is disabled, reject enabling the graph
  // while continuing to allow privacy-preserving deactivation.
  const tryingToEnableGraph =
    prefs.showContributionGraph === true ||
    prefs.showContributionTotal === true ||
    prefs.showActiveDays === true
  if (!isGitHubContributionsEnabled() && tryingToEnableGraph) {
    throw new ClientError('GitHub contribution display is currently disabled.', 403)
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
  // A02: Invalidate contribution cache when graph display is disabled.
  if (prefs.showContributionGraph === false) {
    await prisma.gitHubContributionCache.deleteMany({
      where: { institutionId: principal.institutionId, userId: principal.userId },
    })
  }
  logOperationalEvent('info', 'github.preferences_updated', {})
  return getGitHubConnectionSummary(principal)
}

/**
 * Part B: Centralized server-side resume/CV project visibility filter.
 * Always enforces PRIVATE_REVIEW / includeInResume=false exclusions whenever the
 * GitHubProjectSource table exists — even when ATTAINLY_GITHUB_ENABLED=false,
 * rollout is disabled, user is removed from allowlist, account is disconnected,
 * or GitHub credentials expire.
 * Pre-migration databases are handled via explicit to_regclass schema readiness check
 * without broad catch-all exception handlers.
 * Legacy manual projects (those without a GitHubProjectSource row) are always preserved.
 */
async function hasGitHubProjectSourceTable(): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ present: boolean }>>`
    SELECT to_regclass('public."GitHubProjectSource"') IS NOT NULL AS "present"
  `
  return Boolean(rows[0]?.present)
}

export async function filterProjectsForResume<T extends { id: string }>(
  principal: AuthenticatedPrincipal,
  target: 'STUDENT' | 'FACULTY',
  projects: T[],
): Promise<T[]> {
  if (projects.length === 0) return projects
  const tablePresent = await hasGitHubProjectSourceTable()
  if (!tablePresent) return projects

  const ids = projects.map((p) => p.id)
  const sources = await prisma.gitHubProjectSource.findMany({
    where: {
      institutionId: principal.institutionId,
      ...(target === 'STUDENT'
        ? { studentProjectId: { in: ids } }
        : { facultyProjectId: { in: ids } }),
    },
    select: {
      studentProjectId: true,
      facultyProjectId: true,
      visibilityState: true,
      includeInResume: true,
    },
  })
  const excludedIds = new Set(
    sources
      .filter((s) => !s.includeInResume || s.visibilityState === 'PRIVATE_REVIEW')
      .map((s) => (target === 'STUDENT' ? s.studentProjectId : s.facultyProjectId))
      .filter((id): id is string => Boolean(id)),
  )
  return projects.filter((p) => !excludedIds.has(p.id))
}

/**
 * Disconnects the user's GitHub connection cleanly:
 * - Removes encrypted access & refresh tokens immediately.
 * - Clears contribution cache.
 * - Preserves all previously imported StudentProject / FacultyProject records.
 */
export async function disconnectGitHubAccount(principal: AuthenticatedPrincipal) {
  if (!canUserDisconnectGitHub(principal)) {
    throw new ClientError('GitHub integration is currently disabled.', 403)
  }
  const prefix = `${principal.institutionId}:${principal.userId}:`
  for (const key of repoListCache.keys()) {
    if (key.startsWith(prefix)) repoListCache.delete(key)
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
        refreshLeaseOwner: null,
        refreshLeaseExpiresAt: null,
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
