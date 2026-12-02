import { NextResponse } from 'next/server'
import { AuthenticationRequiredError } from './action-guard'
import { AuthorizationError } from './authorization'

/**
 * Maps authentication (401), authorization (403), and validation/domain errors (400 or statusCode)
 * consistently across API route handlers without leaking internal details.
 */
export function apiErrorResponse(error: unknown, fallbackMessage: string, defaultStatus = 400): NextResponse {
  if (error instanceof AuthenticationRequiredError) {
    return NextResponse.json({ error: 'Authentication is required.' }, { status: 401 })
  }
  if (error instanceof AuthorizationError) {
    return NextResponse.json({ error: error.message }, { status: 403 })
  }
  const status =
    error && typeof error === 'object' && 'statusCode' in error && typeof error.statusCode === 'number'
      ? error.statusCode
      : defaultStatus
  const message = error instanceof Error ? error.message : fallbackMessage
  return NextResponse.json({ error: message }, { status })
}
