'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Check, ExternalLink, GitBranch, RefreshCw, Search, Unlink, X } from 'lucide-react'
import type { GitHubConnectionSummary } from '@/lib/server/github/service'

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

export function GitHubConnectionPanel({
  target,
  returnTo,
  connection,
}: {
  target: 'STUDENT' | 'FACULTY'
  returnTo: string
  connection: GitHubConnectionSummary
}) {
  const router = useRouter()
  const [pickerOpen, setPickerOpen] = useState(false)
  const [disconnectOpen, setDisconnectOpen] = useState(false)
  const [loadingRepos, setLoadingRepos] = useState(false)
  const [importing, setImporting] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)
  const [repos, setRepos] = useState<PickerRepo[]>([])
  const [languages, setLanguages] = useState<string[]>([])
  const [search, setSearch] = useState('')
  const [language, setLanguage] = useState('')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [feedback, setFeedback] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function loadRepos(q = search, lang = language, page = 1) {
    setLoadingRepos(true)
    setError(null)
    try {
      const sp = new URLSearchParams()
      if (q.trim()) sp.set('q', q.trim())
      if (lang) sp.set('language', lang)
      sp.set('page', String(page))
      const res = await fetch(`/api/github/repositories?${sp.toString()}`)
      const json = (await res.json()) as {
        error?: string
        items?: PickerRepo[]
        languages?: string[]
      }
      if (!res.ok) throw new Error(json.error || 'Unable to load repositories.')
      setRepos(json.items ?? [])
      if (json.languages) setLanguages(json.languages)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load repositories.')
    } finally {
      setLoadingRepos(false)
    }
  }

  async function handleImport() {
    if (selectedIds.length === 0) return
    setImporting(true)
    setError(null)
    try {
      const chosen = repos
        .filter((r) => selectedIds.includes(r.repoId))
        .map((r) => ({
          repoId: r.repoId,
          title: r.suggestedTitle,
          description: r.description,
          homepage: r.homepage,
        }))
      const res = await fetch('/api/github/repositories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target, repos: chosen }),
      })
      const json = (await res.json()) as {
        error?: string
        imported?: string[]
        skipped?: Array<{ repoId: string; reason: string }>
      }
      if (!res.ok) throw new Error(json.error || 'Import failed.')
      const impCount = json.imported?.length ?? 0
      const skipCount = json.skipped?.length ?? 0
      setFeedback(`Imported ${impCount} project${impCount === 1 ? '' : 's'}${skipCount > 0 ? ` (${skipCount} skipped)` : ''} in private review state.`)
      setSelectedIds([])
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
              {connection.connected
                ? 'Import personally owned public repositories into your portfolio. Manual projects remain available.'
                : 'Read-only public authorization only. Never requests private repos, write access, or passwords.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!connection.connected ? (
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
                  setPickerOpen(true)
                  void loadRepos('', '', 1)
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

      {feedback && (
        <p role="status" className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
          {feedback}
        </p>
      )}
      {error && !pickerOpen && !disconnectOpen && (
        <p role="alert" className="text-xs font-medium text-destructive">
          {error}
        </p>
      )}

      {/* Repository Picker Modal */}
      {pickerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Import GitHub repositories">
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-2xl border border-border bg-popover p-5 text-popover-foreground shadow-xl">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-border">
              <div>
                <h3 className="text-base font-semibold">Import Owned Public Repositories</h3>
                <p className="text-xs text-muted-foreground">
                  Only your own public non-fork repositories are eligible. Imported items start in private review.
                </p>
              </div>
              <button type="button" onClick={() => setPickerOpen(false)} aria-label="Close picker" className="rounded-lg p-1.5 hover:bg-muted">
                <X size={16} />
              </button>
            </div>

            <div className="my-3 flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[180px]">
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void loadRepos(search, language, 1) }}
                  placeholder="Search by repository name or description…"
                  className="min-h-[36px] w-full rounded-xl border border-input bg-background px-3 text-xs"
                />
              </div>
              <select
                value={language}
                onChange={(e) => {
                  const nextLang = e.target.value
                  setLanguage(nextLang)
                  void loadRepos(search, nextLang, 1)
                }}
                aria-label="Filter by language"
                className="min-h-[36px] rounded-xl border border-input bg-background px-2.5 text-xs"
              >
                <option value="">All languages</option>
                {languages.map((l) => (
                  <option key={l} value={l}>{l}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void loadRepos(search, language, 1)}
                disabled={loadingRepos}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-border px-3 text-xs font-medium hover:bg-muted"
              >
                {loadingRepos ? <RefreshCw size={12} className="animate-spin" /> : <Search size={12} />} Search
              </button>
            </div>

            {error && <p role="alert" className="mb-2 text-xs text-destructive">{error}</p>}

            <div className="flex-1 overflow-y-auto divide-y divide-border rounded-xl border border-border">
              {loadingRepos ? (
                <div className="p-6 text-center text-xs text-muted-foreground">Loading repositories…</div>
              ) : repos.length === 0 ? (
                <div className="p-6 text-center text-xs text-muted-foreground">No eligible owned public repositories match this filter.</div>
              ) : (
                repos.map((r) => {
                  const checked = selectedIds.includes(r.repoId)
                  return (
                    <label
                      key={r.repoId}
                      className={`flex items-start gap-3 px-3 py-2.5 text-xs ${r.alreadyImported ? 'opacity-60' : 'cursor-pointer hover:bg-muted/40'}`}
                    >
                      <input
                        type="checkbox"
                        disabled={r.alreadyImported}
                        checked={checked}
                        onChange={(e) =>
                          setSelectedIds((prev) =>
                            e.target.checked ? [...prev, r.repoId] : prev.filter((id) => id !== r.repoId),
                          )
                        }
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

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
              <span className="text-xs text-muted-foreground">{selectedIds.length} selected</span>
              <div className="flex gap-2">
                {selectedIds.length > 0 && (
                  <button type="button" onClick={() => setSelectedIds([])} className="rounded-xl border border-border px-3 py-1.5 text-xs hover:bg-muted">
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  disabled={selectedIds.length === 0 || importing}
                  onClick={() => void handleImport()}
                  className="rounded-xl bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
                >
                  {importing ? 'Importing…' : `Import Selected (${selectedIds.length})`}
                </button>
              </div>
            </div>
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
