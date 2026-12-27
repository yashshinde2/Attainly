import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { AuthenticationRequiredError } from '@/lib/server/action-guard'
import { AuthorizationError } from '@/lib/server/authorization'
import { ClientError } from '@/lib/server/api-error'
import {
  addEventMediaService,
  listEventMediaService,
} from '@/lib/server/public-verification/event-media-service'

export const dynamic = 'force-dynamic'
const NO_STORE = { 'Cache-Control': 'private, no-store, no-cache, must-revalidate' }

function mapErr(err: unknown, fallback: string) {
  if (err instanceof AuthenticationRequiredError) return NextResponse.json({ error: 'Authentication required.' }, { status: 401, headers: NO_STORE })
  if (err instanceof AuthorizationError) return NextResponse.json({ error: 'Forbidden.' }, { status: 403, headers: NO_STORE })
  if (err instanceof ClientError) return NextResponse.json({ error: err.message }, { status: err.statusCode, headers: NO_STORE })
  if (err instanceof z.ZodError) return NextResponse.json({ error: err.issues[0]?.message || 'Invalid payload.' }, { status: 400, headers: NO_STORE })
  return NextResponse.json({ error: fallback }, { status: 500, headers: NO_STORE })
}

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ eventId: string }> },
) {
  try {
    const principal = await getCurrentPrincipal()
    const { eventId } = await context.params
    const data = await listEventMediaService(principal, eventId)
    return NextResponse.json(data, { status: 200, headers: NO_STORE })
  } catch (err) {
    return mapErr(err, 'Unable to load event media.')
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ eventId: string }> },
) {
  try {
    const principal = await getCurrentPrincipal()
    const { eventId } = await context.params
    const body = await request.json()
    const media = await addEventMediaService(principal, { ...body, eventId })
    return NextResponse.json({ media }, { status: 201, headers: NO_STORE })
  } catch (err) {
    return mapErr(err, 'Unable to add event media.')
  }
}
