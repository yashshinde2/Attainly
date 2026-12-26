import 'server-only'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { prisma } from '@/lib/server/db'
import type { AuthenticatedPrincipal } from '@/lib/server/authorization'
import { isUserEligibleForGitHubRollout } from './config'
import { sanitizeHomepageUrl } from './client'

export class SyncConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SyncConflictError'
  }
}

export class SyncValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SyncValidationError'
  }
}

export const MAX_TECH_STACK_ITEMS = 12

/**
 * Deterministic concurrency token derived from GitHubProjectSource.updatedAt
 * AND the authoritative project content (title, description, techStack).
 */
export function computeProjectSyncVersion(input: {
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

/**
 * F01: Verifies ALL 6 Sprint 7.0.8 columns exist before any query reads or writes them.
 * Keeps application 100% compatible with the live 16-migration Supabase database.
 */
export async function hasUnlinkedAtColumn(): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ present: boolean }>>`
    SELECT EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'GitHubProjectSource'
        AND column_name = 'unlinkedAt'
    ) AS "present"
  `
  return Boolean(rows[0]?.present)
}

export async function hasSprint708SyncColumns(): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ cnt: number }>>`
    SELECT count(*)::int AS "cnt"
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'GitHubProjectSource'
      AND column_name IN (
        'liveDemoUrl',
        'previousSyncedDescription',
        'previousSyncedTechStack',
        'removedTechSuggestions',
        'lastCheckedAt',
        'contentFingerprint'
      )
  `
  return Number(rows[0]?.cnt ?? 0) === 6
}

export function deduplicateTechStack(items: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of items) {
    const cleaned = raw.trim().slice(0, 40)
    if (!cleaned) continue
    const key = cleaned.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      out.push(cleaned)
    }
  }
  return out
}

export const applyProjectUpdatesSchema = z
  .object({
    sourceId: z.string().trim().min(1).max(128),
    expectedSyncVersion: z
      .string()
      .trim()
      .regex(/^[a-f0-9]{32}$/, 'Missing or invalid synchronization version. Refresh and retry.'),
    description: z.string().max(1200).nullable().optional(),
    techStack: z.array(z.string().trim().min(1).max(40)).max(50).optional(),
    removedTechSuggestions: z.array(z.string().trim().min(1).max(40)).max(50).optional(),
    liveDemoUrl: z.string().trim().max(500).nullable().optional(),
    contentFingerprint: z.string().trim().max(64).optional(),
  })
  .strict()

export type ApplyProjectUpdatesInput = z.infer<typeof applyProjectUpdatesSchema>

/**
 * Part A/B/C/D: Production row-locked atomic synchronization update service.
 * Directly invoked by both Server Actions and PG17 behavioral integration tests.
 *
 * Consistent deterministic lock order inside $transaction:
 *   1. GitHubConnection (FOR UPDATE)
 *   2. GitHubProjectSource (FOR UPDATE)
 *   3. StudentProject / FacultyProject (FOR UPDATE)
 */
export async function applyProjectUpdatesService(
  principal: AuthenticatedPrincipal,
  input: ApplyProjectUpdatesInput,
): Promise<{ ok: boolean; error?: string; conflict?: boolean; newSyncVersion?: string }> {
  const parsed = applyProjectUpdatesSchema.safeParse(input)
  if (!parsed.success) {
    return {
      ok: false,
      conflict: parsed.error.issues.some((i) => i.path.includes('expectedSyncVersion')),
      error: parsed.error.issues[0]?.message ?? 'Invalid update request.',
    }
  }

  if (!isUserEligibleForGitHubRollout(principal)) {
    return { ok: false, error: 'GitHub synchronization is not available for this account.' }
  }

  const data: { description?: string | null; techStack?: string[] } = {}
  if (parsed.data.description !== undefined) {
    data.description = parsed.data.description?.trim().slice(0, 1200) || null
  }
  if (parsed.data.techStack !== undefined) {
    const deduped = deduplicateTechStack(parsed.data.techStack)
    if (deduped.length > MAX_TECH_STACK_ITEMS) {
      return {
        ok: false,
        error: `Technology stack exceeds the maximum of ${MAX_TECH_STACK_ITEMS} items (${deduped.length} selected). Remove existing technologies before adding more.`,
      }
    }
    data.techStack = deduped
  }
  if (Object.keys(data).length === 0 && parsed.data.liveDemoUrl === undefined) {
    return { ok: false, error: 'Select at least one update to apply.' }
  }
  const safeLiveDemoUrl =
    parsed.data.liveDemoUrl !== undefined
      ? parsed.data.liveDemoUrl
        ? sanitizeHomepageUrl(parsed.data.liveDemoUrl)
        : null
      : undefined
  if (parsed.data.liveDemoUrl && !safeLiveDemoUrl) {
    return { ok: false, error: 'Live demo URL must be a valid HTTP or HTTPS link.' }
  }

  const hasNewCols = await hasSprint708SyncColumns()
  const hasUnlinkCol = await hasUnlinkedAtColumn()

  try {
    const newSyncVersion = await prisma.$transaction(async (tx) => {
      // 1. Lock GitHubConnection first
      const connRows = await tx.$queryRaw<
        Array<{ state: string; githubUserId: bigint }>
      >`
        SELECT "state", "githubUserId"
        FROM "GitHubConnection"
        WHERE "institution_id" = ${principal.institutionId}
          AND "userId" = ${principal.userId}
        FOR UPDATE
      `
      const conn = connRows[0]
      if (!conn || conn.state !== 'CONNECTED') {
        throw new SyncValidationError('Reconnect your GitHub account before applying updates.')
      }

      // 2. Lock GitHubProjectSource second
      const srcRows = hasUnlinkCol
        ? await tx.$queryRaw<
            Array<{
              id: string
              ownerUserId: string
              githubOwnerId: bigint
              studentProjectId: string | null
              facultyProjectId: string | null
              updatedAt: Date
              unlinkedAt: Date | null
            }>
          >`
            SELECT "id", "ownerUserId", "githubOwnerId", "studentProjectId", "facultyProjectId", "updatedAt", "unlinkedAt"
            FROM "GitHubProjectSource"
            WHERE "institution_id" = ${principal.institutionId}
              AND "id" = ${parsed.data.sourceId}
            FOR UPDATE
          `
        : await tx.$queryRaw<
            Array<{
              id: string
              ownerUserId: string
              githubOwnerId: bigint
              studentProjectId: string | null
              facultyProjectId: string | null
              updatedAt: Date
              unlinkedAt?: Date | null
            }>
          >`
            SELECT "id", "ownerUserId", "githubOwnerId", "studentProjectId", "facultyProjectId", "updatedAt"
            FROM "GitHubProjectSource"
            WHERE "institution_id" = ${principal.institutionId}
              AND "id" = ${parsed.data.sourceId}
            FOR UPDATE
          `
      const src = srcRows[0]
      if (!src || src.ownerUserId !== principal.userId) {
        throw new SyncValidationError('Linked GitHub project not found.')
      }
      if (src.unlinkedAt) {
        throw new SyncValidationError(
          'This repository has been unlinked. Relink it explicitly to resume synchronization.',
        )
      }
      if (conn.githubUserId !== src.githubOwnerId) {
        throw new SyncValidationError(
          'Connected GitHub account does not match this project source.',
        )
      }

      const requiredPerm = src.studentProjectId
        ? 'student_profile:edit_own'
        : src.facultyProjectId
          ? 'faculty_profile:edit_own'
          : null
      if (!requiredPerm || !principal.permissions.includes(requiredPerm)) {
        throw new SyncValidationError('You do not have permission to update this project.')
      }

      // 3. Lock authoritative project row third (StudentProject or FacultyProject)
      const projRows = src.studentProjectId
        ? await tx.$queryRaw<
            Array<{ title: string; description: string | null; techStack: string[] }>
          >`
            SELECT "title", "description", "techStack"
            FROM "StudentProject"
            WHERE "institution_id" = ${principal.institutionId}
              AND "id" = ${src.studentProjectId}
            FOR UPDATE
          `
        : await tx.$queryRaw<
            Array<{ title: string; description: string | null; techStack: string[] }>
          >`
            SELECT "title", "description", "techStack"
            FROM "FacultyProject"
            WHERE "institution_id" = ${principal.institutionId}
              AND "id" = ${src.facultyProjectId!}
            FOR UPDATE
          `
      const liveProject = projRows[0]
      if (!liveProject) {
        throw new SyncConflictError('This project was removed. Refresh your projects list.')
      }

      // Recompute syncVersion AFTER acquiring all 3 row locks — zero read-check-write race!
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

      if (Object.keys(data).length > 0) {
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
      }

      const now = new Date()
      const metaData = hasNewCols
        ? {
            lastSyncedAt: now,
            lastCheckedAt: now,
            ...(data.description !== undefined
              ? { previousSyncedDescription: data.description }
              : {}),
            ...(data.techStack !== undefined
              ? { previousSyncedTechStack: data.techStack }
              : {}),
            ...(parsed.data.removedTechSuggestions !== undefined
              ? { removedTechSuggestions: deduplicateTechStack(parsed.data.removedTechSuggestions) }
              : {}),
            ...(safeLiveDemoUrl !== undefined
              ? { liveDemoUrl: safeLiveDemoUrl }
              : {}),
            ...(parsed.data.contentFingerprint !== undefined
              ? { contentFingerprint: parsed.data.contentFingerprint }
              : {}),
          }
        : { lastSyncedAt: now }

      const updatedSrc = await tx.gitHubProjectSource.update({
        where: { institutionId_id: { institutionId: principal.institutionId, id: src.id } },
        data: metaData,
        select: { updatedAt: true },
      })

      return computeProjectSyncVersion({
        sourceUpdatedAt: updatedSrc.updatedAt,
        title: liveProject.title,
        description: data.description !== undefined ? data.description : liveProject.description,
        techStack: data.techStack !== undefined ? data.techStack : liveProject.techStack,
      })
    })

    return { ok: true, newSyncVersion }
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

/**
 * Part E: Link an existing manual StudentProject or FacultyProject to an owned public GitHub repo.
 * Preserves the existing project ID, uploaded evidence, faculty guide, team members, and dates.
 * Rejects duplicate links, wrong owner, and cross-institution access.
 */
export async function linkManualProjectToGitHubService(
  principal: AuthenticatedPrincipal,
  input: {
    target: 'STUDENT' | 'FACULTY'
    projectId: string
    githubOwnerId: bigint
    githubRepoId: bigint
    repoName: string
    canonicalUrl: string
    visibilityState?: 'PRIVATE_REVIEW' | 'PROFILE_VISIBLE'
    includeInResume?: boolean
  },
): Promise<{ ok: boolean; error?: string; sourceId?: string }> {
  const requiredPerm =
    input.target === 'STUDENT' ? 'student_profile:edit_own' : 'faculty_profile:edit_own'
  if (!principal.permissions.includes(requiredPerm)) {
    return { ok: false, error: 'You do not have permission to link this project.' }
  }

  const hasUnlinkCol = await hasUnlinkedAtColumn()
  const hasNewCols = await hasSprint708SyncColumns()
  // Fix 3: Normalize visibility & inclusion BEFORE branching so both new AND relinked sources obey it!
  const linkVis =
    input.visibilityState === 'PROFILE_VISIBLE' ? 'PROFILE_VISIBLE' : 'PRIVATE_REVIEW'
  const linkInclude = linkVis === 'PROFILE_VISIBLE' && Boolean(input.includeInResume)

  try {
    const sourceId = await prisma.$transaction(async (tx) => {
      // Verify project belongs to this principal in this institution
      if (input.target === 'STUDENT') {
        const profile = await tx.studentProfile.findUnique({
          where: {
            institutionId_userId: {
              institutionId: principal.institutionId,
              userId: principal.userId,
            },
          },
          select: { id: true },
        })
        if (!profile) throw new SyncValidationError('Student profile not found.')
        const proj = await tx.studentProject.findFirst({
          where: {
            institutionId: principal.institutionId,
            id: input.projectId,
            studentProfileId: profile.id,
          },
          select: { id: true },
        })
        if (!proj) throw new SyncValidationError('Manual project not found for this account.')
      } else {
        const profile = await tx.facultyProfile.findUnique({
          where: {
            institutionId_userId: {
              institutionId: principal.institutionId,
              userId: principal.userId,
            },
          },
          select: { id: true },
        })
        if (!profile) throw new SyncValidationError('Faculty profile not found.')
        const proj = await tx.facultyProject.findFirst({
          where: {
            institutionId: principal.institutionId,
            id: input.projectId,
            facultyProfileId: profile.id,
          },
          select: { id: true },
        })
        if (!proj) throw new SyncValidationError('Manual project not found for this account.')
      }

      // Check existing ACTIVE link on the target project (unlinked rows do not block relinking)
      const existingByProj = await tx.gitHubProjectSource.findFirst({
        where: {
          institutionId: principal.institutionId,
          ...(hasUnlinkCol ? { unlinkedAt: null } : {}),
          ...(input.target === 'STUDENT'
            ? { studentProjectId: input.projectId }
            : { facultyProjectId: input.projectId }),
        },
        select: { id: true },
      })
      if (existingByProj) {
        throw new SyncConflictError('This project is already linked to a GitHub repository.')
      }

      // Check existing source by (institutionId, githubOwnerId, githubRepoId)
      const existingByRepo = await tx.gitHubProjectSource.findUnique({
        where: {
          institutionId_githubOwnerId_githubRepoId: {
            institutionId: principal.institutionId,
            githubOwnerId: input.githubOwnerId,
            githubRepoId: input.githubRepoId,
          },
        },
        select: {
          id: true,
          studentProjectId: true,
          facultyProjectId: true,
          ownerUserId: true,
          visibilityState: true,
          includeInResume: true,
          ...(hasUnlinkCol ? { unlinkedAt: true } : {}),
        },
      })
      if (existingByRepo) {
        if (existingByRepo.ownerUserId !== principal.userId) {
          throw new SyncValidationError('This repository is already linked to another user.')
        }
        const isUnlinked = hasUnlinkCol
          ? Boolean((existingByRepo as { unlinkedAt?: Date | null }).unlinkedAt)
          : false
        const isActivelyLinked =
          !isUnlinked &&
          Boolean(existingByRepo.studentProjectId || existingByRepo.facultyProjectId)
        if (isActivelyLinked) {
          throw new SyncConflictError('This repository is already linked to another active project.')
        }

        const linkedDifferentProject =
          (existingByRepo.studentProjectId !== null || existingByRepo.facultyProjectId !== null) &&
          (input.target === 'STUDENT'
            ? existingByRepo.studentProjectId !== input.projectId
            : existingByRepo.facultyProjectId !== input.projectId)

        // D02: Never strip privacy association from a previously private/excluded project.
        if (
          linkedDifferentProject &&
          (existingByRepo.visibilityState === 'PRIVATE_REVIEW' || !existingByRepo.includeInResume)
        ) {
          throw new SyncConflictError(
            'This repository was previously linked to a private or excluded project. Remove or publish the original project explicitly before reusing this repository elsewhere.',
          )
        }

        // Fix 3: Apply reviewed visibility & inclusion to relinked source, and reset stale
        // baseline metadata when attaching to a different project!
        const relinked = await tx.gitHubProjectSource.update({
          where: {
            institutionId_id: {
              institutionId: principal.institutionId,
              id: existingByRepo.id,
            },
          },
          data: {
            repoName: input.repoName,
            canonicalUrl: input.canonicalUrl,
            studentProjectId: input.target === 'STUDENT' ? input.projectId : null,
            facultyProjectId: input.target === 'FACULTY' ? input.projectId : null,
            visibilityState: linkVis,
            includeInResume: linkInclude,
            isFeatured: false,
            availabilityState: 'AVAILABLE',
            ...(hasUnlinkCol ? { unlinkedAt: null } : {}),
            ...(linkedDifferentProject && hasNewCols
              ? {
                  liveDemoUrl: null,
                  previousSyncedDescription: null,
                  previousSyncedTechStack: [],
                  removedTechSuggestions: [],
                  contentFingerprint: null,
                }
              : {}),
            ownershipVerifiedAt: new Date(),
          },
          select: { id: true },
        })
        return relinked.id
      }

      // Free unique (institution_id, studentProjectId/facultyProjectId) from any PREVIOUSLY UNLINKED
      // source row so a different eligible repository can be linked to this local project cleanly.
      // Privacy stays safe because linkVis defaults strictly to PRIVATE_REVIEW!
      // D02: Refuse to detach a previously unlinked source from a PRIVATE_REVIEW / excluded project.
      if (hasUnlinkCol) {
        const oldPrivate = await tx.gitHubProjectSource.findFirst({
          where: {
            institutionId: principal.institutionId,
            unlinkedAt: { not: null },
            NOT: {
              githubOwnerId: input.githubOwnerId,
              githubRepoId: input.githubRepoId,
            },
            OR: [{ visibilityState: 'PRIVATE_REVIEW' }, { includeInResume: false }],
            ...(input.target === 'STUDENT'
              ? { studentProjectId: input.projectId }
              : { facultyProjectId: input.projectId }),
          },
          select: { id: true },
        })
        if (oldPrivate) {
          throw new SyncConflictError(
            'This project retains a private unlinked repository record. Explicitly publish or delete it before linking a different repository.',
          )
        }
        await tx.gitHubProjectSource.updateMany({
          where: {
            institutionId: principal.institutionId,
            unlinkedAt: { not: null },
            NOT: {
              githubOwnerId: input.githubOwnerId,
              githubRepoId: input.githubRepoId,
            },
            ...(input.target === 'STUDENT'
              ? { studentProjectId: input.projectId }
              : { facultyProjectId: input.projectId }),
          },
          data: {
            studentProjectId: null,
            facultyProjectId: null,
            isFeatured: false,
            includeInResume: false,
          },
        })
      }

      const created = await tx.gitHubProjectSource.create({
        data: {
          institutionId: principal.institutionId,
          ownerUserId: principal.userId,
          githubOwnerId: input.githubOwnerId,
          githubRepoId: input.githubRepoId,
          repoName: input.repoName,
          canonicalUrl: input.canonicalUrl,
          studentProjectId: input.target === 'STUDENT' ? input.projectId : null,
          facultyProjectId: input.target === 'FACULTY' ? input.projectId : null,
          visibilityState: linkVis,
          includeInResume: linkInclude,
          isFeatured: false,
          availabilityState: 'AVAILABLE',
          ...(hasUnlinkCol ? { unlinkedAt: null } : {}),
          ownershipVerifiedAt: new Date(),
        },
        select: { id: true },
      })
      return created.id
    })

    return { ok: true, sourceId }
  } catch (err) {
    if (err instanceof SyncConflictError || err instanceof SyncValidationError) {
      return { ok: false, error: err.message }
    }
    return { ok: false, error: 'Unable to link repository right now.' }
  }
}

/**
 * F02: Durable privacy-preserving unlink.
 * - Verifies owner permission, institution, and ownerUserId.
 * - Keeps studentProjectId / facultyProjectId intact with visibilityState='PRIVATE_REVIEW',
 *   includeInResume=false, isFeatured=false, availabilityState='UNAVAILABLE' so a previously
 *   private or excluded project can NEVER leak onto resumes/CVs after unlink or shutdown!
 * - Local StudentProject / FacultyProject record and uploaded evidence are preserved intact.
 */
export async function unlinkGitHubProjectSourceService(
  principal: AuthenticatedPrincipal,
  sourceId: string,
): Promise<{ ok: boolean; error?: string }> {
  const canEdit =
    principal.permissions.includes('student_profile:edit_own') ||
    principal.permissions.includes('faculty_profile:edit_own')
  if (!canEdit) {
    return { ok: false, error: 'You do not have permission to unlink this project.' }
  }
  const hasUnlinkCol = await hasUnlinkedAtColumn()
  const updated = await prisma.gitHubProjectSource.updateMany({
    where: {
      institutionId: principal.institutionId,
      id: sourceId,
      ownerUserId: principal.userId,
    },
    data: {
      // Fix 1: Distinguish intentional unlink (unlinkedAt) from temporary UNAVAILABLE!
      // Keep studentProjectId/facultyProjectId attached with PRIVATE_REVIEW so privacy survives unlink.
      ...(hasUnlinkCol ? { unlinkedAt: new Date() } : { availabilityState: 'UNAVAILABLE' }),
      visibilityState: 'PRIVATE_REVIEW',
      isFeatured: false,
      includeInResume: false,
    },
  })
  if (updated.count !== 1) {
    return { ok: false, error: 'Linked GitHub project not found.' }
  }
  return { ok: true }
}
