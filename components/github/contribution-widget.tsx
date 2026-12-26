'use client'

import type { GitHubContributionCalendar } from '@/lib/server/github/client'

const LEVEL_COLORS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'bg-muted/60',
  1: 'bg-emerald-200 dark:bg-emerald-900',
  2: 'bg-emerald-400 dark:bg-emerald-700',
  3: 'bg-emerald-500 dark:bg-emerald-500',
  4: 'bg-emerald-700 dark:bg-emerald-400',
}

export function GitHubContributionWidget({
  calendar,
  githubLogin,
  githubProfileUrl,
  showTotal = true,
  showActiveDays = true,
  showProfileLink = true,
  fetchedAt,
  stale = false,
}: {
  calendar: GitHubContributionCalendar
  githubLogin: string | null
  githubProfileUrl: string | null
  showTotal?: boolean
  showActiveDays?: boolean
  showProfileLink?: boolean
  fetchedAt?: string | null
  stale?: boolean
}) {
  // Group rolling days into vertical week columns (7 days per column)
  const weeks: Array<typeof calendar.days> = []
  for (let i = 0; i < calendar.days.length; i += 7) {
    weeks.push(calendar.days.slice(i, i + 7))
  }

  return (
    <section
      aria-label="GitHub contribution calendar"
      className="rounded-2xl border border-border bg-card p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          {showTotal && (
            <span className="font-semibold text-foreground">
              {calendar.totalContributions.toLocaleString()} contributions in the last year
            </span>
          )}
          {showActiveDays && (
            <span className="text-muted-foreground">
              {calendar.activeDays} active {calendar.activeDays === 1 ? 'day' : 'days'}
            </span>
          )}
        </div>
        {showProfileLink && githubProfileUrl && githubLogin && (
          <a
            href={githubProfileUrl}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-primary hover:underline"
          >
            @{githubLogin}
          </a>
        )}
      </div>

      <p className="sr-only">
        GitHub contribution summary: {calendar.totalContributions} contributions across{' '}
        {calendar.activeDays} active days over the last 12 months.
      </p>

      <div className="overflow-x-auto pb-1">
        <div className="inline-flex gap-[3px]" role="grid" aria-label="Rolling 12-month contributions">
          {weeks.map((week, wIdx) => (
            <div key={wIdx} className="flex flex-col gap-[3px]" role="row">
              {week.map((day) => (
                <span
                  key={day.date}
                  role="gridcell"
                  title={`${day.date}: ${day.count} contribution${day.count === 1 ? '' : 's'}`}
                  aria-label={`${day.date}: ${day.count} contribution${day.count === 1 ? '' : 's'}`}
                  className={`size-[11px] rounded-[2px] ${LEVEL_COLORS[day.level]}`}
                />
              ))}
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span>
          Public contribution summary only. Not used for grades or placement eligibility.
          {fetchedAt && ` · Updated ${new Date(fetchedAt).toISOString().slice(0, 10)}${stale ? ' (cached)' : ''}`}
        </span>
        <div className="inline-flex items-center gap-1">
          <span>Less</span>
          {([0, 1, 2, 3, 4] as const).map((lvl) => (
            <span key={lvl} className={`size-[10px] rounded-[2px] ${LEVEL_COLORS[lvl]}`} />
          ))}
          <span>More</span>
        </div>
      </div>
    </section>
  )
}
