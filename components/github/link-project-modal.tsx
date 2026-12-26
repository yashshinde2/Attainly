'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeft, ChevronLeft, ChevronRight, GitBranch, RefreshCw, X } from 'lucide-react'
import {
  analyzeSelectedGitHubRepo,
  linkManualProjectToGitHub,
} from '@/app/actions/github-enrichment'
import type { RepositoryExtractionResult } from '@/lib/server/github/extractor'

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
  label = 'Link GitHub',
}: {
  target: 'STUDENT' | 'FACULTY'
  projectId: string
  projectTitle: string
  label?: string
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<'select' | 'confirm'>('select')
  const [loading, setLoading] = useState(false)
  const [analyzing, setAnalyzing] = useState(false)
  const [linking, setLinking] = useState(false)
  const [repos, setRepos] = useState<LinkableRepo[]>([])
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [pageSize, setPageSize] = useState(20)
  const [search, setSearch] = useState('')
  const [selectedRepo, setSelectedRepo] = useState<LinkableRepo | null>(null)
  const [extraction, setExtraction] = useState<RepositoryExtractionResult | null>(null)
  // G03: Explicit consent required — default to PRIVATE_REVIEW & excluded from documents.
  const [showOnProfile, setShowOnProfile] = useState(false)
  const [includeInDoc, setIncludeInDoc] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  async function loadRepos(q = '', targetPage = 1) {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ filter: 'available', page: String(targetPage) })
      if (q.trim()) qs.set('q', q.trim())
      const res = await fetch(`/api/github/repositories?${qs.toString()}`)
      const json = (await res.json()) as {
        error?: string
        items?: LinkableRepo[]
        total?: number
        page?: number
        pageSize?: number
      }
      if (!res.ok) throw new Error(json.error || 'Connect your GitHub account first.')
      setRepos((json.items ?? []).filter((r) => !r.alreadyImported))
      setTotal(json.total ?? 0)
      setPage(json.page ?? targetPage)
      setPageSize(json.pageSize ?? 20)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load repositories.')
    } finally {
      setLoading(false)
    }
  }

  async function handleSelectForReview(repo: LinkableRepo) {
    setSelectedRepo(repo)
    setExtraction(null)
    setShowOnProfile(false)
    setIncludeInDoc(false)
    setStep('confirm')
    setAnalyzing(true)
    setError(null)
    try {
      const res = await analyzeSelectedGitHubRepo(repo.repoId)
      if (res.ok && res.extraction) {
        setExtraction(res.extraction)
      }
    } finally {
      setAnalyzing(false)
    }
  }

  async function handleConfirmLink() {
    if (!selectedRepo) return
    setLinking(true)
    setError(null)
    try {
      const res = await linkManualProjectToGitHub({
        target,
        projectId,
        repoId: selectedRepo.repoId,
        visibilityState: showOnProfile ? 'PROFILE_VISIBLE' : 'PRIVATE_REVIEW',
        includeInResume: showOnProfile ? includeInDoc : false,
      })
      if (!res.ok) {
        setError(res.error || 'Unable to link repository.')
        return
      }
      setOpen(false)
      setStep('select')
      setSelectedRepo(null)
      router.refresh()
    } finally {
      setLinking(false)
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setStep('select')
          setSelectedRepo(null)
          setOpen(true)
          void loadRepos('', 1)
        }}
        className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-border px-2 text-[11px] font-medium text-foreground hover:bg-muted"
      >
        <GitBranch size={11} /> {label}
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Link GitHub repository"
        >
          <div className="w-full max-w-lg max-h-[82vh] flex flex-col rounded-2xl border border-border bg-popover p-4 text-popover-foreground shadow-xl">
            <div className="flex items-start justify-between gap-2 pb-2 border-b border-border">
              <div>
                <h3 className="text-sm font-semibold">Link GitHub Repository</h3>
                <p className="text-[11px] text-muted-foreground">
                  Attaches repository provenance to <strong>{projectTitle}</strong> without changing existing evidence or project ID.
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

            {step === 'select' ? (
              <>
                <div className="my-3 flex gap-2">
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void loadRepos(search, 1)
                    }}
                    placeholder="Search eligible repositories…"
                    className="min-h-[34px] flex-1 rounded-xl border border-input bg-background px-3 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => void loadRepos(search, 1)}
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
                          onClick={() => void handleSelectForReview(r)}
                          className="shrink-0 rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground"
                        >
                          Review &amp; Link
                        </button>
                      </div>
                    ))
                  )}
                </div>

                <div className="mt-3 flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>Page {page}/{totalPages} ({total} repos)</span>
                  {totalPages > 1 && (
                    <div className="inline-flex gap-1">
                      <button
                        type="button"
                        disabled={page <= 1 || loading}
                        onClick={() => void loadRepos(search, page - 1)}
                        aria-label="Previous page"
                        className="rounded border border-border p-1 hover:bg-muted disabled:opacity-40"
                      >
                        <ChevronLeft size={12} />
                      </button>
                      <button
                        type="button"
                        disabled={page >= totalPages || loading}
                        onClick={() => void loadRepos(search, page + 1)}
                        aria-label="Next page"
                        className="rounded border border-border p-1 hover:bg-muted disabled:opacity-40"
                      >
                        <ChevronRight size={12} />
                      </button>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="my-3 space-y-3 text-xs">
                <div className="rounded-xl border border-border bg-muted/20 p-3 space-y-1.5">
                  <div className="font-semibold text-foreground">{selectedRepo?.name}</div>
                  {analyzing ? (
                    <p className="text-[11px] text-muted-foreground inline-flex items-center gap-1.5">
                      <RefreshCw size={11} className="animate-spin" /> Analyzing repository metadata…
                    </p>
                  ) : extraction ? (
                    <>
                      <p className="text-[11px] text-muted-foreground">
                        <strong>Extracted description:</strong> {extraction.description.value || '—'}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        <strong>Detected technologies:</strong>{' '}
                        {extraction.technologies.length > 0
                          ? extraction.technologies.map((t) => t.name).join(', ')
                          : '—'}
                      </p>
                    </>
                  ) : (
                    <p className="text-[11px] text-muted-foreground">
                      Repository will be linked with your existing manual details preserved.
                    </p>
                  )}
                </div>

                <div className="rounded-xl border border-border bg-background p-3 space-y-2 text-[11px]">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showOnProfile}
                      onChange={(e) => {
                        setShowOnProfile(e.target.checked)
                        if (!e.target.checked) setIncludeInDoc(false)
                      }}
                    />
                    <span>Show this project on my profile (default: Private Review)</span>
                  </label>
                  {showOnProfile && (
                    <label className="flex items-center gap-2 cursor-pointer pl-5">
                      <input
                        type="checkbox"
                        checked={includeInDoc}
                        onChange={(e) => setIncludeInDoc(e.target.checked)}
                      />
                      <span>Include in {target === 'FACULTY' ? 'Academic CV' : 'Resume'}</span>
                    </label>
                  )}
                </div>

                {error && <p role="alert" className="text-xs text-destructive">{error}</p>}

                <div className="flex items-center justify-between pt-2 border-t border-border">
                  <button
                    type="button"
                    onClick={() => setStep('select')}
                    className="inline-flex items-center gap-1 rounded-xl border border-border px-3 py-1.5 text-xs hover:bg-muted"
                  >
                    <ArrowLeft size={12} /> Back
                  </button>
                  <button
                    type="button"
                    disabled={linking || analyzing}
                    onClick={() => void handleConfirmLink()}
                    className="rounded-xl bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
                  >
                    {linking ? 'Linking…' : 'Confirm Link'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  )
}
