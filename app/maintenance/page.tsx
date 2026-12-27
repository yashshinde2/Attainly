import type { Metadata } from 'next'
import { MAINTENANCE_BODY, MAINTENANCE_HEADING } from '@/lib/maintenance-mode'

export const metadata: Metadata = {
  title: 'Scheduled Maintenance — Attainly',
  robots: { index: false, follow: false },
}

export default function MaintenancePage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
      <main className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center shadow-xl">
        <div
          aria-hidden="true"
          className="mx-auto mb-5 flex h-13 w-13 items-center justify-center rounded-xl bg-teal-50 dark:bg-teal-900/30 text-xl font-extrabold text-teal-700 dark:text-teal-300"
        >
          A
        </div>
        <span className="mb-4 inline-block rounded-full bg-teal-50 dark:bg-teal-900/30 px-3 py-1 text-xs font-semibold text-teal-700 dark:text-teal-300">
          Scheduled Maintenance
        </span>
        <h1 className="mb-3 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
          {MAINTENANCE_HEADING}
        </h1>
        <p className="mx-auto mb-6 max-w-sm text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          {MAINTENANCE_BODY}
        </p>
        <a
          href="/"
          className="inline-flex items-center justify-center rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-800 dark:bg-teal-400 dark:text-slate-950 dark:hover:bg-teal-300"
        >
          Try Again
        </a>
        <p className="mt-5 text-xs text-slate-500 dark:text-slate-400">
          Attainly Institutional Academic Platform &middot; HTTP 503
        </p>
      </main>
    </div>
  )
}
