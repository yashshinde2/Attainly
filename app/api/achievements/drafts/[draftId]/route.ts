import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { AuthenticationRequiredError } from '@/lib/server/action-guard'
import { AuthorizationError } from '@/lib/server/authorization'
import { ClientError } from '@/lib/server/api-error'
import { isAchievementEvidenceEnabled } from '@/lib/server/achievement-evidence/config'
import {
  discardAchievementDraftService,
  getOwnAchievementDraftByIdService,
  submitAchievementDraftService,
} from '@/lib/server/achievement-evidence/service'

export const dynamic = 'force-dynamic'

const submitSchema = z.object({
  expectedVersion: z.number().int().positive(),
})

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ draftId: string }> },
) {
  try {
    const { draftId } = await context.params
    const principal = await getCurrentPrincipal()
    const draft = await getOwnAchievementDraftByIdService(principal, draftId)
    return NextResponse.json({ draft }, {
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
    return NextResponse.json({ error: 'Unable to load achievement draft.' }, { status: 500 })
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ draftId: string }> },
) {
  try {
    if (!isAchievementEvidenceEnabled()) {
      return NextResponse.json(
        { error: 'Smart achievement submission is currently disabled.' },
        { status: 403 },
      )
    }
    const { draftId } = await context.params
    const principal = await getCurrentPrincipal()
    const rawBody = await request.json().catch(() => ({}))
    const body = submitSchema.parse(rawBody)
    const result = await submitAchievementDraftService(
      principal,
      draftId,
      body.expectedVersion,
    )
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
      return NextResponse.json({ error: 'Invalid submission payload.' }, { status: 400 })
    }
    return NextResponse.json({ error: 'Unable to submit achievement draft.' }, { status: 500 })
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ draftId: string }> },
) {
  try {
    const { draftId } = await context.params
    const principal = await getCurrentPrincipal()
    const qpVer = request.nextUrl.searchParams.get('expectedVersion')
    let rawVersion: unknown = qpVer !== null ? Number(qpVer) : undefined
    if (rawVersion === undefined) {
      const body = await request.json().catch(() => ({}))
      rawVersion = (body as { expectedVersion?: unknown })?.expectedVersion
    }
    const { expectedVersion } = submitSchema.parse({ expectedVersion: rawVersion })
    const result = await discardAchievementDraftService(principal, draftId, expectedVersion)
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
      return NextResponse.json({ error: 'Draft expectedVersion is required to discard.' }, { status: 422 })
    }
    return NextResponse.json({ error: 'Unable to discard achievement draft.' }, { status: 500 })
  }
}
