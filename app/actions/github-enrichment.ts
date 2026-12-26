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
 * H05: Hardened atomic update action persisting user-accepted GitHub suggestions
 * into StudentProject or FacultyProject.
 * Enforces: active principal, rollout eligibility, edit permission, connected matching
 * GitHub identity, owner scoping, optimistic staleness check, and affected-row count verification.
 */
export async function applyImportedProjectUpdates(input: {
  sourceId: string
  description?: string | null
  techStack?: string[]
  expectedUpdatedAt?: string
}): Promise<{ ok: boolean; error?: string; conflict?: boolean }> {
  try {
    const sourceId = input.sourceId?.trim()
    if (!sourceId) {
      return { ok: false, error: 'Project source identifier is required.' }
    }

    const principal = await getCurrentPrincipal()
    if (!isUserEligibleForGitHubRollout(principal)) {
      return { ok: false, error: 'GitHub synchronization is not available for this account.' }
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

    if (Object.keys(data).length === 0) {
      return { ok: false, error: 'Select at least one update to apply.' }
    }

    const expectedDate = input.expectedUpdatedAt ? new Date(input.expectedUpdatedAt) : null
    if (expectedDate && Number.isNaN(expectedDate.getTime())) {
      return { ok: false, error: 'Invalid expected project timestamp.' }
    }

    const txResult = await prisma.$transaction(async (tx) => {
      // Check optimistic staleness against GitHubProjectSource.updatedAt (present for both student & faculty).
      const src = await tx.gitHubProjectSource.findUnique({
        where: { institutionId_id: { institutionId: principal.institutionId, id: sourceId } },
        select: {
          id: true,
          ownerUserId: true,
          githubOwnerId: true,
          studentProjectId: true,
          facultyProjectId: true,
          updatedAt: true,
        },
      })
      if (!src || src.ownerUserId !== principal.userId) {
        return { ok: false as const, error: 'Linked GitHub project not found.' }
      }
      if (expectedDate && src.updatedAt.getTime() !== expectedDate.getTime()) {
        return {
          ok: false as const,
          conflict: true,
          error: 'This project was modified in another tab. Refresh before applying updates.',
        }
      }

      const requiredPerm = src.studentProjectId
        ? 'student_profile:edit_own'
        : src.facultyProjectId
          ? 'faculty_profile:edit_own'
          : null
      if (!requiredPerm || !principal.permissions.includes(requiredPerm)) {
        return { ok: false as const, error: 'You do not have permission to update this project.' }
      }

      const conn = await tx.gitHubConnection.findUnique({
        where: {
          institutionId_userId: {
            institutionId: principal.institutionId,
            userId: principal.userId,
          },
        },
        select: { state: true, githubUserId: true },
      })
      if (!conn || conn.state !== 'CONNECTED' || conn.githubUserId !== src.githubOwnerId) {
        return {
          ok: false as const,
          error: 'Reconnect the matching GitHub account before applying updates.',
        }
      }

      if (src.studentProjectId) {
        const updated = await tx.studentProject.updateMany({
          where: {
            institutionId: principal.institutionId,
            id: src.studentProjectId,
          },
          data,
        })
        if (updated.count !== 1) {
          return {
            ok: false as const,
            conflict: true,
            error: 'This project was modified or removed. Refresh before applying updates.',
          }
        }
      } else if (src.facultyProjectId) {
        const updated = await tx.facultyProject.updateMany({
          where: {
            institutionId: principal.institutionId,
            id: src.facultyProjectId,
          },
          data,
        })
        if (updated.count !== 1) {
          return {
            ok: false as const,
            conflict: true,
            error: 'This project was modified or removed. Refresh before applying updates.',
          }
        }
      }

      const metaUpdated = await tx.gitHubProjectSource.updateMany({
        where: {
          institutionId: principal.institutionId,
          id: src.id,
          ownerUserId: principal.userId,
          ...(expectedDate ? { updatedAt: expectedDate } : {}),
        },
        data: { lastSyncedAt: new Date() },
      })
      if (metaUpdated.count !== 1) {
        return {
          ok: false as const,
          conflict: true,
          error: 'Project source link changed. Refresh and try again.',
        }
      }

      return { ok: true as const }
    })

    if (!txResult.ok) {
      return txResult
    }

    revalidatePath('/student/projects')
    revalidatePath('/student/profile')
    revalidatePath('/student/resume')
    revalidatePath('/faculty/projects')
    revalidatePath('/faculty/profile')
    revalidatePath('/faculty/cv')
    return { ok: true }
  } catch {
    return {
      ok: false,
      error: 'Unable to apply project updates right now. Your existing project was preserved.',
    }
  }
}
