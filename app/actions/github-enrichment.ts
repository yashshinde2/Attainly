'use server'

import { revalidatePath } from 'next/cache'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { prisma } from '@/lib/server/db'
import {
  getGitHubOAuthConfig,
  isUserEligibleForGitHubRollout,
} from '@/lib/server/github/config'
import { fetchGitHubRepositoryById } from '@/lib/server/github/client'
import {
  compareProjectField,
  extractGitHubRepositoryDetails,
  type FieldComparison,
  type RepositoryExtractionResult,
} from '@/lib/server/github/extractor'
import { getValidGitHubAccessToken } from '@/lib/server/github/service'
import {
  applyProjectUpdatesService,
  computeProjectSyncVersion,
  hasSprint708SyncColumns,
  hasUnlinkedAtColumn,
  linkManualProjectToGitHubService,
  unlinkGitHubProjectSourceService,
  type ApplyProjectUpdatesInput,
} from '@/lib/server/github/sync-service'

export interface AnalyzeRepoResponse {
  ok: boolean
  error?: string
  extraction?: RepositoryExtractionResult
}

export async function analyzeSelectedGitHubRepo(repoId: string): Promise<AnalyzeRepoResponse> {
  try {
    if (!/^\d+$/.test(repoId.trim())) {
      return { ok: false, error: 'Invalid GitHub repository identifier.' }
    }
    const principal = await getCurrentPrincipal()
    if (!isUserEligibleForGitHubRollout(principal)) {
      return { ok: false, error: 'GitHub integration is not available for this account.' }
    }

    const cfg = getGitHubOAuthConfig()
    const { accessToken, githubUserId } = await getValidGitHubAccessToken(principal)
    const repo = await fetchGitHubRepositoryById(
      cfg.apiBaseUrl,
      accessToken,
      repoId.trim(),
      githubUserId,
    )
    if (!repo) {
      return {
        ok: false,
        error: 'Repository is not eligible (must be public, personally owned, non-fork, non-empty).',
      }
    }

    const extraction = await extractGitHubRepositoryDetails({
      apiBaseUrl: cfg.apiBaseUrl,
      accessToken,
      repo,
    })
    return { ok: true, extraction }
  } catch {
    return {
      ok: false,
      error: 'Unable to analyze repository right now. You can retry or enter details manually.',
    }
  }
}

export interface RefreshImportedProjectResult {
  ok: boolean
  error?: string
  availabilityState?: string
  repoName?: string
  syncVersion?: string
  currentDescription?: string | null
  currentTechStack?: string[]
  previousSyncedDescription?: string | null
  previousSyncedTechStack?: string[]
  removedTechSuggestions?: string[]
  descriptionDiff?: FieldComparison<string | null>
  suggestedTechs?: string[]
  features?: string[]
  liveDemoUrl?: string | null
  contentFingerprint?: string
  lastCheckedAt?: string | null
  lastSyncedAt?: string | null
  warnings?: string[]
}

/**
 * Refresh an existing imported student or faculty project using immutable githubRepoId.
 * Uses real persisted previousSyncedDescription / previousSyncedTechStack when Sprint 7.0.8
 * columns are present; safely falls back on the 16-migration schema.
 * Updates lastCheckedAt without falsely advancing lastSyncedAt.
 */
export async function refreshImportedGitHubProject(
  sourceId: string,
): Promise<RefreshImportedProjectResult> {
  try {
    const cleanSourceId = sourceId?.trim()
    if (!cleanSourceId) return { ok: false, error: 'Linked project source ID is required.' }
    const principal = await getCurrentPrincipal()
    if (!isUserEligibleForGitHubRollout(principal)) {
      return { ok: false, error: 'GitHub integration is not available for this account.' }
    }

    const hasNewCols = await hasSprint708SyncColumns()
    const hasUnlinkCol = await hasUnlinkedAtColumn()
    const baseSrc = await prisma.gitHubProjectSource.findUnique({
      where: { institutionId_id: { institutionId: principal.institutionId, id: cleanSourceId } },
      select: {
        id: true,
        ownerUserId: true,
        githubOwnerId: true,
        githubRepoId: true,
        repoName: true,
        studentProjectId: true,
        facultyProjectId: true,
        availabilityState: true,
        lastSyncedAt: true,
        updatedAt: true,
        ...(hasUnlinkCol ? { unlinkedAt: true } : {}),
        ...(hasNewCols
          ? {
              previousSyncedDescription: true,
              previousSyncedTechStack: true,
              removedTechSuggestions: true,
            }
          : {}),
      },
    })
    if (!baseSrc || baseSrc.ownerUserId !== principal.userId) {
      return { ok: false, error: 'Linked GitHub project not found.' }
    }
    // Fix 1: Block intentionally unlinked sources (unlinkedAt !== null), while allowing
    // temporarily unavailable sources (availabilityState === 'UNAVAILABLE', unlinkedAt === null) to recover!
    const isUnlinked = hasUnlinkCol
      ? Boolean((baseSrc as { unlinkedAt?: Date | null }).unlinkedAt)
      : baseSrc.availabilityState === 'UNAVAILABLE'
    if (isUnlinked) {
      return {
        ok: false,
        availabilityState: 'UNAVAILABLE',
        error: 'This repository is unlinked. Relink it explicitly to resume synchronization.',
      }
    }

    const cfg = getGitHubOAuthConfig()
    const { accessToken, githubUserId } = await getValidGitHubAccessToken(principal)
    if (githubUserId !== baseSrc.githubOwnerId) {
      return { ok: false, error: 'Connected GitHub account does not match project owner.' }
    }

    const now = new Date()
    const repo = await fetchGitHubRepositoryById(
      cfg.apiBaseUrl,
      accessToken,
      baseSrc.githubRepoId.toString(),
      githubUserId,
    )
    if (!repo) {
      await prisma.gitHubProjectSource.updateMany({
        where: { institutionId: principal.institutionId, id: baseSrc.id, ownerUserId: principal.userId },
        data: {
          availabilityState: 'UNAVAILABLE',
          ...(hasNewCols ? { lastCheckedAt: now } : {}),
        },
      })
      revalidatePath('/student/projects')
      revalidatePath('/faculty/projects')
      return {
        ok: true,
        availabilityState: 'UNAVAILABLE',
        lastCheckedAt: now.toISOString(),
        warnings: [
          'Repository is no longer publicly accessible or owned by your connected account. Your Attainly project has been preserved.',
        ],
      }
    }

    const extraction = await extractGitHubRepositoryDetails({
      apiBaseUrl: cfg.apiBaseUrl,
      accessToken,
      repo,
    })

    const currentProject = baseSrc.studentProjectId
      ? await prisma.studentProject.findUnique({
          where: { institutionId_id: { institutionId: principal.institutionId, id: baseSrc.studentProjectId } },
          select: { title: true, description: true, techStack: true },
        })
      : baseSrc.facultyProjectId
        ? await prisma.facultyProject.findUnique({
            where: { institutionId_id: { institutionId: principal.institutionId, id: baseSrc.facultyProjectId } },
            select: { title: true, description: true, techStack: true },
          })
        : null

    if (!currentProject) {
      return { ok: false, error: 'Linked project record no longer exists.' }
    }

    const availabilityState = repo.isArchived ? 'ARCHIVED' : 'AVAILABLE'
    const updatedSrc = await prisma.gitHubProjectSource.update({
      where: { institutionId_id: { institutionId: principal.institutionId, id: baseSrc.id } },
      data: {
        repoName: repo.name,
        canonicalUrl: repo.htmlUrl,
        availabilityState,
        ownershipVerifiedAt: now,
        ...(hasNewCols ? { lastCheckedAt: now } : {}),
      },
      select: { updatedAt: true },
    })

    const prevDesc = hasNewCols
      ? ((baseSrc as { previousSyncedDescription?: string | null }).previousSyncedDescription ?? null)
      : null
    const prevTech = hasNewCols
      ? ((baseSrc as { previousSyncedTechStack?: string[] }).previousSyncedTechStack ?? [])
      : []
    const removedTech = hasNewCols
      ? ((baseSrc as { removedTechSuggestions?: string[] }).removedTechSuggestions ?? [])
      : []

    const syncVersion = computeProjectSyncVersion({
      sourceUpdatedAt: updatedSrc.updatedAt,
      title: currentProject.title,
      description: currentProject.description,
      techStack: currentProject.techStack,
    })

    revalidatePath('/student/projects')
    revalidatePath('/faculty/projects')

    return {
      ok: true,
      availabilityState,
      repoName: repo.name,
      syncVersion,
      currentDescription: currentProject.description,
      currentTechStack: currentProject.techStack,
      previousSyncedDescription: prevDesc,
      previousSyncedTechStack: prevTech,
      removedTechSuggestions: removedTech,
      descriptionDiff: compareProjectField(
        currentProject.description,
        prevDesc,
        extraction.description.value,
      ),
      suggestedTechs: extraction.technologies.map((t) => t.name),
      features: extraction.features.value,
      liveDemoUrl: extraction.liveDemoUrl.value,
      contentFingerprint: extraction.fingerprint,
      lastCheckedAt: now.toISOString(),
      lastSyncedAt: baseSrc.lastSyncedAt.toISOString(),
      warnings: extraction.warnings,
    }
  } catch {
    return {
      ok: false,
      error: 'Unable to refresh repository metadata right now. Your existing project was preserved.',
    }
  }
}

export async function applyImportedProjectUpdates(input: ApplyProjectUpdatesInput) {
  const principal = await getCurrentPrincipal()
  const res = await applyProjectUpdatesService(principal, input)
  if (res.ok) {
    revalidatePath('/student/projects')
    revalidatePath('/student/profile')
    revalidatePath('/student/resume')
    revalidatePath('/faculty/projects')
    revalidatePath('/faculty/profile')
    revalidatePath('/faculty/cv')
  }
  return res
}

export async function linkManualProjectToGitHub(input: {
  target: 'STUDENT' | 'FACULTY'
  projectId: string
  repoId: string
  visibilityState?: 'PRIVATE_REVIEW' | 'PROFILE_VISIBLE'
  includeInResume?: boolean
}): Promise<{ ok: boolean; error?: string; sourceId?: string }> {
  try {
    if (!/^\d+$/.test(input.repoId.trim())) {
      return { ok: false, error: 'Invalid GitHub repository ID.' }
    }
    const principal = await getCurrentPrincipal()
    if (!isUserEligibleForGitHubRollout(principal)) {
      return { ok: false, error: 'GitHub integration is not available for this account.' }
    }
    const cfg = getGitHubOAuthConfig()
    const { accessToken, githubUserId } = await getValidGitHubAccessToken(principal)
    const repo = await fetchGitHubRepositoryById(
      cfg.apiBaseUrl,
      accessToken,
      input.repoId.trim(),
      githubUserId,
    )
    if (!repo) {
      return {
        ok: false,
        error: 'Repository is not eligible (must be public, personally owned, non-fork, non-empty).',
      }
    }
    const res = await linkManualProjectToGitHubService(principal, {
      target: input.target,
      projectId: input.projectId,
      githubOwnerId: githubUserId,
      githubRepoId: repo.id,
      repoName: repo.name,
      canonicalUrl: repo.htmlUrl,
      visibilityState: input.visibilityState,
      includeInResume: input.includeInResume,
    })
    if (res.ok) {
      revalidatePath('/student/projects')
      revalidatePath('/student/profile')
      revalidatePath('/student/resume')
      revalidatePath('/faculty/projects')
      revalidatePath('/faculty/profile')
      revalidatePath('/faculty/cv')
    }
    return res
  } catch {
    return { ok: false, error: 'Unable to link GitHub repository right now.' }
  }
}

export async function unlinkGitHubProjectSource(sourceId: string) {
  const principal = await getCurrentPrincipal()
  const res = await unlinkGitHubProjectSourceService(principal, sourceId)
  if (res.ok) {
    revalidatePath('/student/projects')
    revalidatePath('/student/profile')
    revalidatePath('/student/resume')
    revalidatePath('/faculty/projects')
    revalidatePath('/faculty/profile')
    revalidatePath('/faculty/cv')
  }
  return res
}
