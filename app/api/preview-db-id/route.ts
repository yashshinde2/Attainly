import { NextResponse, type NextRequest } from 'next/server'
import { isAuthorizedCronRequest } from '@/lib/server/cron-auth'
import { validateServerEnv } from '@/lib/server/env'

export const dynamic = 'force-dynamic'

type DbClassification =
  | 'MUMBAI_PRODUCTION'
  | 'HISTORICAL_TOKYO'
  | 'KNOWN_ISOLATED_TEST'
  | 'UNKNOWN'

function extractSupabaseRef(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl)
    // Direct format: db.<project-ref>.supabase.co
    const directMatch = u.hostname.match(/^db\.([a-z0-9]+)\.supabase\.co$/i)
    if (directMatch?.[1]) return directMatch[1].toLowerCase()
    // Pooled format: <role>.<project-ref>@...pooler.supabase.com
    const userPart = decodeURIComponent(u.username || '')
    const poolMatch = userPart.match(/\.([a-z0-9]{12,})$/i)
    if (poolMatch?.[1]) return poolMatch[1].toLowerCase()
    return null
  } catch {
    return null
  }
}

function classifyDatabase(): DbClassification {
  const raw = process.env.DATABASE_URL ?? process.env.POSTGRES_PRISMA_URL ?? ''
  if (!raw) return 'UNKNOWN'
  const ref = extractSupabaseRef(raw)
  if (!ref) return 'UNKNOWN'
  if (ref.endsWith('fdmn')) return 'MUMBAI_PRODUCTION'
  if (ref.endsWith('fkfx')) return 'HISTORICAL_TOKYO'
  return 'UNKNOWN'
}

export async function GET(request: NextRequest) {
  if (process.env.VERCEL_ENV !== 'preview') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const envCheck = validateServerEnv()
  return NextResponse.json(
    {
      classification: classifyDatabase(),
      environment: envCheck.environment,
      envOk: envCheck.ok,
      missingEnvKeys: envCheck.missing,
    },
    {
      status: 200,
      headers: { 'Cache-Control': 'private, no-store' },
    },
  )
}
