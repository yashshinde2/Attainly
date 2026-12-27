import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { AuthenticationRequiredError } from '@/lib/server/action-guard'
import { AuthorizationError } from '@/lib/server/authorization'
import { ClientError } from '@/lib/server/api-error'
import { listPublicSharingRecordsService } from '@/lib/server/public-verification/policy-service'

export const dynamic = 'force-dynamic'
const NO_STORE = { 'Cache-Control': 'private, no-store, no-cache, must-revalidate' }

export async function GET(request: NextRequest) {
  try {
    const principal = await getCurrentPrincipal()
    const sp = request.nextUrl.searchParams
    const result = await listPublicSharingRecordsService(principal, {
      page: sp.get('page') ?? 1,
      pageSize: sp.get('pageSize') ?? 15,
      status: sp.get('status') ?? 'ALL',
      recordType: sp.get('recordType') ?? undefined,
      search: sp.get('search') ?? undefined,
    })
    return NextResponse.json(result, { status: 200, headers: NO_STORE })
  } catch (err) {
    if (err instanceof AuthenticationRequiredError) return NextResponse.json({ error: 'Authentication required.' }, { status: 401, headers: NO_STORE })
    if (err instanceof AuthorizationError) return NextResponse.json({ error: 'Forbidden.' }, { status: 403, headers: NO_STORE })
    if (err instanceof ClientError) return NextResponse.json({ error: err.message }, { status: err.statusCode, headers: NO_STORE })
    if (err instanceof z.ZodError) return NextResponse.json({ error: err.issues[0]?.message || 'Invalid query.' }, { status: 400, headers: NO_STORE })
    return NextResponse.json({ error: 'Unable to load public sharing records.' }, { status: 500, headers: NO_STORE })
  }
}
