import { prisma } from '@/lib/server/db'

interface Bucket {
  count: number
  resetAt: number
}

const buckets = new Map<string, Bucket>()

export interface RateLimitResult {
  allowed: boolean
  remaining: number
  retryAfterSeconds: number
}

export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
): RateLimitResult {
  const now = Date.now()
  if (buckets.size > 10_000) {
    for (const [k, b] of buckets.entries()) {
      if (b.resetAt <= now) buckets.delete(k)
    }
  }

  const existing = buckets.get(key)
  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - 1),
      retryAfterSeconds: 0,
    }
  }

  existing.count += 1
  if (existing.count > maxRequests) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    }
  }

  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - existing.count),
    retryAfterSeconds: 0,
  }
}

export function resetRateLimit(key: string): void {
  buckets.delete(key)
}

/**
 * PostgreSQL-backed shared sliding/fixed-window rate limiter for multi-instance deployments.
 * Falls back to in-memory checkRateLimit if DB is unreachable so auth never crashes on transient pool errors.
 */
export async function checkSharedRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
): Promise<RateLimitResult> {
  try {
    const rows = await prisma.$queryRaw<Array<{ count: number; remainingSeconds: number }>>`
      INSERT INTO "RateLimitBucket" ("key", "count", "resetAt", "updatedAt")
      VALUES (${key}, 1, NOW() + (${windowMs} * interval '1 millisecond'), NOW())
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE
          WHEN "RateLimitBucket"."resetAt" <= NOW() THEN 1
          ELSE "RateLimitBucket"."count" + 1
        END,
        "resetAt" = CASE
          WHEN "RateLimitBucket"."resetAt" <= NOW() THEN NOW() + (${windowMs} * interval '1 millisecond')
          ELSE "RateLimitBucket"."resetAt"
        END,
        "updatedAt" = NOW()
      RETURNING "count", GREATEST(1, CEIL(EXTRACT(EPOCH FROM ("resetAt" - NOW()))))::int AS "remainingSeconds"
    `
    const row = rows[0]
    if (!row) return checkRateLimit(key, maxRequests, windowMs)

    const count = Number(row.count)
    if (count > maxRequests) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Number(row.remainingSeconds)),
      }
    }
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - count),
      retryAfterSeconds: 0,
    }
  } catch {
    return checkRateLimit(key, maxRequests, windowMs)
  }
}

export async function resetSharedRateLimit(key: string): Promise<void> {
  resetRateLimit(key)
  try {
    await prisma.rateLimitBucket.updateMany({
      where: { key },
      data: { count: 0, resetAt: new Date(0), updatedAt: new Date() },
    })
  } catch {
    // Ignore when DB is unavailable in fallback/offline mode
  }
}
