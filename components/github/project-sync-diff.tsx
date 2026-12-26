'use client'

import { useState } from 'react'
import type { RefreshImportedProjectResult } from '@/app/actions/github-enrichment'
import { applyImportedProjectUpdates } from '@/app/actions/github-enrichment'

export type TechSyncMode = 'keep' | 'merge' | 'replace'
const MAX_TECH_STACK = 12

function dedupeCaseInsensitive(items: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of items) {
    const cleaned = raw.trim()
    if (!cleaned) continue
    const key = cleaned.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      out.push(cleaned)
    }
  }
  return out
}

export function ProjectSyncDiffPanel({
  sourceId,
  result,
  onApplied,
  onCancel,
}: {
  sourceId: string
  result: RefreshImportedProjectResult
  onApplied: (message: string) => void
  onCancel: () => void
}) {
  const currentTechs = result.currentTechStack ?? []
  const removedHistory = new Set((result.removedTechSuggestions ?? []).map((t) => t.toLowerCase()))
  const suggestedTechs = (result.suggestedTechs ?? []).filter(
    (t) => !removedHistory.has(t.toLowerCase()),
  )

  const [applyDesc, setApplyDesc] = useState(
    result.descriptionDiff?.decision === 'GITHUB_UPDATED',
  )
  const [applyLiveDemo, setApplyLiveDemo] = useState(false)
  const [techMode, setTechMode] = useState<TechSyncMode>('keep')
  const [selectedSuggestions, setSelectedSuggestions] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {}
    for (const t of suggestedTechs) init[t] = true
    return init
  })
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const chosenSuggestions = suggestedTechs.filter((t) => selectedSuggestions[t])
  const candidateStack =
    techMode === 'merge'
      ? dedupeCaseInsensitive([...currentTechs, ...chosenSuggestions])
      : techMode === 'replace'
        ? dedupeCaseInsensitive(chosenSuggestions)
        : currentTechs
  const overLimit = techMode !== 'keep' && candidateStack.length > MAX_TECH_STACK
  const unselectedSuggestions = suggestedTechs.filter((t) => !selectedSuggestions[t])

  async function handleApply() {
    if (!result.syncVersion) {
      setError('Missing synchronization version. Please check for updates again.')
      return
    }
    if (overLimit) {
      setError(
        `Maximum ${MAX_TECH_STACK} technologies allowed (${candidateStack.length} selected). Deselect or remove existing items first.`,
      )
      return
    }
    setApplying(true)
    setError(null)
    try {
      const nextTechStack = techMode === 'keep' ? undefined : candidateStack
      const out = await applyImportedProjectUpdates({
        sourceId,
        expectedSyncVersion: result.syncVersion,
        ...(applyDesc ? { description: result.descriptionDiff?.latest ?? null } : {}),
        ...(nextTechStack !== undefined ? { techStack: nextTechStack } : {}),
        ...(techMode !== 'keep' && unselectedSuggestions.length > 0
          ? { removedTechSuggestions: [...(result.removedTechSuggestions ?? []), ...unselectedSuggestions] }
          : {}),
        // G04: Only update liveDemoUrl when explicitly selected by the user.
        ...(applyLiveDemo && result.liveDemoUrl ? { liveDemoUrl: result.liveDemoUrl } : {}),
        ...(result.contentFingerprint ? { contentFingerprint: result.contentFingerprint } : {}),
      })
      if (!out.ok) {
        setError(out.error || 'Unable to apply selected updates.')
        return
      }
      onApplied('Selected GitHub updates applied to your project.')
    } finally {
      setApplying(false)
    }
  }

  return (
    <div className="rounded-lg border border-border bg-card p-3 space-y-2.5 text-[11px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-foreground">
          Compare updates for {result.repoName}
        </span>
        {result.lastCheckedAt && (
          <span className="text-[10px] text-muted-foreground">
            Checked {new Date(result.lastCheckedAt).toLocaleString()}
          </span>
        )}
      </div>

      {result.descriptionDiff?.latest && (
        <div className="rounded-md border border-border/70 bg-muted/20 p-2 space-y-1">
          <div className="text-muted-foreground">
            <strong>Current:</strong> {result.currentDescription || '—'}
          </div>
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={applyDesc}
              onChange={(e) => setApplyDesc(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              <strong>Suggested:</strong> {result.descriptionDiff.latest}
              <span className="ml-1 text-muted-foreground">
                ({result.descriptionDiff.decision})
              </span>
            </span>
          </label>
        </div>
      )}

      {suggestedTechs.length > 0 && (
        <div className="rounded-md border border-border/70 bg-muted/20 p-2 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
            <span>
              <strong>Current stack:</strong> {currentTechs.length > 0 ? currentTechs.join(', ') : '—'}
            </span>
            <span className={overLimit ? 'font-semibold text-destructive' : ''}>
              {candidateStack.length} / {MAX_TECH_STACK}
            </span>
          </div>
          <div className="flex flex-wrap gap-3 pt-0.5">
            {([
              ['keep', 'Keep existing'],
              ['merge', 'Add selected'],
              ['replace', 'Replace'],
            ] as const).map(([val, label]) => (
              <label key={val} className="inline-flex items-center gap-1 cursor-pointer">
                <input
                  type="radio"
                  name={`tech-mode-${sourceId}`}
                  checked={techMode === val}
                  onChange={() => setTechMode(val)}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
          {techMode !== 'keep' && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {suggestedTechs.map((t) => (
                <label
                  key={t}
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={Boolean(selectedSuggestions[t])}
                    onChange={(e) =>
                      setSelectedSuggestions((prev) => ({ ...prev, [t]: e.target.checked }))
                    }
                  />
                  <span>{t}</span>
                </label>
              ))}
            </div>
          )}
          {overLimit && (
            <p className="text-[11px] font-medium text-destructive">
              Maximum {MAX_TECH_STACK} technologies allowed. Deselect items or remove existing technologies before adding more.
            </p>
          )}
        </div>
      )}

      {result.liveDemoUrl && (
        <div className="rounded-md border border-border/70 bg-muted/20 p-2">
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={applyLiveDemo}
              onChange={(e) => setApplyLiveDemo(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              <strong>Live demo URL:</strong> {result.liveDemoUrl}
            </span>
          </label>
        </div>
      )}

      {error && (
        <p role="alert" className="text-[11px] font-medium text-destructive">
          {error}
        </p>
      )}

      <div className="flex flex-wrap gap-2 pt-0.5">
        <button
          type="button"
          disabled={applying || overLimit || (!applyDesc && techMode === 'keep' && !applyLiveDemo)}
          onClick={() => void handleApply()}
          className="rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground disabled:opacity-50"
        >
          {applying ? 'Applying…' : 'Apply Selected Changes'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-border px-2.5 py-1 text-[11px] hover:bg-muted"
        >
          Keep My Information
        </button>
      </div>
    </div>
  )
}
