import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { AuthenticationRequiredError } from '@/lib/server/action-guard'
import { AuthorizationError } from '@/lib/server/authorization'
import { ClientError } from '@/lib/server/api-error'
import {
  isGitHubContributionsEnabled,
  isGitHubEnabled,
  isUserEligibleForGitHubRollout,
} from '@/lib/server/github/config'
import {
  getOrRefreshContributionCalendar,
  updateGitHubContributionPreferences,
} from '@/lib/server/github/service'

export const dynamic = 'force-dynamic'

const preferencesSchema = z.object({
  showContributionGraph: z.boolean().optional(),
  showContributionTotal: z.boolean().optional(),
  showActiveDays: z.boolean().optional(),
  showProfileLink: z.boolean().optional(),
})

export async function PATCH(request: NextRequest) {
  try {
    if (!isGitHubEnabled()) {
      return NextResponse.json({ error: 'GitHub integration is currently disabled.' }, { status: 403 })
    }
    const principal = await getCurrentPrincipal()
    if (!isUserEligibleForGitHubRollout(principal)) {
      return NextResponse.json({ error: 'GitHub integration is not available for this account.' }, { status: 403 })
    }
    const body = preferencesSchema.parse(await request.json())
    const summary = await updateGitHubContributionPreferences(principal, body)
    return NextResponse.json(summary, {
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
      return NextResponse.json({ error: 'Invalid preference payload.' }, { status: 400 })
    }
    return NextResponse.json({ error: 'Unable to update GitHub preferences.' }, { status: 500 })
  }
}

export async function POST() {
  try {
    if (!isGitHubEnabled()) {
      return NextResponse.json({ error: 'GitHub integration is currently disabled.' }, { status: 403 })
    }
    const principal = await getCurrentPrincipal()
    if (!isUserEligibleForGitHubRollout(principal)) {
      return NextResponse.json({ error: 'GitHub integration is not available for this account.' }, { status: 403 })
    }
    if (!isGitHubContributionsEnabled()) {
      return NextResponse.json({ error: 'GitHub contribution display is currently disabled.' }, { status: 403 })
    }
    const result = await getOrRefreshContributionCalendar(principal, true)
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
    return NextResponse.json({ error: 'Unable to refresh GitHub contributions.' }, { status: 502 })
  }
}
