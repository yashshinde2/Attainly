'use client'

import Link from 'next/link'
import { useEffect } from 'react'

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    // Log minimal digest without exposing PII or credentials
    console.error('Attainly route error boundary:', error.digest ?? error.name)
  }, [error])

  const msg = error.message?.toLowerCase() ?? ''
  const isAuthError =
    msg.includes('authentication') || msg.includes('sign in') || msg.includes('password change')
  const isPermissionError =
    msg.includes('permission') || msg.includes('forbidden') || msg.includes('outside your assigned')

  return (
    <main className="mx-auto flex min-h-[70dvh] w-full max-w-lg flex-col items-center justify-center px-6 py-12 text-center">
      <div className="w-full rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">
          {isAuthError ? 'Session Required' : isPermissionError ? 'Access Restricted' : 'Unexpected Error'}
        </p>
        <h1 className="mt-2 text-xl font-bold text-foreground">
          {isAuthError
            ? 'Please sign in to continue'
            : isPermissionError
              ? 'You do not have access to this page'
              : 'Something went wrong loading this page'}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {isAuthError
            ? 'Your session may have expired or requires re-authentication.'
            : isPermissionError
              ? 'This section is restricted to authorized institutional roles.'
              : 'A temporary server or connection issue prevented this view from loading. Your saved data is safe.'}
        </p>
        {error.digest && (
          <p className="mt-3 font-mono text-[11px] text-muted-foreground">Reference: {error.digest}</p>
        )}
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          {!isAuthError && (
            <button
              type="button"
              onClick={() => reset()}
              className="min-h-11 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:opacity-90"
            >
              Try again
            </button>
          )}
          <Link
            href={isAuthError ? '/login' : '/'}
            className="inline-flex min-h-11 items-center rounded-xl border border-border bg-background px-4 py-2 text-xs font-semibold text-foreground hover:bg-muted"
          >
            {isAuthError ? 'Sign in again' : 'Return to Home'}
          </Link>
        </div>
      </div>
    </main>
  )
}
