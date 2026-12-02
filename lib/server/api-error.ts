import { NextResponse } from 'next/server'
import { AuthenticationRequiredError } from './action-guard'
import { AuthorizationError } from './authorization'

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

function isInternalError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  if (
    error instanceof TypeError ||
    error instanceof ReferenceError ||
    error instanceof RangeError ||
    error instanceof URIError ||
    error instanceof EvalError
  ) {
    return true
  }
  if (error.name.startsWith('Prisma') || error.constructor?.name?.startsWith('Prisma')) {
    return true
  }
  const code = (error as { code?: unknown }).code
  if (typeof code === 'string' && code.length > 0) {
    return true
  }
  return false
}

function isSafeClientMessage(message: string): boolean {
  if (!message || message.length > 300) return false
  return !UNSAFE_ERROR_PATTERNS.some((pattern) => pattern.test(message))
}

/**
 * Maps authentication (401), authorization (403), and validation/domain errors (400 or statusCode)
 * consistently across API route handlers without leaking internal details, SQL, paths, stacks, or secrets.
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

  const explicitStatus =
    error && typeof error === 'object' && 'statusCode' in error && typeof error.statusCode === 'number'
      ? error.statusCode
      : undefined

  if (isInternalError(error) || (explicitStatus !== undefined && explicitStatus >= 500)) {
    return NextResponse.json({ error: fallbackMessage }, { status: explicitStatus && explicitStatus >= 500 ? explicitStatus : 500 })
  }

  if (error instanceof Error && error.name === 'ZodError' && 'issues' in error && Array.isArray((error as { issues?: unknown[] }).issues)) {
    const first = (error as { issues: Array<{ message?: unknown }> }).issues[0]
    const zodMsg = typeof first?.message === 'string' && isSafeClientMessage(first.message) ? first.message : fallbackMessage
    return NextResponse.json({ error: zodMsg }, { status: 400 })
  }

  const status = explicitStatus ?? defaultStatus
  const message = error instanceof Error && isSafeClientMessage(error.message) ? error.message : fallbackMessage
  return NextResponse.json({ error: message }, { status: error instanceof Error && !isSafeClientMessage(error.message) ? 500 : status })
}
