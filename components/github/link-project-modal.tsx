'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { GitBranch, RefreshCw, X } from 'lucide-react'
import { linkManualProjectToGitHub } from '@/app/actions/github-enrichment'

interface LinkableRepo {
  repoId: string
  name: string
  language: string | null
  description: string | null
  alreadyImported: boolean
}

export function LinkGitHubProjectButton({
  target,
  projectId,
  projectTitle,
}: {
  target: 'STUDENT' | 'FACULTY'
  projectId: string
  projectTitle: string
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [linkingId, setLinkingId] = useState<string | null>(null)
  const [repos, setRepos] = useState<LinkableRepo[]>([])
  const [search, setSearch] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function loadRepos(q = '') {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ filter: 'available', page: '1' })
      if (q.trim()) qs.set('q', q.trim())
      const res = await fetch(`/api/github/repositories?${qs.toString()}`)
      const json = (await res.json()) as { error?: string; items?: LinkableRepo[] }
      if (!res.ok) throw new Error(json.error || 'Connect your GitHub account first.')
      setRepos((json.items ?? []).filter((r) => !r.alreadyImported))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load repositories.')
    } finally {
      setLoading(false)
    }
  }

  async function handleLink(repoId: string) {
    setLinkingId(repoId)
    setError(null)
    try {
      const res = await linkManualProjectToGitHub({ target, projectId, repoId })
      if (!res.ok) {
        setError(res.error || 'Unable to link repository.')
        return
      }
      setOpen(false)
      router.refresh()
    } finally {
      setLinkingId(null)
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true)
          void loadRepos('')
        }}
        className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-border px-2 text-[11px] font-medium text-foreground hover:bg-muted"
      >
        <GitBranch size={11} /> Link GitHub
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Link GitHub repository"
        >
          <div className="w-full max-w-lg max-h-[80vh] flex flex-col rounded-2xl border border-border bg-popover p-4 text-popover-foreground shadow-xl">
            <div className="flex items-start justify-between gap-2 pb-2 border-b border-border">
              <div>
                <h3 className="text-sm font-semibold">Link GitHub Repository</h3>
                <p className="text-[11px] text-muted-foreground">
                  Attaches repository provenance to <strong>{projectTitle}</strong> without changing your existing evidence or manual details.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close"
                className="rounded-lg p-1 hover:bg-muted"
              >
                <X size={15} />
              </button>
            </div>

            <div className="my-3 flex gap-2">
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void loadRepos(search)
                }}
                placeholder="Search eligible repositories…"
                className="min-h-[34px] flex-1 rounded-xl border border-input bg-background px-3 text-xs"
              />
              <button
                type="button"
                onClick={() => void loadRepos(search)}
                disabled={loading}
                className="rounded-xl border border-border px-3 text-xs hover:bg-muted"
              >
                {loading ? <RefreshCw size={12} className="animate-spin" /> : 'Search'}
              </button>
            </div>

            {error && <p role="alert" className="mb-2 text-xs text-destructive">{error}</p>}

            <div className="flex-1 overflow-y-auto divide-y divide-border rounded-xl border border-border">
              {loading ? (
                <div className="p-5 text-center text-xs text-muted-foreground">Loading repositories…</div>
              ) : repos.length === 0 ? (
                <div className="p-5 text-center text-xs text-muted-foreground">
                  No unlinked eligible public repositories found.
                </div>
              ) : (
                repos.map((r) => (
                  <div key={r.repoId} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-foreground truncate">{r.name}</div>
                      {r.description && (
                        <div className="text-[11px] text-muted-foreground line-clamp-1">
                          {r.description}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={linkingId === r.repoId}
                      onClick={() => void handleLink(r.repoId)}
                      className="shrink-0 rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground disabled:opacity-50"
                    >
                      {linkingId === r.repoId ? 'Linking…' : 'Link'}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
