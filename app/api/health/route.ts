import { NextResponse } from 'next/server'
import { prisma } from '@/lib/server/db'
import { validateServerEnv } from '@/lib/server/env'

export const dynamic = 'force-dynamic'

export async function GET() {
  const t0 = performance.now()
  const envCheck = validateServerEnv()

  try {
    await prisma.$queryRaw`SELECT 1`
    const latencyMs = Math.round((performance.now() - t0) * 100) / 100
    return NextResponse.json(
      {
        status: envCheck.ok ? 'ok' : 'degraded',
        database: 'connected',
        latencyMs,
        environment: envCheck.environment,
        missingEnvCount: envCheck.missing.length,
        missingEnvKeys: envCheck.missing,
        timestamp: new Date().toISOString(),
      },
      { status: 200 },
    )
  } catch {
    const latencyMs = Math.round((performance.now() - t0) * 100) / 100
    return NextResponse.json(
      {
        status: 'unhealthy',
        database: 'unreachable',
        latencyMs,
        environment: envCheck.environment,
        timestamp: new Date().toISOString(),
      },
      { status: 503 },
    )
  }
}
