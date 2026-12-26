'use client'

import { useRouter } from 'next/navigation'
import { useRef, useState } from 'react'
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  GitBranch,
  RefreshCw,
  Search,
  Unlink,
  X,
} from 'lucide-react'
import type { GitHubConnectionSummary } from '@/lib/server/github/service'
import { analyzeSelectedGitHubRepo } from '@/app/actions/github-enrichment'

interface PickerRepo {
  repoId: string
  name: string
  suggestedTitle: string
  description: string | null
  htmlUrl: string
  homepage: string | null
  language: string | null
  topics: string[]
  isArchived: boolean
  updatedAt: string
  alreadyImported: boolean
}

interface ReviewDraft {
  repoId: string
  name: string
  title: string
  description: string
  techStack: string
  homepage: string
  visibilityState: 'PRIVATE_REVIEW' | 'PROFILE_VISIBLE'
  includeInResume: boolean
  isFeatured: boolean
  analysisStatus: 'idle' | 'analyzing' | 'done' | 'error'
  analysisError?: string
  descriptionSource?: string
  techSource?: string
  // H02: Per-field edit flags so delayed extraction responses never overwrite user edits.
  titleEdited?: boolean
  descriptionEdited?: boolean
  techEdited?: boolean
  homepageEdited?: boolean
  // Fix 2: Separate original GitHub extraction snapshot from editable draft values.
  baselineDescription: string | null
  baselineTechStack: string[]
}

interface ImportResultItem {
  repoId: string
  repoName: string
  projectId: string
  visibilityState: 'PRIVATE_REVIEW' | 'PROFILE_VISIBLE'
  includeInResume: boolean
  isFeatured: boolean
  featuredDeclinedReason?: 'FEATURED_LIMIT_REACHED'
}

interface ImportSkippedItem {
  repoId: string
  repoName?: string
  reasonCode?: string
  reason: string
  suggestedAction?: 'VIEW_PROJECT' | 'RELINK_GITHUB' | 'RETRY'
  existingProjectId?: string
}

interface ImportSummaryState {
  tone: 'success' | 'warning' | 'neutral'
  headline: string
  detail?: string
  importedItems: ImportResultItem[]
  skipped: ImportSkippedItem[]
  featuredLimitReachedCount: number
  retryableDrafts: Record<string, ReviewDraft>
}

export function GitHubConnectionPanel({
  target,
  returnTo,
  connection,
  disconnectOnly = false,
  contributionsEnabled = true,
}: {
  target: 'STUDENT' | 'FACULTY'
  returnTo: string
  connection: GitHubConnectionSummary
  disconnectOnly?: boolean
  contributionsEnabled?: boolean
}) {
  const router = useRouter()
  const [pickerOpen, setPickerOpen] = useState(false)
  const [step, setStep] = useState<'select' | 'review'>('select')
  const [disconnectOpen, setDisconnectOpen] = useState(false)
  const [loadingRepos, setLoadingRepos] = useState(false)
  const [importing, setImporting] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)
  const [savingPrefs, setSavingPrefs] = useState(false)
  const [refreshingGraph, setRefreshingGraph] = useState(false)

  const [repos, setRepos] = useState<PickerRepo[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [hasMoreUpstream, setHasMoreUpstream] = useState(false)
  const [languages, setLanguages] = useState<string[]>([])
  const [search, setSearch] = useState('')
  const [language, setLanguage] = useState('')
  const [sort, setSort] = useState<'updated' | 'name'>('updated')
  const [filter, setFilter] = useState<'all' | 'available' | 'imported' | 'archived'>('all')

  // Persistent selection across pages and searches
  const [selectedDrafts, setSelectedDrafts] = useState<Record<string, ReviewDraft>>({})
  const [analyzingProgress, setAnalyzingProgress] = useState<{ done: number; total: number } | null>(null)
  const cancelAnalysisRef = useRef(false)
  const analysisRunIdRef = useRef(0)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [importSummary, setImportSummary] = useState<ImportSummaryState | null>(null)
  const [skippedExpanded, setSkippedExpanded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const selectedList = Object.values(selectedDrafts)
  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  async function loadRepos(opts?: {
    q?: string
    lang?: string
    sortBy?: 'updated' | 'name'
    filterBy?: 'all' | 'available' | 'imported' | 'archived'
    targetPage?: number
  }) {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    const q = opts?.q ?? search
    const lang = opts?.lang ?? language
    const sortBy = opts?.sortBy ?? sort
    const filterBy = opts?.filterBy ?? filter
    const targetPage = opts?.targetPage ?? 1

    setLoadingRepos(true)
    setError(null)
    try {
      const sp = new URLSearchParams()
      if (q.trim()) sp.set('q', q.trim())
      if (lang) sp.set('language', lang)
      sp.set('sort', sortBy)
      sp.set('filter', filterBy)
      sp.set('page', String(targetPage))

      const res = await fetch(`/api/github/repositories?${sp.toString()}`, {
        signal: controller.signal,
      })
      const json = (await res.json()) as {
        error?: string
        items?: PickerRepo[]
        total?: number
        page?: number
        pageSize?: number
        hasMoreUpstream?: boolean
        languages?: string[]
      }
      if (!res.ok) throw new Error(json.error || 'Unable to load repositories.')
      setRepos(json.items ?? [])
      setTotal(json.total ?? 0)
      setPage(json.page ?? targetPage)
      setPageSize(json.pageSize ?? 20)
      setHasMoreUpstream(Boolean(json.hasMoreUpstream))
      if (json.languages) setLanguages(json.languages)
    } catch (err) {
      if ((err as Error).name === 'AbortError') return
      setError(err instanceof Error ? err.message : 'Unable to load repositories.')
    } finally {
      if (abortRef.current === controller) setLoadingRepos(false)
    }
  }

  function toggleRepo(r: PickerRepo) {
    setSelectedDrafts((prev) => {
      const next = { ...prev }
      if (next[r.repoId]) {
        delete next[r.repoId]
      } else {
        next[r.repoId] = {
          repoId: r.repoId,
          name: r.name,
          title: r.suggestedTitle,
          description: r.description ?? '',
          techStack: r.language ?? '',
          homepage: r.homepage ?? '',
          visibilityState: 'PRIVATE_REVIEW',
          includeInResume: false,
          isFeatured: false,
          analysisStatus: 'idle',
          descriptionSource: r.description ? 'From GitHub' : undefined,
          techSource: r.language ? 'From GitHub' : undefined,
          baselineDescription: r.description ?? null,
          baselineTechStack: r.language ? [r.language] : [],
        }
      }
      return next
    })
  }

  function updateDraft(repoId: string, patch: Partial<ReviewDraft>) {
    setSelectedDrafts((prev) => ({
      ...prev,
      [repoId]: { ...prev[repoId], ...patch },
    }))
  }

  async function analyzeOneRepo(repoId: string, runId?: number) {
    updateDraft(repoId, { analysisStatus: 'analyzing', analysisError: undefined })
    try {
      const res = await analyzeSelectedGitHubRepo(repoId)
      // H02: Ignore late responses from cancelled or superseded analysis runs.
      if (runId !== undefined && analysisRunIdRef.current !== runId) return
      if (!res.ok || !res.extraction) {
        setSelectedDrafts((prev) => {
          if (!prev[repoId]) return prev
          return {
            ...prev,
            [repoId]: {
              ...prev[repoId],
              analysisStatus: 'error',
              analysisError: res.error || 'Unable to analyze repository.',
            },
          }
        })
        return
      }
      const ex = res.extraction
      const extractedTechs = [...new Set(ex.technologies.map((t) => t.name))]
      setSelectedDrafts((prev) => {
        const cur = prev[repoId]
        // H02: Never restore removed repositories.
        if (!cur) return prev
        return {
          ...prev,
          [repoId]: {
            ...cur,
            title: cur.titleEdited ? cur.title : cur.title || ex.title.value,
            description: cur.descriptionEdited ? cur.description : ex.description.value ?? cur.description,
            techStack: cur.techEdited
              ? cur.techStack
              : extractedTechs.length > 0
                ? extractedTechs.join(', ')
                : cur.techStack,
            homepage: cur.homepageEdited ? cur.homepage : ex.liveDemoUrl.value ?? cur.homepage,
            analysisStatus: 'done',
            analysisError: undefined,
            descriptionSource: cur.descriptionEdited
              ? cur.descriptionSource
              : ex.description.source === 'README'
                ? 'From README'
                : 'From GitHub',
            techSource: cur.techEdited
              ? cur.techSource
              : extractedTechs.length > 0
                ? 'From dependencies'
                : cur.techSource,
            baselineDescription: ex.description.value ?? cur.baselineDescription,
            baselineTechStack: extractedTechs.length > 0 ? extractedTechs : cur.baselineTechStack,
          },
        }
      })
    } catch {
      if (runId !== undefined && analysisRunIdRef.current !== runId) return
      setSelectedDrafts((prev) => {
        if (!prev[repoId]) return prev
        return {
          ...prev,
          [repoId]: {
            ...prev[repoId],
            analysisStatus: 'error',
            analysisError: 'Analysis failed. You can retry or continue with basic metadata.',
          },
        }
      })
    }
  }

  async function startReviewWithAnalysis() {
    setError(null)
    setStep('review')
    const toAnalyze = selectedList.filter((d) => d.analysisStatus === 'idle').map((d) => d.repoId)
    if (toAnalyze.length === 0) return
    const runId = ++analysisRunIdRef.current
    cancelAnalysisRef.current = false
    setAnalyzingProgress({ done: 0, total: toAnalyze.length })
    let completed = 0
    for (const id of toAnalyze) {
      if (cancelAnalysisRef.current || analysisRunIdRef.current !== runId) break
      await analyzeOneRepo(id, runId)
      completed++
      if (analysisRunIdRef.current === runId) {
        setAnalyzingProgress({ done: completed, total: toAnalyze.length })
      }
    }
    if (analysisRunIdRef.current === runId) {
      setAnalyzingProgress(null)
    }
  }

  async function handleImport() {
    if (selectedList.length === 0) return
    setImporting(true)
    setError(null)
    try {
      const payloadRepos = selectedList.map((d) => {
        const seen = new Set<string>()
        const dedupedTech: string[] = []
        for (const raw of d.techStack.split(',')) {
          const t = raw.trim()
          if (!t) continue
          const k = t.toLowerCase()
          if (!seen.has(k)) {
            seen.add(k)
            dedupedTech.push(t)
          }
        }
        return {
          repoId: d.repoId,
          title: d.title.trim() || d.name,
          description: d.description.trim() || null,
          techStack: dedupedTech,
          homepage: d.homepage.trim() || null,
          visibilityState: d.visibilityState,
          includeInResume: d.visibilityState === 'PROFILE_VISIBLE' ? d.includeInResume : false,
          isFeatured: d.visibilityState === 'PROFILE_VISIBLE' ? d.isFeatured : false,
          baselineDescription: d.baselineDescription,
          baselineTechStack: d.baselineTechStack,
        }
      })
      const overLimitRepo = payloadRepos.find((r) => r.techStack.length > 12)
      if (overLimitRepo) {
        throw new Error(
          `${overLimitRepo.title} has ${overLimitRepo.techStack.length} technologies (maximum 12). Remove extras before importing.`,
        )
      }
      const res = await fetch('/api/github/repositories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target, repos: payloadRepos }),
      })
      const json = (await res.json()) as {
        error?: string
        imported?: string[]
        importedItems?: ImportResultItem[]
        skipped?: ImportSkippedItem[]
        summary?: {
          importedCount: number
          skippedCount: number
          failedCount: number
          profileVisibleCount: number
          privateReviewCount: number
          resumeIncludedCount: number
          featuredCount: number
          featuredLimitReachedCount: number
        }
      }
      if (!res.ok) throw new Error(json.error || 'Import failed.')

      const items = json.importedItems ?? []
      const skippedItems = json.skipped ?? []
      const impCount = json.summary?.importedCount ?? items.length
      const attnCount = skippedItems.length
      const visibleCount = json.summary?.profileVisibleCount ?? items.filter((i) => i.visibilityState === 'PROFILE_VISIBLE').length
      const privateCount = json.summary?.privateReviewCount ?? items.filter((i) => i.visibilityState === 'PRIVATE_REVIEW').length
      const resumeCount = json.summary?.resumeIncludedCount ?? items.filter((i) => i.includeInResume).length
      const featuredCount = json.summary?.featuredCount ?? items.filter((i) => i.isFeatured).length
      const featuredLimitReachedCount =
        json.summary?.featuredLimitReachedCount ??
        items.filter((i) => i.featuredDeclinedReason === 'FEATURED_LIMIT_REACHED').length

      const docLabel = target === 'FACULTY' ? 'Academic CV' : 'Resume'
      const detailParts: string[] = []
      if (impCount > 0) {
        if (visibleCount > 0) detailParts.push(`${visibleCount} visible on your profile`)
        if (privateCount > 0) detailParts.push(`${privateCount} in private review`)
        if (resumeCount > 0) detailParts.push(`${resumeCount} in ${docLabel}`)
        if (featuredCount > 0) detailParts.push(`${featuredCount} featured`)
      }

      let tone: ImportSummaryState['tone'] = 'success'
      let headline = ''
      if (impCount === 0) {
        tone = 'warning'
        headline = 'No new projects were imported.'
      } else if (attnCount > 0) {
        tone = 'warning'
        headline = `${impCount} project${impCount === 1 ? '' : 's'} imported. ${attnCount} project${attnCount === 1 ? ' needs' : 's need'} your attention.`
      } else {
        tone = 'success'
        headline = `${impCount} project${impCount === 1 ? '' : 's'} imported successfully.`
      }

      // Preserve reviewed drafts ONLY for retryable skipped repos so retry never re-imports successes.
      const retryableDrafts: Record<string, ReviewDraft> = {}
      for (const s of skippedItems) {
        if (s.suggestedAction === 'RETRY' && selectedDrafts[s.repoId]) {
          retryableDrafts[s.repoId] = selectedDrafts[s.repoId]
        }
      }

      setFeedback(null)
      setImportSummary({
        tone,
        headline,
        detail: detailParts.length > 0 ? detailParts.join(' · ') : undefined,
        importedItems: items,
        skipped: skippedItems,
        featuredLimitReachedCount,
        retryableDrafts,
      })
      setSkippedExpanded(impCount === 0 && attnCount > 0)
      setSelectedDrafts({})
      setStep('select')
      setPickerOpen(false)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.')
    } finally {
      setImporting(false)
    }
  }

  async function handleDisconnect() {
    setDisconnecting(true)
    setError(null)
    try {
      const res = await fetch('/api/github/disconnect', { method: 'POST' })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || 'Disconnect failed.')
      setDisconnectOpen(false)
      setFeedback('GitHub disconnected. Existing imported projects are preserved.')
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Disconnect failed.')
    } finally {
      setDisconnecting(false)
    }
  }

  async function togglePreference(
    key: 'showContributionGraph' | 'showContributionTotal' | 'showActiveDays' | 'showProfileLink',
    value: boolean,
  ) {
    setSavingPrefs(true)
    setError(null)
    try {
      const res = await fetch('/api/github/preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [key]: value }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || 'Unable to update preference.')
      setFeedback('GitHub display preference updated.')
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update preference.')
    } finally {
      setSavingPrefs(false)
    }
  }

  async function refreshContributionGraph() {
    setRefreshingGraph(true)
    setError(null)
    try {
      const res = await fetch('/api/github/preferences', { method: 'POST' })
      const json = (await res.json()) as {
        error?: string
        calendar?: unknown
        stale?: boolean
        refreshed?: boolean
      }
      if (!res.ok) throw new Error(json.error || 'Unable to refresh contribution graph.')
      if (json.refreshed) {
        setFeedback('Contribution graph refreshed.')
      } else if (json.stale && json.calendar) {
        setFeedback('GitHub is currently unavailable — showing cached contribution data.')
      } else if (!json.calendar) {
        setError('Contribution graph data is currently unavailable.')
      } else {
        setFeedback('Showing current contribution data.')
      }
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to refresh contribution graph.')
    } finally {
      setRefreshingGraph(false)
    }
  }

  return (
    <section className="rounded-2xl border border-border bg-card p-4 space-y-3" aria-label="GitHub account connection">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted text-foreground">
            <GitBranch size={18} aria-hidden="true" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-foreground">GitHub Account</h2>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  connection.connected
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : connection.state === 'RECONNECT_REQUIRED'
                      ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                      : 'bg-muted text-muted-foreground'
                }`}
              >
                {connection.connected
                  ? `Connected${connection.githubLogin ? ` · @${connection.githubLogin}` : ''}`
                  : connection.state === 'RECONNECT_REQUIRED'
                    ? 'Reconnect required'
                    : 'Not connected'}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {disconnectOnly
                ? 'GitHub access is currently restricted for this account. You may disconnect and remove stored credentials at any time; previously imported projects are preserved.'
                : connection.connected
                  ? 'Import personally owned public repositories into your portfolio. Manual projects remain available.'
                  : 'Read-only public authorization only. Never requests private repos, write access, or passwords.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {disconnectOnly ? (
            <button
              type="button"
              onClick={() => setDisconnectOpen(true)}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-destructive/30 px-2.5 text-xs font-medium text-destructive hover:bg-destructive/10"
            >
              <Unlink size={12} /> Disconnect
            </button>
          ) : !connection.connected ? (
            <a
              href={`/api/github/connect?returnTo=${encodeURIComponent(returnTo)}`}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:opacity-90"
            >
              <GitBranch size={14} /> {connection.state === 'RECONNECT_REQUIRED' ? 'Reconnect GitHub' : 'Connect GitHub'}
            </a>
          ) : (
            <>
              {connection.githubProfileUrl && (
                <a
                  href={connection.githubProfileUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-border px-2.5 text-xs font-medium hover:bg-muted"
                >
                  Profile <ExternalLink size={12} />
                </a>
              )}
              <button
                type="button"
                onClick={() => {
                  setStep('select')
                  setPickerOpen(true)
                  void loadRepos({ q: '', lang: '', sortBy: 'updated', filterBy: 'all', targetPage: 1 })
                }}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-primary px-3 text-xs font-semibold text-primary-foreground hover:opacity-90"
              >
                Import Projects
              </button>
              <button
                type="button"
                onClick={() => setDisconnectOpen(true)}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-destructive/30 px-2.5 text-xs font-medium text-destructive hover:bg-destructive/10"
              >
                <Unlink size={12} /> Disconnect
              </button>
            </>
          )}
        </div>
      </div>

      {/* Contribution Graph Preferences (default OFF; hidden when contribution flag is disabled) */}
      {!disconnectOnly && contributionsEnabled && connection.connected && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-muted/20 px-3 py-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                disabled={savingPrefs}
                checked={connection.showContributionGraph}
                onChange={(e) => void togglePreference('showContributionGraph', e.target.checked)}
              />
              <span>Show contribution graph</span>
            </label>
            {connection.showContributionGraph && (
              <>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={savingPrefs}
                    checked={connection.showContributionTotal}
                    onChange={(e) => void togglePreference('showContributionTotal', e.target.checked)}
                  />
                  <span>Total</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={savingPrefs}
                    checked={connection.showActiveDays}
                    onChange={(e) => void togglePreference('showActiveDays', e.target.checked)}
                  />
                  <span>Active days</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={savingPrefs}
                    checked={connection.showProfileLink}
                    onChange={(e) => void togglePreference('showProfileLink', e.target.checked)}
                  />
                  <span>Profile link</span>
                </label>
              </>
            )}
          </div>
          {connection.showContributionGraph && (
            <button
              type="button"
              disabled={refreshingGraph}
              onClick={() => void refreshContributionGraph()}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2 py-1 text-[11px] font-medium hover:bg-muted disabled:opacity-50"
            >
              <RefreshCw size={11} className={refreshingGraph ? 'animate-spin' : ''} />
              {refreshingGraph ? 'Refreshing…' : 'Refresh'}
            </button>
          )}
        </div>
      )}

      {importSummary && (
        <div
          role="status"
          aria-live="polite"
          className={`rounded-xl border px-3 py-2.5 text-xs space-y-2 ${
            importSummary.tone === 'success'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200'
              : importSummary.tone === 'warning'
                ? 'border-amber-500/30 bg-amber-500/10 text-amber-950 dark:text-amber-200'
                : 'border-border bg-muted/40 text-foreground'
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="font-semibold break-words">{importSummary.headline}</p>
              {importSummary.detail && (
                <p className="text-[11px] opacity-90 break-words">{importSummary.detail}</p>
              )}
              {importSummary.featuredLimitReachedCount > 0 && (
                <p className="text-[11px] opacity-90">
                  {importSummary.featuredLimitReachedCount === 1
                    ? 'Your six featured project slots are already occupied.'
                    : `${importSummary.featuredLimitReachedCount} projects could not be featured because all six featured slots are occupied.`}{' '}
                  <a href="#projects-list" className="underline font-medium">
                    Manage Featured Projects
                  </a>
                </p>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {importSummary.skipped.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSkippedExpanded((v) => !v)}
                  aria-expanded={skippedExpanded}
                  className="rounded-lg border border-current/25 px-2 py-1 text-[11px] font-medium hover:bg-black/5 dark:hover:bg-white/5"
                >
                  {skippedExpanded ? 'Hide details' : `View details (${importSummary.skipped.length})`}
                </button>
              )}
              <button
                type="button"
                onClick={() => setImportSummary(null)}
                aria-label="Dismiss import summary"
                className="rounded-lg p-1 hover:bg-black/5 dark:hover:bg-white/5"
              >
                <X size={13} />
              </button>
            </div>
          </div>

          {skippedExpanded && importSummary.skipped.length > 0 && (
            <ul className="space-y-1.5 border-t border-current/15 pt-2">
              {importSummary.skipped.map((s) => {
                const retryDraft = importSummary.retryableDrafts[s.repoId]
                const baseHref = target === 'FACULTY' ? '/faculty/projects' : '/student/projects'
                return (
                  <li key={`${s.repoId}-${s.reasonCode ?? 'skip'}`} className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="min-w-0 flex-1">
                      <strong className="break-all">{s.repoName || `Repository #${s.repoId}`}</strong>
                      <span className="opacity-85"> — {s.reason}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {s.existingProjectId && (
                        <a
                          href={`${baseHref}#project-${s.existingProjectId}`}
                          className="rounded-md border border-current/25 px-2 py-0.5 font-medium hover:bg-black/5 dark:hover:bg-white/5"
                        >
                          View Project
                        </a>
                      )}
                      {s.suggestedAction === 'RELINK_GITHUB' && s.existingProjectId && (
                        <a
                          href={`${baseHref}#project-${s.existingProjectId}`}
                          className="rounded-md border border-current/25 bg-background/60 px-2 py-0.5 font-semibold hover:bg-background"
                        >
                          Relink GitHub
                        </a>
                      )}
                      {s.suggestedAction === 'RETRY' && retryDraft && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedDrafts({ [s.repoId]: retryDraft })
                            setStep('review')
                            setPickerOpen(true)
                          }}
                          className="rounded-md border border-current/25 bg-background/60 px-2 py-0.5 font-semibold hover:bg-background"
                        >
                          Retry
                        </button>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
      {feedback && (
        <p role="status" aria-live="polite" className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
          {feedback}
        </p>
      )}
      {error && !pickerOpen && !disconnectOpen && (
        <p role="alert" className="text-xs font-medium text-destructive">
          {error}
        </p>
      )}

      {/* Repository Picker & Editable Review Modal */}
      {pickerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Import GitHub repositories">
          <div className="flex max-h-[88vh] w-full max-w-2xl flex-col rounded-2xl border border-border bg-popover p-5 text-popover-foreground shadow-xl">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-border">
              <div>
                <h3 className="text-base font-semibold">
                  {step === 'select' ? 'Select Owned Public Repositories' : `Review & Edit (${selectedList.length})`}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {step === 'select'
                    ? 'Personally owned public non-fork repositories only. Selection persists across pages and searches.'
                    : 'Customize titles, descriptions, tech stack, and demo links before confirming import.'}
                </p>
              </div>
              <button type="button" onClick={() => setPickerOpen(false)} aria-label="Close picker" className="rounded-lg p-1.5 hover:bg-muted">
                <X size={16} />
              </button>
            </div>

            {step === 'select' ? (
              <>
                <div className="my-3 flex flex-wrap items-center gap-2">
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') void loadRepos({ q: search, targetPage: 1 }) }}
                    placeholder="Search name or description…"
                    className="min-h-[36px] flex-1 min-w-[160px] rounded-xl border border-input bg-background px-3 text-xs"
                  />
                  <select
                    value={language}
                    onChange={(e) => {
                      const nextLang = e.target.value
                      setLanguage(nextLang)
                      void loadRepos({ lang: nextLang, targetPage: 1 })
                    }}
                    aria-label="Filter by language"
                    className="min-h-[36px] rounded-xl border border-input bg-background px-2 text-xs"
                  >
                    <option value="">All languages</option>
                    {languages.map((l) => (
                      <option key={l} value={l}>{l}</option>
                    ))}
                  </select>
                  <select
                    value={sort}
                    onChange={(e) => {
                      const nextSort = e.target.value === 'name' ? 'name' : 'updated'
                      setSort(nextSort)
                      void loadRepos({ sortBy: nextSort, targetPage: 1 })
                    }}
                    aria-label="Sort repositories"
                    className="min-h-[36px] rounded-xl border border-input bg-background px-2 text-xs"
                  >
                    <option value="updated">Recently updated</option>
                    <option value="name">Alphabetical</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => void loadRepos({ q: search, targetPage: 1 })}
                    disabled={loadingRepos}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-border px-3 text-xs font-medium hover:bg-muted"
                  >
                    {loadingRepos ? <RefreshCw size={12} className="animate-spin" /> : <Search size={12} />} Search
                  </button>
                </div>

                <div className="mb-2 flex flex-wrap gap-1">
                  {(['all', 'available', 'imported', 'archived'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => {
                        setFilter(f)
                        void loadRepos({ filterBy: f, targetPage: 1 })
                      }}
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium capitalize ${
                        filter === f
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-background text-muted-foreground hover:bg-muted'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>

                {error && <p role="alert" className="mb-2 text-xs text-destructive">{error}</p>}

                <div className="flex-1 overflow-y-auto divide-y divide-border rounded-xl border border-border">
                  {loadingRepos ? (
                    <div className="p-6 text-center text-xs text-muted-foreground">Loading repositories…</div>
                  ) : repos.length === 0 ? (
                    <div className="p-6 text-center text-xs text-muted-foreground">No eligible repositories match this filter.</div>
                  ) : (
                    repos.map((r) => {
                      const checked = Boolean(selectedDrafts[r.repoId])
                      return (
                        <label
                          key={r.repoId}
                          className={`flex items-start gap-3 px-3 py-2.5 text-xs ${r.alreadyImported ? 'opacity-60' : 'cursor-pointer hover:bg-muted/40'}`}
                        >
                          <input
                            type="checkbox"
                            disabled={r.alreadyImported}
                            checked={checked}
                            onChange={() => toggleRepo(r)}
                            className="mt-0.5"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <strong className="text-foreground">{r.name}</strong>
                              {r.language && <span className="rounded bg-muted px-1.5 py-0.5 text-[10px]">{r.language}</span>}
                              {r.isArchived && <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-800 dark:text-amber-300">Archived</span>}
                              {r.alreadyImported && (
                                <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-300">
                                  <Check size={10} /> Imported
                                </span>
                              )}
                            </div>
                            {r.description && <p className="mt-0.5 line-clamp-1 text-muted-foreground">{r.description}</p>}
                          </div>
                        </label>
                      )
                    })
                  )}
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border text-xs">
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <span>
                      Page {page}/{totalPages} ({total}{hasMoreUpstream ? '+' : ''} repos) · {selectedList.length} selected
                    </span>
                    {totalPages > 1 && (
                      <div className="inline-flex gap-1">
                        <button
                          type="button"
                          disabled={page <= 1 || loadingRepos}
                          onClick={() => void loadRepos({ targetPage: page - 1 })}
                          aria-label="Previous page"
                          className="rounded border border-border p-1 hover:bg-muted disabled:opacity-40"
                        >
                          <ChevronLeft size={13} />
                        </button>
                        <button
                          type="button"
                          disabled={page >= totalPages || loadingRepos}
                          onClick={() => void loadRepos({ targetPage: page + 1 })}
                          aria-label="Next page"
                          className="rounded border border-border p-1 hover:bg-muted disabled:opacity-40"
                        >
                          <ChevronRight size={13} />
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="flex gap-2">
                    {selectedList.length > 0 && (
                      <button type="button" onClick={() => setSelectedDrafts({})} className="rounded-xl border border-border px-3 py-1.5 text-xs hover:bg-muted">
                        Clear
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={selectedList.length === 0}
                      onClick={() => void startReviewWithAnalysis()}
                      className="rounded-xl bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
                    >
                      Analyze &amp; Review ({selectedList.length})
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <>
                {error && <p role="alert" className="my-2 text-xs text-destructive">{error}</p>}
                {analyzingProgress && (
                  <div className="my-2 flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/30 px-3 py-2 text-xs">
                    <span className="inline-flex items-center gap-2">
                      <RefreshCw size={12} className="animate-spin" />
                      Analyzing {Math.min(analyzingProgress.done + 1, analyzingProgress.total)} of {analyzingProgress.total} repositories…
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        analysisRunIdRef.current++
                        cancelAnalysisRef.current = true
                        setAnalyzingProgress(null)
                      }}
                      className="text-[11px] font-medium text-muted-foreground hover:text-foreground"
                    >
                      Cancel
                    </button>
                  </div>
                )}
                <div className="my-3 flex-1 overflow-y-auto space-y-3">
                  {selectedList.map((d) => (
                    <div key={d.repoId} className="rounded-xl border border-border bg-muted/20 p-3 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <strong className="text-foreground">{d.name}</strong>
                          {d.analysisStatus === 'analyzing' && (
                            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">Analyzing…</span>
                          )}
                          {d.descriptionSource && (
                            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">{d.descriptionSource}</span>
                          )}
                          {d.techSource && (
                            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">{d.techSource}</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          {d.analysisStatus === 'error' && (
                            <button
                              type="button"
                              onClick={() => void analyzeOneRepo(d.repoId)}
                              className="text-[11px] font-medium text-primary hover:underline"
                            >
                              Retry
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDrafts((prev) => {
                                const next = { ...prev }
                                delete next[d.repoId]
                                return next
                              })
                            }}
                            className="text-[11px] text-muted-foreground hover:text-destructive"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                      {d.analysisError && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-300">
                          {d.analysisError} You can continue with basic metadata.
                        </p>
                      )}
                      <input
                        value={d.title}
                        onChange={(e) => updateDraft(d.repoId, { title: e.target.value, titleEdited: true })}
                        placeholder="Project title"
                        className="min-h-[34px] w-full rounded-lg border border-input bg-background px-2.5 text-xs"
                      />
                      <textarea
                        value={d.description}
                        onChange={(e) =>
                          updateDraft(d.repoId, {
                            description: e.target.value,
                            descriptionEdited: true,
                            descriptionSource: 'Manually entered',
                          })
                        }
                        placeholder="Project description"
                        rows={2}
                        className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs"
                      />
                      <div className="grid gap-2 sm:grid-cols-2">
                        <input
                          value={d.techStack}
                          onChange={(e) =>
                            updateDraft(d.repoId, {
                              techStack: e.target.value,
                              techEdited: true,
                              techSource: 'Manually entered',
                            })
                          }
                          placeholder="Tech stack (comma separated)"
                          className="min-h-[34px] rounded-lg border border-input bg-background px-2.5 text-xs"
                        />
                        <input
                          value={d.homepage}
                          onChange={(e) => updateDraft(d.repoId, { homepage: e.target.value, homepageEdited: true })}
                          placeholder="Live demo URL (https://…)"
                          className="min-h-[34px] rounded-lg border border-input bg-background px-2.5 text-xs"
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px]">
                        <select
                          value={d.visibilityState}
                          onChange={(e) => {
                            const nextVis =
                              e.target.value === 'PROFILE_VISIBLE' ? 'PROFILE_VISIBLE' : 'PRIVATE_REVIEW'
                            updateDraft(d.repoId, {
                              visibilityState: nextVis,
                              ...(nextVis === 'PRIVATE_REVIEW'
                                ? { includeInResume: false, isFeatured: false }
                                : {}),
                            })
                          }}
                          className="rounded-lg border border-input bg-background px-2 py-1 text-[11px]"
                        >
                          <option value="PRIVATE_REVIEW">Private review</option>
                          <option value="PROFILE_VISIBLE">Show on profile</option>
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            updateDraft(d.repoId, {
                              visibilityState: 'PROFILE_VISIBLE',
                              includeInResume: true,
                            })
                          }
                          className="rounded-lg border border-border bg-background px-2 py-1 text-[11px] hover:bg-muted"
                        >
                          Profile + {target === 'FACULTY' ? 'CV' : 'Resume'}
                        </button>
                        {d.visibilityState === 'PROFILE_VISIBLE' && (
                          <>
                            <label className="inline-flex items-center gap-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={d.includeInResume}
                                onChange={(e) =>
                                  updateDraft(d.repoId, { includeInResume: e.target.checked })
                                }
                              />
                              <span>Include in {target === 'FACULTY' ? 'Academic CV' : 'Resume'}</span>
                            </label>
                            <label className="inline-flex items-center gap-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={d.isFeatured}
                                onChange={(e) =>
                                  updateDraft(d.repoId, { isFeatured: e.target.checked })
                                }
                              />
                              <span>Feature (max 6)</span>
                            </label>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="mt-2 flex items-center justify-between gap-2 pt-2 border-t border-border">
                  <button
                    type="button"
                    onClick={() => setStep('select')}
                    className="inline-flex items-center gap-1 rounded-xl border border-border px-3 py-1.5 text-xs hover:bg-muted"
                  >
                    <ArrowLeft size={13} /> Back
                  </button>
                  <button
                    type="button"
                    disabled={
                      selectedList.length === 0 ||
                      importing ||
                      analyzingProgress !== null ||
                      selectedList.some((d) => d.analysisStatus === 'analyzing')
                    }
                    onClick={() => void handleImport()}
                    className="rounded-xl bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
                  >
                    {analyzingProgress !== null
                      ? 'Analyzing…'
                      : importing
                        ? 'Importing…'
                        : `Confirm Import (${selectedList.length})`}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Disconnect Confirmation Modal */}
      {disconnectOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Disconnect GitHub account">
          <div className="w-full max-w-md space-y-3 rounded-2xl border border-border bg-popover p-5 text-popover-foreground shadow-xl">
            <h3 className="text-base font-semibold">Disconnect GitHub account?</h3>
            <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">
              <li>Existing imported projects remain intact.</li>
              <li>Stored reusable GitHub credentials are removed immediately.</li>
              <li>Future synchronization stops and the contribution widget is hidden.</li>
            </ul>
            {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDisconnectOpen(false)} className="rounded-xl border border-border px-3 py-1.5 text-xs">
                Cancel
              </button>
              <button
                type="button"
                disabled={disconnecting}
                onClick={() => void handleDisconnect()}
                className="rounded-xl bg-destructive px-3 py-1.5 text-xs font-semibold text-destructive-foreground disabled:opacity-50"
              >
                {disconnecting ? 'Disconnecting…' : 'Confirm Disconnect'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
