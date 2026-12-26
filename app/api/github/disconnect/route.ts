import { NextResponse } from 'next/server'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { AuthenticationRequiredError } from '@/lib/server/action-guard'
import { AuthorizationError } from '@/lib/server/authorization'
import { ClientError } from '@/lib/server/api-error'
import { canUserDisconnectGitHub } from '@/lib/server/github/config'
import { disconnectGitHubAccount } from '@/lib/server/github/service'

export const dynamic = 'force-dynamic'

export async function POST() {
  try {
    const principal = await getCurrentPrincipal()
    if (!canUserDisconnectGitHub(principal)) {
      return NextResponse.json({ error: 'GitHub integration is currently disabled.' }, { status: 403 })
    }
    const result = await disconnectGitHubAccount(principal)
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
    return NextResponse.json({ error: 'Unable to disconnect GitHub account.' }, { status: 500 })
  }
}
