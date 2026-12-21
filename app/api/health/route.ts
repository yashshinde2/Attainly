import { NextResponse, type NextRequest } from 'next/server'
import { prisma } from '@/lib/server/db'
import { isAuthorizedCronRequest } from '@/lib/server/cron-auth'
import { validateServerEnv } from '@/lib/server/env'
import { attachServerTiming } from '@/lib/server/server-timing'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const t0 = performance.now()
  const authorized = isAuthorizedCronRequest(request)
  const envCheck = validateServerEnv()

  try {
    await prisma.$queryRaw`SELECT 1`
    const latencyMs = Math.round((performance.now() - t0) * 100) / 100
    const base = {
      status: envCheck.ok ? 'ok' : 'degraded',
      database: 'connected',
      timestamp: new Date().toISOString(),
    }
    if (!authorized) {
      return attachServerTiming(NextResponse.json(base, { status: 200 }), { db: latencyMs })
    }
    return attachServerTiming(
      NextResponse.json(
        {
          ...base,
          latencyMs,
          environment: envCheck.environment,
          missingEnvCount: envCheck.missing.length,
          missingEnvKeys: envCheck.missing,
          warnings: envCheck.warnings,
        },
        { status: 200 },
      ),
      { db: latencyMs },
    )
  } catch {
    const latencyMs = Math.round((performance.now() - t0) * 100) / 100
    const base = {
      status: 'unhealthy',
      database: 'unreachable',
      timestamp: new Date().toISOString(),
    }
    if (!authorized) {
      return NextResponse.json(base, { status: 503 })
    }
    return NextResponse.json(
      {
        ...base,
        latencyMs,
        environment: envCheck.environment,
      },
      { status: 503 },
    )
  }
}
