export interface GitHubUserProfile {
  id: bigint
  login: string
  htmlUrl: string
  avatarUrl: string | null
}

export interface GitHubRepoRecord {
  id: bigint
  ownerId: bigint
  name: string
  fullName: string
  description: string | null
  htmlUrl: string
  homepage: string | null
  language: string | null
  topics: string[]
  isPrivate: boolean
  isFork: boolean
  isMirror: boolean
  isArchived: boolean
  size: number
  updatedAt: string
}

export interface EligibleRepoEvaluation {
  eligible: boolean
  reason?: string
}

export function sanitizeHomepageUrl(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    const u = new URL(trimmed)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
    return u.toString()
  } catch {
    return null
  }
}

export function evaluateRepositoryEligibility(
  repo: GitHubRepoRecord,
  connectedGitHubUserId: bigint,
): EligibleRepoEvaluation {
  if (repo.ownerId !== connectedGitHubUserId) {
    return { eligible: false, reason: 'OWNER_MISMATCH' }
  }
  if (repo.isPrivate) {
    return { eligible: false, reason: 'PRIVATE' }
  }
  if (repo.isFork) {
    return { eligible: false, reason: 'FORK' }
  }
  if (repo.isMirror) {
    return { eligible: false, reason: 'MIRROR' }
  }
  if (repo.size === 0) {
    return { eligible: false, reason: 'EMPTY' }
  }
  return { eligible: true }
}

export interface GitHubTokenExchangeResult {
  accessToken: string
  accessTokenExpiresAt: Date | null
  refreshToken: string | null
  refreshTokenExpiresAt: Date | null
}

export interface GitHubContributionDay {
  date: string
  count: number
  level: 0 | 1 | 2 | 3 | 4
}

export interface GitHubContributionCalendar {
  totalContributions: number
  activeDays: number
  days: GitHubContributionDay[]
}

const REQUEST_TIMEOUT_MS = 10_000

function parseSafeBigInt(value: unknown): bigint {
  if (typeof value === 'bigint') return value
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return BigInt(value)
  if (typeof value === 'string' && /^\d+$/.test(value)) return BigInt(value)
  throw new Error('Invalid GitHub numeric identifier.')
}

function mapContributionLevel(count: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0) return 0
  if (count <= 2) return 1
  if (count <= 5) return 2
  if (count <= 9) return 3
  return 4
}

export function buildCanonicalGitHubUrl(login: string, repoName: string): string {
  const safeLogin = encodeURIComponent(login.trim())
  const safeRepo = encodeURIComponent(repoName.trim())
  return `https://github.com/${safeLogin}/${safeRepo}`
}

export function readableProjectTitleFromRepoName(repoName: string): string {
  return repoName
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
}

export async function exchangeGitHubAuthorizationCode(input: {
  oauthBaseUrl: string
  clientId: string
  clientSecret: string
  code: string
  redirectUri: string
  codeVerifier: string
}): Promise<GitHubTokenExchangeResult> {
  const res = await fetch(`${input.oauthBaseUrl}/login/oauth/access_token`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      client_id: input.clientId,
      client_secret: input.clientSecret,
      code: input.code,
      redirect_uri: input.redirectUri,
      code_verifier: input.codeVerifier,
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (!res.ok) {
    throw new Error(`GitHub token exchange failed (${res.status}).`)
  }
  const json = (await res.json()) as {
    access_token?: string
    expires_in?: number
    refresh_token?: string
    refresh_token_expires_in?: number
    error?: string
  }
  if (json.error || !json.access_token) {
    throw new Error('GitHub authorization code exchange was rejected.')
  }
  const nowMs = Date.now()
  return {
    accessToken: json.access_token,
    accessTokenExpiresAt:
      typeof json.expires_in === 'number' && json.expires_in > 0
        ? new Date(nowMs + json.expires_in * 1000)
        : null,
    refreshToken: json.refresh_token ?? null,
    refreshTokenExpiresAt:
      typeof json.refresh_token_expires_in === 'number' && json.refresh_token_expires_in > 0
        ? new Date(nowMs + json.refresh_token_expires_in * 1000)
        : null,
  }
}

export async function refreshGitHubAccessToken(input: {
  oauthBaseUrl: string
  clientId: string
  clientSecret: string
  refreshToken: string
}): Promise<GitHubTokenExchangeResult> {
  const res = await fetch(`${input.oauthBaseUrl}/login/oauth/access_token`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      client_id: input.clientId,
      client_secret: input.clientSecret,
      grant_type: 'refresh_token',
      refresh_token: input.refreshToken,
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (!res.ok) {
    throw new Error(`GitHub token refresh failed (${res.status}).`)
  }
  const json = (await res.json()) as {
    access_token?: string
    expires_in?: number
    refresh_token?: string
    refresh_token_expires_in?: number
    error?: string
  }
  if (json.error || !json.access_token) {
    throw new Error('GitHub refresh token is invalid or expired.')
  }
  const nowMs = Date.now()
  return {
    accessToken: json.access_token,
    accessTokenExpiresAt:
      typeof json.expires_in === 'number' && json.expires_in > 0
        ? new Date(nowMs + json.expires_in * 1000)
        : null,
    refreshToken: json.refresh_token ?? null,
    refreshTokenExpiresAt:
      typeof json.refresh_token_expires_in === 'number' && json.refresh_token_expires_in > 0
        ? new Date(nowMs + json.refresh_token_expires_in * 1000)
        : null,
  }
}

export async function fetchGitHubUser(apiBaseUrl: string, accessToken: string): Promise<GitHubUserProfile> {
  const res = await fetch(`${apiBaseUrl}/user`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (!res.ok) {
    throw new Error(`GitHub user profile request failed (${res.status}).`)
  }
  const raw = (await res.json()) as {
    id: unknown
    login: string
    html_url: string
    avatar_url?: string | null
  }
  return {
    id: parseSafeBigInt(raw.id),
    login: raw.login,
    htmlUrl: raw.html_url,
    avatarUrl: sanitizeHomepageUrl(raw.avatar_url ?? null),
  }
}

export async function fetchGitHubOwnedPublicRepos(
  apiBaseUrl: string,
  accessToken: string,
  connectedGitHubUserId: bigint,
  page = 1,
  perPage = 100,
): Promise<GitHubRepoRecord[]> {
  const clampedPerPage = Math.min(100, Math.max(1, perPage))
  const clampedPage = Math.max(1, page)
  const url = `${apiBaseUrl}/user/repos?affiliation=owner&visibility=public&sort=updated&per_page=${clampedPerPage}&page=${clampedPage}`
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (!res.ok) {
    throw new Error(`GitHub repositories request failed (${res.status}).`)
  }
  const rawList = (await res.json()) as Array<{
    id: unknown
    owner?: { id?: unknown }
    name: string
    full_name: string
    description?: string | null
    html_url: string
    homepage?: string | null
    language?: string | null
    topics?: string[]
    private?: boolean
    fork?: boolean
    mirror_url?: string | null
    archived?: boolean
    size?: number
    updated_at: string
  }>

  const repos: GitHubRepoRecord[] = []
  for (const r of rawList) {
    const ownerId = r.owner?.id ? parseSafeBigInt(r.owner.id) : BigInt(0)
    const record: GitHubRepoRecord = {
      id: parseSafeBigInt(r.id),
      ownerId,
      name: r.name,
      fullName: r.full_name,
      description: r.description ?? null,
      htmlUrl: r.html_url,
      homepage: sanitizeHomepageUrl(r.homepage ?? null),
      language: r.language ?? null,
      topics: Array.isArray(r.topics) ? r.topics.slice(0, 12) : [],
      isPrivate: Boolean(r.private),
      isFork: Boolean(r.fork),
      isMirror: Boolean(r.mirror_url),
      isArchived: Boolean(r.archived),
      size: typeof r.size === 'number' ? r.size : 0,
      updatedAt: r.updated_at,
    }
    if (evaluateRepositoryEligibility(record, connectedGitHubUserId).eligible) {
      repos.push(record)
    }
  }
  return repos
}

/**
 * Bounded multi-page discovery across all owned public repositories (up to maxPages * 100).
 * Stops early as soon as a page returns fewer than 100 raw items.
 */
export async function fetchAllGitHubOwnedPublicRepos(
  apiBaseUrl: string,
  accessToken: string,
  connectedGitHubUserId: bigint,
  maxPages = 10,
): Promise<{ repos: GitHubRepoRecord[]; hasMore: boolean }> {
  const all: GitHubRepoRecord[] = []
  let hasMore = false
  for (let page = 1; page <= maxPages; page++) {
    const url = `${apiBaseUrl}/user/repos?affiliation=owner&visibility=public&sort=updated&per_page=100&page=${page}`
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!res.ok) {
      throw new Error(`GitHub repositories request failed (${res.status}).`)
    }
    const rawList = (await res.json()) as Array<{
      id: unknown
      owner?: { id?: unknown }
      name: string
      full_name: string
      description?: string | null
      html_url: string
      homepage?: string | null
      language?: string | null
      topics?: string[]
      private?: boolean
      fork?: boolean
      mirror_url?: string | null
      archived?: boolean
      size?: number
      updated_at: string
    }>
    for (const r of rawList) {
      const ownerId = r.owner?.id ? parseSafeBigInt(r.owner.id) : BigInt(0)
      const record: GitHubRepoRecord = {
        id: parseSafeBigInt(r.id),
        ownerId,
        name: r.name,
        fullName: r.full_name,
        description: r.description ?? null,
        htmlUrl: r.html_url,
        homepage: sanitizeHomepageUrl(r.homepage ?? null),
        language: r.language ?? null,
        topics: Array.isArray(r.topics) ? r.topics.slice(0, 12) : [],
        isPrivate: Boolean(r.private),
        isFork: Boolean(r.fork),
        isMirror: Boolean(r.mirror_url),
        isArchived: Boolean(r.archived),
        size: typeof r.size === 'number' ? r.size : 0,
        updatedAt: r.updated_at,
      }
      if (evaluateRepositoryEligibility(record, connectedGitHubUserId).eligible) {
        all.push(record)
      }
    }
    if (rawList.length < 100) {
      hasMore = false
      break
    }
    hasMore = page === maxPages
  }
  return { repos: all, hasMore }
}

/**
 * Authoritatively retrieves and validates a single repository by its immutable numeric ID.
 * Ensures import validation is never restricted to the first 100 repositories.
 */
export async function fetchGitHubRepositoryById(
  apiBaseUrl: string,
  accessToken: string,
  repoId: string,
  connectedGitHubUserId: bigint,
): Promise<GitHubRepoRecord | null> {
  if (!/^\d+$/.test(repoId)) return null
  const res = await fetch(`${apiBaseUrl}/repositories/${repoId}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (res.status === 404) return null
  if (!res.ok) {
    throw new Error(`GitHub repository lookup failed (${res.status}).`)
  }
  const r = (await res.json()) as {
    id: unknown
    owner?: { id?: unknown }
    name: string
    full_name: string
    description?: string | null
    html_url: string
    homepage?: string | null
    language?: string | null
    topics?: string[]
    private?: boolean
    fork?: boolean
    mirror_url?: string | null
    archived?: boolean
    size?: number
    updated_at: string
  }
  const record: GitHubRepoRecord = {
    id: parseSafeBigInt(r.id),
    ownerId: r.owner?.id ? parseSafeBigInt(r.owner.id) : BigInt(0),
    name: r.name,
    fullName: r.full_name,
    description: r.description ?? null,
    htmlUrl: r.html_url,
    homepage: sanitizeHomepageUrl(r.homepage ?? null),
    language: r.language ?? null,
    topics: Array.isArray(r.topics) ? r.topics.slice(0, 12) : [],
    isPrivate: Boolean(r.private),
    isFork: Boolean(r.fork),
    isMirror: Boolean(r.mirror_url),
    isArchived: Boolean(r.archived),
    size: typeof r.size === 'number' ? r.size : 0,
    updatedAt: r.updated_at,
  }
  return evaluateRepositoryEligibility(record, connectedGitHubUserId).eligible ? record : null
}

export async function fetchGitHubContributionCalendar(
  apiBaseUrl: string,
  accessToken: string,
  login: string,
): Promise<GitHubContributionCalendar> {
  const query = `query($login: String!) {
    user(login: $login) {
      contributionsCollection {
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays {
              date
              contributionCount
            }
          }
        }
      }
    }
  }`
  const res = await fetch(`${apiBaseUrl}/graphql`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query, variables: { login } }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (!res.ok) {
    throw new Error(`GitHub GraphQL contribution request failed (${res.status}).`)
  }
  const json = (await res.json()) as {
    data?: {
      user?: {
        contributionsCollection?: {
          contributionCalendar?: {
            totalContributions: number
            weeks: Array<{
              contributionDays: Array<{ date: string; contributionCount: number }>
            }>
          }
        }
      }
    }
  }
  const cal = json.data?.user?.contributionsCollection?.contributionCalendar
  if (!cal) {
    throw new Error('GitHub contribution calendar was unavailable.')
  }
  const days: GitHubContributionDay[] = []
  let activeDays = 0
  for (const w of cal.weeks) {
    for (const d of w.contributionDays) {
      if (d.contributionCount > 0) activeDays++
      days.push({
        date: d.date,
        count: d.contributionCount,
        level: mapContributionLevel(d.contributionCount),
      })
    }
  }
  return {
    totalContributions: cal.totalContributions,
    activeDays,
    days,
  }
}
