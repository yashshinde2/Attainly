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
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to analyze repository.',
    }
  }
}

export interface RefreshImportedProjectResult {
  ok: boolean
  error?: string
  availabilityState?: string
  repoName?: string
  descriptionDiff?: FieldComparison<string | null>
  suggestedTechs?: string[]
  features?: string[]
  liveDemoUrl?: string | null
  warnings?: string[]
}

/**
 * Part G & H: Refresh an existing imported student or faculty project using immutable githubRepoId.
 * Revalidates ownership & public status, preserves manual edits, never deletes the Attainly project.
 */
export async function refreshImportedGitHubProject(
  sourceId: string,
): Promise<RefreshImportedProjectResult> {
  try {
    const principal = await getCurrentPrincipal()
    if (!isUserEligibleForGitHubRollout(principal)) {
      return { ok: false, error: 'GitHub integration is not available for this account.' }
    }
    const src = await prisma.gitHubProjectSource.findUnique({
      where: { institutionId_id: { institutionId: principal.institutionId, id: sourceId } },
      select: {
        id: true,
        ownerUserId: true,
        githubOwnerId: true,
        githubRepoId: true,
        repoName: true,
        studentProjectId: true,
        facultyProjectId: true,
      },
    })
    if (!src || src.ownerUserId !== principal.userId) {
      return { ok: false, error: 'Linked GitHub project not found.' }
    }

    const cfg = getGitHubOAuthConfig()
    const { accessToken, githubUserId } = await getValidGitHubAccessToken(principal)
    if (githubUserId !== src.githubOwnerId) {
      return { ok: false, error: 'Connected GitHub account does not match project owner.' }
    }

    const repo = await fetchGitHubRepositoryById(
      cfg.apiBaseUrl,
      accessToken,
      src.githubRepoId.toString(),
      githubUserId,
    )
    if (!repo) {
      await prisma.gitHubProjectSource.updateMany({
        where: { institutionId: principal.institutionId, id: src.id, ownerUserId: principal.userId },
        data: { availabilityState: 'UNAVAILABLE', lastSyncedAt: new Date() },
      })
      revalidatePath('/student/projects')
      revalidatePath('/faculty/projects')
      return {
        ok: true,
        availabilityState: 'UNAVAILABLE',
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

    const currentDesc = src.studentProjectId
      ? (
          await prisma.studentProject.findUnique({
            where: { institutionId_id: { institutionId: principal.institutionId, id: src.studentProjectId } },
            select: { description: true },
          })
        )?.description ?? null
      : src.facultyProjectId
        ? (
            await prisma.facultyProject.findUnique({
              where: { institutionId_id: { institutionId: principal.institutionId, id: src.facultyProjectId } },
              select: { description: true },
            })
          )?.description ?? null
        : null

    const availabilityState = repo.isArchived ? 'ARCHIVED' : 'AVAILABLE'
    await prisma.gitHubProjectSource.updateMany({
      where: { institutionId: principal.institutionId, id: src.id, ownerUserId: principal.userId },
      data: {
        repoName: repo.name,
        canonicalUrl: repo.htmlUrl,
        availabilityState,
        ownershipVerifiedAt: new Date(),
        lastSyncedAt: new Date(),
      },
    })
    revalidatePath('/student/projects')
    revalidatePath('/faculty/projects')

    return {
      ok: true,
      availabilityState,
      repoName: repo.name,
      descriptionDiff: compareProjectField(currentDesc, null, extraction.description.value),
      suggestedTechs: extraction.technologies.map((t) => t.name),
      features: extraction.features.value,
      liveDemoUrl: extraction.liveDemoUrl.value,
      warnings: extraction.warnings,
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to refresh repository metadata.',
    }
  }
}

/**
 * Part D & E: Actually persists user-accepted updates from refreshImportedGitHubProject
 * into StudentProject or FacultyProject (never overwrites unselected fields).
 */
export async function applyImportedProjectUpdates(input: {
  sourceId: string
  description?: string | null
  techStack?: string[]
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const principal = await getCurrentPrincipal()
    const src = await prisma.gitHubProjectSource.findUnique({
      where: { institutionId_id: { institutionId: principal.institutionId, id: input.sourceId } },
      select: {
        id: true,
        ownerUserId: true,
        studentProjectId: true,
        facultyProjectId: true,
      },
    })
    if (!src || src.ownerUserId !== principal.userId) {
      return { ok: false, error: 'Linked GitHub project not found.' }
    }

    const data: { description?: string | null; techStack?: string[] } = {}
    if (input.description !== undefined) {
      data.description = input.description?.trim().slice(0, 1200) || null
    }
    if (input.techStack !== undefined) {
      const seen = new Set<string>()
      const cleaned: string[] = []
      for (const t of input.techStack) {
        const val = t.trim().slice(0, 40)
        if (!val) continue
        const key = val.toLowerCase()
        if (!seen.has(key)) {
          seen.add(key)
          cleaned.push(val)
        }
        if (cleaned.length >= 12) break
      }
      data.techStack = cleaned
    }

    if (src.studentProjectId) {
      await prisma.studentProject.updateMany({
        where: { institutionId: principal.institutionId, id: src.studentProjectId },
        data,
      })
    } else if (src.facultyProjectId) {
      await prisma.facultyProject.updateMany({
        where: { institutionId: principal.institutionId, id: src.facultyProjectId },
        data,
      })
    } else {
      return { ok: false, error: 'No active project linked to this repository.' }
    }

    await prisma.gitHubProjectSource.updateMany({
      where: { institutionId: principal.institutionId, id: src.id, ownerUserId: principal.userId },
      data: { lastSyncedAt: new Date() },
    })

    revalidatePath('/student/projects')
    revalidatePath('/student/profile')
    revalidatePath('/student/resume')
    revalidatePath('/faculty/projects')
    revalidatePath('/faculty/profile')
    revalidatePath('/faculty/cv')
    return { ok: true }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to apply project updates.',
    }
  }
}
