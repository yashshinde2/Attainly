'use client'

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <html lang="en">
      <body className="flex min-h-dvh items-center justify-center bg-slate-50 px-6 text-slate-900 dark:bg-slate-950 dark:text-slate-50">
        <main className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
            Attainly Recovery
          </p>
          <h1 className="mt-2 text-xl font-bold">Unable to render application</h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            An unexpected application error occurred. Please retry or return to the login page.
          </p>
          {error.digest && (
            <p className="mt-3 font-mono text-[11px] text-slate-500">Reference: {error.digest}</p>
          )}
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => reset()}
              className="min-h-11 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Try again
            </button>
            <a
              href="/login"
              className="inline-flex min-h-11 items-center rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              Sign in
            </a>
          </div>
        </main>
      </body>
    </html>
  )
}
