import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { AuthenticationRequiredError } from '@/lib/server/action-guard'
import { AuthorizationError } from '@/lib/server/authorization'
import { ClientError } from '@/lib/server/api-error'
import {
  enablePublicVerificationService,
  getOwnPublicVerificationStateService,
} from '@/lib/server/public-verification/service'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'private, no-store, no-cache, must-revalidate' }

function mapError(err: unknown, fallback: string) {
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
    return NextResponse.json(
      { error: err.issues[0]?.message || 'Invalid request payload.' },
      { status: 400, headers: NO_STORE },
    )
  }
  return NextResponse.json({ error: fallback }, { status: 500, headers: NO_STORE })
}

export async function GET(request: NextRequest) {
  try {
    const principal = await getCurrentPrincipal()
    const recordType = request.nextUrl.searchParams.get('recordType') ?? ''
    const recordId = request.nextUrl.searchParams.get('recordId') ?? ''
    const result = await getOwnPublicVerificationStateService(principal, { recordType, recordId })
    return NextResponse.json(result, { status: 200, headers: NO_STORE })
  } catch (err) {
    return mapError(err, 'Unable to load sharing settings.')
  }
}

export async function POST(request: NextRequest) {
  try {
    const principal = await getCurrentPrincipal()
    const body = await request.json()
    const share = await enablePublicVerificationService(principal, body)
    return NextResponse.json({ share }, { status: 201, headers: NO_STORE })
  } catch (err) {
    return mapError(err, 'Unable to create verification link.')
  }
}
