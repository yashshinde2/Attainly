import { NextResponse } from 'next/server'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { AuthenticationRequiredError } from '@/lib/server/action-guard'
import { AuthorizationError } from '@/lib/server/authorization'
import { ClientError } from '@/lib/server/api-error'
import { getAdminSystemHealth } from '@/lib/server/services/system-health'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const principal = await getCurrentPrincipal()
    const health = await getAdminSystemHealth(principal)
    return NextResponse.json(health, {
      status: 200,
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } catch (err) {
    if (err instanceof AuthenticationRequiredError) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 })
    }
    if (err instanceof AuthorizationError) {
      return NextResponse.json({ error: 'Administrator access required.' }, { status: 403 })
    }
    if (err instanceof ClientError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode })
    }
    return NextResponse.json({ error: 'Unable to load system health summary.' }, { status: 500 })
  }
}
