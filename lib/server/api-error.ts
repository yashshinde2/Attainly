import { NextResponse } from 'next/server'
import { AuthenticationRequiredError } from './action-guard'
import { AuthorizationError } from './authorization'

/**
 * Explicit client-safe validation/domain error whose message may be returned to callers.
 */
export class ClientError extends Error {
  readonly statusCode: number
  readonly expose = true

  constructor(message: string, statusCode = 400) {
    super(message)
    this.name = 'ClientError'
    this.statusCode = statusCode
  }
}

const UNSAFE_ERROR_PATTERNS = [
  /\n\s+at\s+/,
  /\b(SELECT|INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|TRUNCATE)\b/i,
  /\b(FROM|JOIN|WHERE)\s+["`a-zA-Z_]/i,
  /prisma\./i,
  /postgres(ql)?:\/\//i,
  /invalid input syntax for type/i,
  /violates (unique|foreign key|not-null|check) constraint/i,
  /[A-Za-z]:\\/,
  /\/(?:var|home|app|usr|etc|opt|srv|tmp|Users|Windows)\//,
  /node_modules/i,
  /(password|secret|token|api[_-]?key|database_url|bearer)\s*[:=]/i,
]

function isSafeClientMessage(message: string): boolean {
  if (!message || message.length > 300) return false
  return !UNSAFE_ERROR_PATTERNS.some((pattern) => pattern.test(message))
}

/**
 * Maps authentication (401), authorization (403), and explicit client validation errors (400/4xx).
 * Unknown/internal exceptions are sanitized by default to HTTP 500 with `fallbackMessage`.
 */
export function apiErrorResponse(error: unknown, fallbackMessage: string, defaultStatus = 400): NextResponse {
  if (error instanceof AuthenticationRequiredError) {
    return NextResponse.json({ error: 'Authentication is required.' }, { status: 401 })
  }
  if (error instanceof AuthorizationError) {
    return NextResponse.json({ error: error.message }, { status: 403 })
  }
  if (error instanceof SyntaxError) {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 })
  }

  if (
    error instanceof Error &&
    error.name === 'ZodError' &&
    'issues' in error &&
    Array.isArray((error as { issues?: unknown[] }).issues)
  ) {
    const first = (error as { issues: Array<{ message?: unknown }> }).issues[0]
    const zodMsg = typeof first?.message === 'string' && isSafeClientMessage(first.message) ? first.message : fallbackMessage
    return NextResponse.json({ error: zodMsg }, { status: 400 })
  }

  const explicitStatus =
    error && typeof error === 'object' && 'statusCode' in error && typeof error.statusCode === 'number'
      ? error.statusCode
      : undefined
  const isExposedClientError =
    error instanceof ClientError ||
    (error instanceof Error &&
      ((error as { expose?: unknown }).expose === true ||
        (explicitStatus !== undefined && explicitStatus >= 400 && explicitStatus < 500)))

  if (isExposedClientError && error instanceof Error && isSafeClientMessage(error.message)) {
    return NextResponse.json({ error: error.message }, { status: explicitStatus ?? defaultStatus })
  }

  const status = explicitStatus && explicitStatus >= 500 ? explicitStatus : 500
  return NextResponse.json({ error: fallbackMessage }, { status })
}

/**
 * Sanitizes errors caught in Next.js Server Actions so internal SQL/paths/stacks
 * are never leaked to the client while preserving safe domain/validation messages.
 */
export function sanitizeActionError(error: unknown, fallbackMessage: string): string {
  if (error instanceof AuthenticationRequiredError) return 'Authentication is required.'
  if (error instanceof AuthorizationError) return error.message
  if (error instanceof ClientError) return error.message
  if (
    error instanceof Error &&
    error.name === 'ZodError' &&
    'issues' in error &&
    Array.isArray((error as { issues?: unknown[] }).issues)
  ) {
    const first = (error as unknown as { issues: Array<{ message?: string }> }).issues[0]?.message
    if (first && isSafeClientMessage(first)) return first
    return fallbackMessage
  }
  if (error instanceof Error && isSafeClientMessage(error.message)) {
    return error.message
  }
  return fallbackMessage
}
