import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { AuthenticationRequiredError } from '@/lib/server/action-guard'
import { AuthorizationError } from '@/lib/server/authorization'
import { ClientError } from '@/lib/server/api-error'
import {
  setExternalRegistrationUrlService,
  setParticipantWinnerConsentService,
} from '@/lib/server/public-verification/event-media-service'

export const dynamic = 'force-dynamic'
const NO_STORE = { 'Cache-Control': 'private, no-store, no-cache, must-revalidate' }

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ eventId: string }> },
) {
  try {
    const principal = await getCurrentPrincipal()
    const { eventId } = await context.params
    const body = (await request.json()) as Record<string, unknown>
    if (typeof body.participationId === 'string') {
      const result = await setParticipantWinnerConsentService(principal, body)
      return NextResponse.json({ winnerConsent: result }, { status: 200, headers: NO_STORE })
    }
    const result = await setExternalRegistrationUrlService(principal, { ...body, eventId })
    return NextResponse.json({ event: result }, { status: 200, headers: NO_STORE })
  } catch (err) {
    if (err instanceof AuthenticationRequiredError) return NextResponse.json({ error: 'Authentication required.' }, { status: 401, headers: NO_STORE })
    if (err instanceof AuthorizationError) return NextResponse.json({ error: 'Forbidden.' }, { status: 403, headers: NO_STORE })
    if (err instanceof ClientError) return NextResponse.json({ error: err.message }, { status: err.statusCode, headers: NO_STORE })
    if (err instanceof z.ZodError) return NextResponse.json({ error: err.issues[0]?.message || 'Invalid publicity update.' }, { status: 400, headers: NO_STORE })
    return NextResponse.json({ error: 'Unable to update event publicity settings.' }, { status: 500, headers: NO_STORE })
  }
}
