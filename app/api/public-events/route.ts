import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { AuthenticationRequiredError } from '@/lib/server/action-guard'
import { AuthorizationError } from '@/lib/server/authorization'
import { ClientError } from '@/lib/server/api-error'
import {
  enableAdminEventShareService,
  getAdminEventShareStateService,
} from '@/lib/server/public-verification/event-service'
import { PUBLIC_EVENT_RECORD_TYPES } from '@/lib/public-verification/event-sharing'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'private, no-store, no-cache, must-revalidate' }

function mapErr(err: unknown, fallback: string) {
  if (err instanceof AuthenticationRequiredError) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401, headers: NO_STORE })
  }
  if (err instanceof AuthorizationError) {
    return NextResponse.json({ error: 'Forbidden.' }, { status: 403, headers: NO_STORE })
  }
  if (err instanceof ClientError) {
    return NextResponse.json({ error: err.message }, { status: err.statusCode, headers: NO_STORE })
  }
  if (err instanceof z.ZodError) {
    return NextResponse.json({ error: err.issues[0]?.message || 'Invalid request payload.' }, { status: 400, headers: NO_STORE })
  }
  return NextResponse.json({ error: fallback }, { status: 500, headers: NO_STORE })
}

export async function GET(request: NextRequest) {
  try {
    const principal = await getCurrentPrincipal()
    const eventId = request.nextUrl.searchParams.get('eventId') ?? ''
    const rt = request.nextUrl.searchParams.get('recordType') ?? 'ADMIN_EVENT_ANNOUNCEMENT'
    if (!eventId || !(PUBLIC_EVENT_RECORD_TYPES as readonly string[]).includes(rt)) {
      return NextResponse.json({ error: 'Invalid event sharing query.' }, { status: 400, headers: NO_STORE })
    }
    const result = await getAdminEventShareStateService(
      principal,
      eventId,
      rt as (typeof PUBLIC_EVENT_RECORD_TYPES)[number],
    )
    return NextResponse.json(result, { status: 200, headers: NO_STORE })
  } catch (err) {
    return mapErr(err, 'Unable to load event sharing settings.')
  }
}

export async function POST(request: NextRequest) {
  try {
    const principal = await getCurrentPrincipal()
    const body = await request.json()
    const share = await enableAdminEventShareService(principal, body)
    return NextResponse.json({ share }, { status: 201, headers: NO_STORE })
  } catch (err) {
    return mapErr(err, 'Unable to enable public event sharing.')
  }
}
