import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { AuthenticationRequiredError } from '@/lib/server/action-guard'
import { AuthorizationError } from '@/lib/server/authorization'
import { ClientError } from '@/lib/server/api-error'
import { isAchievementEvidenceEnabled } from '@/lib/server/achievement-evidence/config'
import {
  listOwnAchievementDraftsService,
  saveAchievementDraftService,
} from '@/lib/server/achievement-evidence/service'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const principal = await getCurrentPrincipal()
    const drafts = await listOwnAchievementDraftsService(principal)
    return NextResponse.json(
      { enabled: isAchievementEvidenceEnabled(), drafts },
      { status: 200, headers: { 'Cache-Control': 'private, no-store' } },
    )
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
    return NextResponse.json({ error: 'Unable to load achievement drafts.' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    if (!isAchievementEvidenceEnabled()) {
      return NextResponse.json(
        { error: 'Smart achievement drafts are currently disabled.' },
        { status: 403 },
      )
    }
    const principal = await getCurrentPrincipal()
    const body = await request.json()
    const draft = await saveAchievementDraftService(principal, body)
    return NextResponse.json(
      { draft },
      { status: 200, headers: { 'Cache-Control': 'private, no-store' } },
    )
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
      return NextResponse.json({ error: 'Invalid draft payload.' }, { status: 400 })
    }
    return NextResponse.json({ error: 'Unable to save achievement draft.' }, { status: 500 })
  }
}
