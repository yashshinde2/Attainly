import { ExternalLink, GitBranch, Star } from 'lucide-react'

export interface ProfileShowcaseProject {
  id: string
  title: string
  description: string | null
  techStack: string[]
  repositoryUrl: string | null
  liveDemoUrl: string | null
  isFeatured: boolean
}

/**
 * Compact shared project showcase for Student & Faculty profiles.
 * Receives ONLY authorized PROFILE_VISIBLE projects (never PRIVATE_REVIEW).
 */
export function ProfileProjectShowcase({
  projects,
  heading = 'Featured & Visible Projects',
}: {
  projects: ProfileShowcaseProject[]
  heading?: string
}) {
  if (projects.length === 0) return null

  const sorted = [...projects].sort((a, b) => Number(b.isFeatured) - Number(a.isFeatured))

  return (
    <section
      className="rounded-2xl border border-border bg-card p-5 space-y-3"
      aria-label={heading}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">{heading}</h2>
        <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
          {sorted.length} {sorted.length === 1 ? 'project' : 'projects'}
        </span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {sorted.map((p) => (
          <article
            key={p.id}
            className="flex flex-col justify-between gap-2 rounded-xl border border-border bg-background p-3.5 text-xs"
          >
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <h3 className="font-semibold text-foreground">{p.title}</h3>
                {p.isFeatured && (
                  <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                    <Star size={10} /> Featured
                  </span>
                )}
              </div>
              {p.description && (
                <p className="line-clamp-2 text-[11px] text-muted-foreground">{p.description}</p>
              )}
              {p.techStack.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {p.techStack.map((t) => (
                    <span
                      key={t}
                      className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-foreground"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              )}
            </div>
            {(p.repositoryUrl || p.liveDemoUrl) && (
              <div className="flex flex-wrap gap-3 pt-1 text-[11px]">
                {p.repositoryUrl && (
                  <a
                    href={p.repositoryUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                  >
                    <GitBranch size={11} /> Repository
                  </a>
                )}
                {p.liveDemoUrl && (
                  <a
                    href={p.liveDemoUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                  >
                    <ExternalLink size={11} /> Live Demo
                  </a>
                )}
              </div>
            )}
          </article>
        ))}
      </div>
    </section>
  )
}
