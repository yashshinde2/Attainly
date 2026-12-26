'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { requirePermission } from '@/lib/server/authorization'
import { prisma } from '@/lib/server/db'
import { sanitizeHomepageUrl } from '@/lib/server/github/client'

export interface FacultyProjectActionState {
  status: 'idle' | 'success' | 'error'
  message: string
}

const MAX_FEATURED_PROJECTS = 6

const facultyProjectSchema = z.object({
  title: z.string().trim().min(1, 'Project title is required.').max(140),
  description: z.string().trim().max(1200).optional(),
  teamMembers: z.string().trim().max(500).optional(),
  techStack: z.string().trim().max(600).optional(),
  outcomes: z.string().trim().max(500).optional(),
  repositoryUrl: z.string().trim().max(500).optional(),
  evidenceUrl: z.string().trim().max(500).optional(),
  startDate: z.string().trim().optional(),
  endDate: z.string().trim().optional(),
})

function parseDate(raw: string | undefined): Date | null {
  if (!raw) return null
  const d = new Date(raw)
  return Number.isNaN(d.getTime()) ? null : d
}

function parseTechStack(raw: string | undefined): string[] {
  if (!raw) return []
  return [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))].slice(0, 12)
}

async function resolveOwnFacultyProfileId(institutionId: string, userId: string): Promise<string> {
  const profile = await prisma.facultyProfile.findUnique({
    where: { institutionId_userId: { institutionId, userId } },
    select: { id: true },
  })
  if (!profile) throw new Error('Faculty profile not found. Complete your profile first.')
  return profile.id
}

export async function addFacultyProject(
  _prev: FacultyProjectActionState,
  formData: FormData,
): Promise<FacultyProjectActionState> {
  try {
    const principal = await getCurrentPrincipal()
    requirePermission(principal, 'faculty_profile:edit_own')
    const parsed = facultyProjectSchema.safeParse({
      title: String(formData.get('title') ?? ''),
      description: String(formData.get('description') ?? '') || undefined,
      teamMembers: String(formData.get('teamMembers') ?? '') || undefined,
      techStack: String(formData.get('techStack') ?? '') || undefined,
      outcomes: String(formData.get('outcomes') ?? '') || undefined,
      repositoryUrl: String(formData.get('repositoryUrl') ?? '') || undefined,
      evidenceUrl: String(formData.get('evidenceUrl') ?? '') || undefined,
      startDate: String(formData.get('startDate') ?? '') || undefined,
      endDate: String(formData.get('endDate') ?? '') || undefined,
    })
    if (!parsed.success) {
      return { status: 'error', message: parsed.error.issues[0]?.message ?? 'Invalid project details.' }
    }
    const profileId = await resolveOwnFacultyProfileId(principal.institutionId, principal.userId)
    await prisma.facultyProject.create({
      data: {
        institutionId: principal.institutionId,
        facultyProfileId: profileId,
        title: parsed.data.title,
        description: parsed.data.description ?? null,
        teamMembers: parsed.data.teamMembers ?? null,
        techStack: parseTechStack(parsed.data.techStack),
        outcomes: parsed.data.outcomes ?? null,
        repositoryUrl: sanitizeHomepageUrl(parsed.data.repositoryUrl),
        evidenceUrl: sanitizeHomepageUrl(parsed.data.evidenceUrl),
        startDate: parseDate(parsed.data.startDate),
        endDate: parseDate(parsed.data.endDate),
      },
    })
    revalidatePath('/faculty/projects')
    revalidatePath('/faculty/profile')
    return { status: 'success', message: 'Project added.' }
  } catch (err) {
    return { status: 'error', message: err instanceof Error ? err.message : 'Unable to add project.' }
  }
}

export async function updateFacultyProject(
  _prev: FacultyProjectActionState,
  formData: FormData,
): Promise<FacultyProjectActionState> {
  try {
    const principal = await getCurrentPrincipal()
    requirePermission(principal, 'faculty_profile:edit_own')
    const id = String(formData.get('id') ?? '').trim()
    if (!id) return { status: 'error', message: 'Project ID is required.' }

    const parsed = facultyProjectSchema.safeParse({
      title: String(formData.get('title') ?? ''),
      description: String(formData.get('description') ?? '') || undefined,
      teamMembers: String(formData.get('teamMembers') ?? '') || undefined,
      techStack: String(formData.get('techStack') ?? '') || undefined,
      outcomes: String(formData.get('outcomes') ?? '') || undefined,
      repositoryUrl: String(formData.get('repositoryUrl') ?? '') || undefined,
      evidenceUrl: String(formData.get('evidenceUrl') ?? '') || undefined,
      startDate: String(formData.get('startDate') ?? '') || undefined,
      endDate: String(formData.get('endDate') ?? '') || undefined,
    })
    if (!parsed.success) {
      return { status: 'error', message: parsed.error.issues[0]?.message ?? 'Invalid project details.' }
    }
    const profileId = await resolveOwnFacultyProfileId(principal.institutionId, principal.userId)
    const updated = await prisma.facultyProject.updateMany({
      where: { institutionId: principal.institutionId, id, facultyProfileId: profileId },
      data: {
        title: parsed.data.title,
        description: parsed.data.description ?? null,
        teamMembers: parsed.data.teamMembers ?? null,
        techStack: parseTechStack(parsed.data.techStack),
        outcomes: parsed.data.outcomes ?? null,
        repositoryUrl: sanitizeHomepageUrl(parsed.data.repositoryUrl),
        evidenceUrl: sanitizeHomepageUrl(parsed.data.evidenceUrl),
        startDate: parseDate(parsed.data.startDate),
        endDate: parseDate(parsed.data.endDate),
      },
    })
    if (updated.count !== 1) return { status: 'error', message: 'Project not found.' }
    revalidatePath('/faculty/projects')
    revalidatePath('/faculty/profile')
    return { status: 'success', message: 'Project updated.' }
  } catch (err) {
    return { status: 'error', message: err instanceof Error ? err.message : 'Unable to update project.' }
  }
}

export async function deleteFacultyProject(
  _prev: FacultyProjectActionState,
  formData: FormData,
): Promise<FacultyProjectActionState> {
  try {
    const principal = await getCurrentPrincipal()
    requirePermission(principal, 'faculty_profile:edit_own')
    const id = String(formData.get('id') ?? '').trim()
    if (!id) return { status: 'error', message: 'Project ID is required.' }
    const profileId = await resolveOwnFacultyProfileId(principal.institutionId, principal.userId)
    const deleted = await prisma.facultyProject.deleteMany({
      where: { institutionId: principal.institutionId, id, facultyProfileId: profileId },
    })
    if (deleted.count !== 1) return { status: 'error', message: 'Project not found.' }
    revalidatePath('/faculty/projects')
    revalidatePath('/faculty/profile')
    return { status: 'success', message: 'Project removed.' }
  } catch (err) {
    return { status: 'error', message: err instanceof Error ? err.message : 'Unable to remove project.' }
  }
}

export async function updateGitHubProjectVisibility(
  _prev: FacultyProjectActionState,
  formData: FormData,
): Promise<FacultyProjectActionState> {
  try {
    const principal = await getCurrentPrincipal()
    const canEdit =
      principal.permissions.includes('faculty_profile:edit_own') ||
      principal.permissions.includes('student_profile:edit_own')
    if (!canEdit) return { status: 'error', message: 'Forbidden.' }

    const sourceId = String(formData.get('sourceId') ?? '').trim()
    const visibilityRaw = String(formData.get('visibilityState') ?? '').trim()
    const visibilityState =
      visibilityRaw === 'PORTFOLIO_VISIBLE' ? 'PORTFOLIO_VISIBLE' : 'PRIVATE_REVIEW'
    const includeInResume = formData.get('includeInResume') === 'true'
    const isFeatured = formData.get('isFeatured') === 'true'
    if (!sourceId) return { status: 'error', message: 'Source ID is required.' }

    const existing = await prisma.gitHubProjectSource.findUnique({
      where: { institutionId_id: { institutionId: principal.institutionId, id: sourceId } },
      select: { id: true, ownerUserId: true, isFeatured: true },
    })
    if (!existing || existing.ownerUserId !== principal.userId) {
      return { status: 'error', message: 'Linked project source not found.' }
    }

    if (isFeatured && !existing.isFeatured) {
      const count = await prisma.gitHubProjectSource.count({
        where: {
          institutionId: principal.institutionId,
          ownerUserId: principal.userId,
          isFeatured: true,
        },
      })
      if (count >= MAX_FEATURED_PROJECTS) {
        return {
          status: 'error',
          message: `You can feature up to ${MAX_FEATURED_PROJECTS} projects at a time.`,
        }
      }
    }

    await prisma.gitHubProjectSource.updateMany({
      where: {
        institutionId: principal.institutionId,
        id: sourceId,
        ownerUserId: principal.userId,
      },
      data: {
        visibilityState,
        includeInResume: visibilityState === 'PRIVATE_REVIEW' ? false : includeInResume,
        isFeatured,
      },
    })
    revalidatePath('/faculty/projects')
    revalidatePath('/faculty/profile')
    revalidatePath('/student/projects')
    revalidatePath('/student/resume')
    return { status: 'success', message: 'Project visibility updated.' }
  } catch (err) {
    return {
      status: 'error',
      message: err instanceof Error ? err.message : 'Unable to update visibility.',
    }
  }
}
