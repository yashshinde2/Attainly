import { NextResponse, type NextRequest } from 'next/server'
import { getCurrentPrincipal } from '@/lib/server/current-principal'
import { AuthenticationRequiredError } from '@/lib/server/action-guard'
import { runGlobalSearch } from '@/lib/server/services/global-search'
import { checkSharedRateLimit } from '@/lib/server/rate-limit'
import { attachServerTiming } from '@/lib/server/server-timing'

export async function GET(request: NextRequest) {
  const t0 = performance.now()
  try {
    const principal = await getCurrentPrincipal()
    const rate = await checkSharedRateLimit(`search:${principal.userId}`, 60, 60_000)
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Too many search requests. Please wait a moment.' },
        { status: 429 },
      )
    }
    const q = request.nextUrl.searchParams.get('q') ?? ''
    const tDb = performance.now()
    const results = await runGlobalSearch(principal, q)
    const dbMs = performance.now() - tDb
    const totalMs = performance.now() - t0
    return attachServerTiming(NextResponse.json({ results }, { status: 200 }), {
      db: dbMs,
      total: totalMs,
    })
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) {
      return NextResponse.json({ error: 'Sign in required.' }, { status: 401 })
    }
    return NextResponse.json({ results: [] }, { status: 200 })
  }
}
