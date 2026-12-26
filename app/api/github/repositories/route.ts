import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { AuthenticationRequiredError } from '@/lib/server/action-guard'
import { AuthorizationError } from '@/lib/server/authorization'
import { ClientError } from '@/lib/server/api-error'
import { isGitHubEnabled, isUserEligibleForGitHubRollout } from '@/lib/server/github/config'
import { sanitizeHomepageUrl } from '@/lib/server/github/client'
import {
  importSelectedGitHubRepositories,
  listEligibleGitHubRepositories,
} from '@/lib/server/github/service'

export const dynamic = 'force-dynamic'

const importBodySchema = z.object({
  target: z.enum(['STUDENT', 'FACULTY']),
  repos: z
    .array(
      z.object({
        repoId: z.string().regex(/^\d+$/),
        title: z.string().trim().min(1).max(140).optional(),
        description: z.string().max(1200).nullable().optional(),
        techStack: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
        homepage: z
          .string()
          .trim()
          .nullable()
          .optional()
          .transform((val) => (val ? sanitizeHomepageUrl(val) : null)),
        visibilityState: z.enum(['PRIVATE_REVIEW', 'PROFILE_VISIBLE']).optional(),
        includeInResume: z.boolean().optional(),
        isFeatured: z.boolean().optional(),
        baselineDescription: z.string().max(1200).nullable().optional(),
        baselineTechStack: z.array(z.string().trim().min(1).max(40)).max(24).optional(),
      }),
    )
    .min(1)
    .max(25),
})

export async function GET(request: NextRequest) {
  try {
    if (!isGitHubEnabled()) {
      return NextResponse.json({ error: 'GitHub integration is currently disabled.' }, { status: 403 })
    }
    const principal = await getCurrentPrincipal()
    if (!isUserEligibleForGitHubRollout(principal)) {
      return NextResponse.json({ error: 'GitHub integration is not available for this account.' }, { status: 403 })
    }

    const search = request.nextUrl.searchParams.get('q') ?? undefined
    const language = request.nextUrl.searchParams.get('language') ?? undefined
    const sortRaw = request.nextUrl.searchParams.get('sort')
    const sort = sortRaw === 'name' ? 'name' : 'updated'
    const filterRaw = request.nextUrl.searchParams.get('filter')
    const filter =
      filterRaw === 'available' || filterRaw === 'imported' || filterRaw === 'archived'
        ? filterRaw
        : 'all'
    const page = Number.parseInt(request.nextUrl.searchParams.get('page') ?? '1', 10) || 1
    const data = await listEligibleGitHubRepositories(principal, {
      search,
      language,
      sort,
      filter,
      page,
    })
    return NextResponse.json(data, {
      status: 200,
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } catch (err) {
    if (err instanceof AuthenticationRequiredError) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 })
    }
    if (err instanceof AuthorizationError) {
      return NextResponse.json({ error: 'Forbidden.' }, { status: 403 })
    }
    if (err instanceof ClientError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode })
    }
    return NextResponse.json({ error: 'Unable to load GitHub repositories.' }, { status: 502 })
  }
}

export async function POST(request: NextRequest) {
  try {
    if (!isGitHubEnabled()) {
      return NextResponse.json({ error: 'GitHub integration is currently disabled.' }, { status: 403 })
    }
    const principal = await getCurrentPrincipal()
    if (!isUserEligibleForGitHubRollout(principal)) {
      return NextResponse.json({ error: 'GitHub integration is not available for this account.' }, { status: 403 })
    }
    const body = importBodySchema.parse(await request.json())
    const requiredPerm =
      body.target === 'STUDENT' ? 'student_profile:edit_own' : 'faculty_profile:edit_own'
    if (!principal.permissions.includes(requiredPerm)) {
      return NextResponse.json({ error: 'Forbidden.' }, { status: 403 })
    }

    const result = await importSelectedGitHubRepositories(principal, body)
    return NextResponse.json(result, {
      status: 200,
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } catch (err) {
    if (err instanceof AuthenticationRequiredError) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 })
    }
    if (err instanceof AuthorizationError) {
      return NextResponse.json({ error: 'Forbidden.' }, { status: 403 })
    }
    if (err instanceof ClientError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode })
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: 'Invalid repository import payload.' }, { status: 400 })
    }
    return NextResponse.json({ error: 'Unable to import selected repositories.' }, { status: 502 })
  }
}
