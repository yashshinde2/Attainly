import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { AuthenticationRequiredError } from '@/lib/server/action-guard'
import { AuthorizationError } from '@/lib/server/authorization'
import { ClientError } from '@/lib/server/api-error'
import {
  assertPublicSharingAdminPermission,
  getInstitutionSharingPolicy,
  getPublicSharingGovernanceSummaryService,
  updateInstitutionSharingPolicyService,
} from '@/lib/server/public-verification/policy-service'

export const dynamic = 'force-dynamic'
const NO_STORE = { 'Cache-Control': 'private, no-store, no-cache, must-revalidate' }

function mapErr(err: unknown, fallback: string) {
  if (err instanceof AuthenticationRequiredError) return NextResponse.json({ error: 'Authentication required.' }, { status: 401, headers: NO_STORE })
  if (err instanceof AuthorizationError) return NextResponse.json({ error: 'Forbidden.' }, { status: 403, headers: NO_STORE })
  if (err instanceof ClientError) return NextResponse.json({ error: err.message }, { status: err.statusCode, headers: NO_STORE })
  if (err instanceof z.ZodError) return NextResponse.json({ error: err.issues[0]?.message || 'Invalid policy.' }, { status: 400, headers: NO_STORE })
  return NextResponse.json({ error: fallback }, { status: 500, headers: NO_STORE })
}

export async function GET() {
  try {
    const principal = await getCurrentPrincipal()
    assertPublicSharingAdminPermission(principal)
    const [policy, summary] = await Promise.all([
      getInstitutionSharingPolicy(principal.institutionId),
      getPublicSharingGovernanceSummaryService(principal),
    ])
    return NextResponse.json({ policy, summary }, { status: 200, headers: NO_STORE })
  } catch (err) {
    return mapErr(err, 'Unable to load public sharing policy.')
  }
}

export async function PUT(request: NextRequest) {
  try {
    const principal = await getCurrentPrincipal()
    const body = await request.json()
    const policy = await updateInstitutionSharingPolicyService(principal, body)
    return NextResponse.json({ policy }, { status: 200, headers: NO_STORE })
  } catch (err) {
    return mapErr(err, 'Unable to update public sharing policy.')
  }
}
