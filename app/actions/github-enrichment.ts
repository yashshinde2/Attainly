'use server'

import { createHash } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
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

class SyncConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SyncConflictError'
  }
}

class SyncValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SyncValidationError'
  }
}

/**
 * A01: Deterministic concurrency token derived from both GitHubProjectSource.updatedAt
 * AND the authoritative project content (title, description, techStack).
 * Detects manual edits even when GitHubProjectSource.updatedAt has NOT changed.
 */
function computeProjectSyncVersion(input: {
  sourceUpdatedAt: Date
  title: string
  description: string | null
  techStack: string[]
}): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        s: input.sourceUpdatedAt.toISOString(),
        t: input.title,
        d: input.description ?? '',
        k: input.techStack,
      }),
    )
    .digest('hex')
    .slice(0, 32)
}

const applyUpdatesSchema = z
  .object({
    sourceId: z.string().trim().min(1).max(128),
    expectedSyncVersion: z
      .string()
      .trim()
      .regex(/^[a-f0-9]{32}$/, 'Missing or invalid synchronization version. Refresh and retry.'),
    description: z.string().max(1200).nullable().optional(),
    techStack: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  })
  .strict()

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
  descriptionDiff?: FieldComparison<string | null>
  suggestedTechs?: string[]
  features?: string[]
  liveDemoUrl?: string | null
  warnings?: string[]
}

/**
 * Refresh an existing imported student or faculty project using immutable githubRepoId.
 * Revalidates ownership & public status, derives a mandatory syncVersion,
 * preserves manual edits, and never deletes the Attainly project.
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
    const src = await prisma.gitHubProjectSource.findUnique({
      where: { institutionId_id: { institutionId: principal.institutionId, id: cleanSourceId } },
      select: {
        id: true,
        ownerUserId: true,
        githubOwnerId: true,
        githubRepoId: true,
        repoName: true,
        studentProjectId: true,
        facultyProjectId: true,
        updatedAt: true,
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
        data: { availabilityState: 'UNAVAILABLE' },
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

    const currentProject = src.studentProjectId
      ? await prisma.studentProject.findUnique({
          where: { institutionId_id: { institutionId: principal.institutionId, id: src.studentProjectId } },
          select: { title: true, description: true, techStack: true },
        })
      : src.facultyProjectId
        ? await prisma.facultyProject.findUnique({
            where: { institutionId_id: { institutionId: principal.institutionId, id: src.facultyProjectId } },
            select: { title: true, description: true, techStack: true },
          })
        : null

    if (!currentProject) {
      return { ok: false, error: 'Linked project record no longer exists.' }
    }

    const availabilityState = repo.isArchived ? 'ARCHIVED' : 'AVAILABLE'
    const updatedSrc = await prisma.gitHubProjectSource.update({
      where: { institutionId_id: { institutionId: principal.institutionId, id: src.id } },
      data: {
        repoName: repo.name,
        canonicalUrl: repo.htmlUrl,
        availabilityState,
        ownershipVerifiedAt: new Date(),
      },
      select: { updatedAt: true },
    })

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
      // Without a persisted previous baseline, compare conservatively against current value.
      descriptionDiff: compareProjectField(currentProject.description, null, extraction.description.value),
      suggestedTechs: extraction.technologies.map((t) => t.name),
      features: extraction.features.value,
      liveDemoUrl: extraction.liveDemoUrl.value,
      warnings: extraction.warnings,
    }
  } catch {
    return {
      ok: false,
      error: 'Unable to refresh repository metadata right now. Your existing project was preserved.',
    }
  }
}

/**
 * A01–A04: Strictly validated, truly atomic update action.
 * - Requires mandatory expectedSyncVersion covering BOTH source.updatedAt AND project fields.
 * - THROWS typed errors inside $transaction on any conflict so PostgreSQL performs a real ROLLBACK.
 * - Rejects unknown properties via Zod .strict().
 */
export async function applyImportedProjectUpdates(input: {
  sourceId: string
  expectedSyncVersion: string
  description?: string | null
  techStack?: string[]
}): Promise<{ ok: boolean; error?: string; conflict?: boolean }> {
  const parsed = applyUpdatesSchema.safeParse(input)
  if (!parsed.success) {
    return {
      ok: false,
      conflict: parsed.error.issues.some((i) => i.path.includes('expectedSyncVersion')),
      error: parsed.error.issues[0]?.message ?? 'Invalid update request.',
    }
  }

  try {
    const principal = await getCurrentPrincipal()
    if (!isUserEligibleForGitHubRollout(principal)) {
      return { ok: false, error: 'GitHub synchronization is not available for this account.' }
    }

    const data: { description?: string | null; techStack?: string[] } = {}
    if (parsed.data.description !== undefined) {
      data.description = parsed.data.description?.trim().slice(0, 1200) || null
    }
    if (parsed.data.techStack !== undefined) {
      const seen = new Set<string>()
      const cleaned: string[] = []
      for (const t of parsed.data.techStack) {
        const key = t.toLowerCase()
        if (!seen.has(key)) {
          seen.add(key)
          cleaned.push(t)
        }
        if (cleaned.length >= 12) break
      }
      data.techStack = cleaned
    }
    if (Object.keys(data).length === 0) {
      return { ok: false, error: 'Select at least one update to apply.' }
    }

    await prisma.$transaction(async (tx) => {
      const src = await tx.gitHubProjectSource.findUnique({
        where: {
          institutionId_id: {
            institutionId: principal.institutionId,
            id: parsed.data.sourceId,
          },
        },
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
        throw new SyncValidationError('Linked GitHub project not found.')
      }

      const requiredPerm = src.studentProjectId
        ? 'student_profile:edit_own'
        : src.facultyProjectId
          ? 'faculty_profile:edit_own'
          : null
      if (!requiredPerm || !principal.permissions.includes(requiredPerm)) {
        throw new SyncValidationError('You do not have permission to update this project.')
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
        throw new SyncValidationError(
          'Reconnect the matching GitHub account before applying updates.',
        )
      }

      const liveProject = src.studentProjectId
        ? await tx.studentProject.findUnique({
            where: { institutionId_id: { institutionId: principal.institutionId, id: src.studentProjectId } },
            select: { title: true, description: true, techStack: true },
          })
        : src.facultyProjectId
          ? await tx.facultyProject.findUnique({
              where: { institutionId_id: { institutionId: principal.institutionId, id: src.facultyProjectId } },
              select: { title: true, description: true, techStack: true },
            })
          : null
      if (!liveProject) {
        throw new SyncConflictError('This project was removed. Refresh your projects list.')
      }

      // A01: Detects manual edits even when GitHubProjectSource.updatedAt is unchanged!
      const liveVersion = computeProjectSyncVersion({
        sourceUpdatedAt: src.updatedAt,
        title: liveProject.title,
        description: liveProject.description,
        techStack: liveProject.techStack,
      })
      if (liveVersion !== parsed.data.expectedSyncVersion) {
        throw new SyncConflictError(
          'This project changed after you opened the comparison. Refresh and review again.',
        )
      }

      if (src.studentProjectId) {
        const updated = await tx.studentProject.updateMany({
          where: { institutionId: principal.institutionId, id: src.studentProjectId },
          data,
        })
        if (updated.count !== 1) {
          throw new SyncConflictError('Project update failed due to a concurrent change.')
        }
      } else if (src.facultyProjectId) {
        const updated = await tx.facultyProject.updateMany({
          where: { institutionId: principal.institutionId, id: src.facultyProjectId },
          data,
        })
        if (updated.count !== 1) {
          throw new SyncConflictError('Project update failed due to a concurrent change.')
        }
      }

      // A02: Conditional source update; THROW on 0 rows so the project mutation ROLLS BACK!
      const metaUpdated = await tx.gitHubProjectSource.updateMany({
        where: {
          institutionId: principal.institutionId,
          id: src.id,
          ownerUserId: principal.userId,
          updatedAt: src.updatedAt,
        },
        data: { lastSyncedAt: new Date() },
      })
      if (metaUpdated.count !== 1) {
        throw new SyncConflictError('Project source link changed concurrently. No changes were saved.')
      }
    })

    revalidatePath('/student/projects')
    revalidatePath('/student/profile')
    revalidatePath('/student/resume')
    revalidatePath('/faculty/projects')
    revalidatePath('/faculty/profile')
    revalidatePath('/faculty/cv')
    return { ok: true }
  } catch (err) {
    if (err instanceof SyncConflictError) {
      return { ok: false, conflict: true, error: err.message }
    }
    if (err instanceof SyncValidationError) {
      return { ok: false, error: err.message }
    }
    return {
      ok: false,
      error: 'Unable to apply project updates right now. Your existing project was preserved.',
    }
  }
}
