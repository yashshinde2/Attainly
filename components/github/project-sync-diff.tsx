'use client'

import { useState } from 'react'
import type { RefreshImportedProjectResult } from '@/app/actions/github-enrichment'
import { applyImportedProjectUpdates } from '@/app/actions/github-enrichment'

export type TechSyncMode = 'keep' | 'merge' | 'replace'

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
  const [applyDesc, setApplyDesc] = useState(
    result.descriptionDiff?.decision === 'GITHUB_UPDATED',
  )
  const [techMode, setTechMode] = useState<TechSyncMode>('keep')
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const currentTechs = result.currentTechStack ?? []
  const suggestedTechs = result.suggestedTechs ?? []
  const mergedTechs = [...new Set([...currentTechs, ...suggestedTechs])].slice(0, 12)

  async function handleApply() {
    if (!result.syncVersion) {
      setError('Missing synchronization version. Please check for updates again.')
      return
    }
    setApplying(true)
    setError(null)
    try {
      const nextTechStack =
        techMode === 'merge'
          ? mergedTechs
          : techMode === 'replace'
            ? suggestedTechs.slice(0, 12)
            : undefined

      const out = await applyImportedProjectUpdates({
        sourceId,
        expectedSyncVersion: result.syncVersion,
        ...(applyDesc ? { description: result.descriptionDiff?.latest ?? null } : {}),
        ...(nextTechStack !== undefined ? { techStack: nextTechStack } : {}),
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
      <div className="font-semibold text-foreground">
        Compare updates for {result.repoName}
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
          <div className="text-muted-foreground">
            <strong>Current stack:</strong> {currentTechs.length > 0 ? currentTechs.join(', ') : '—'}
          </div>
          <div className="text-foreground">
            <strong>Detected:</strong> {suggestedTechs.join(', ')}
          </div>
          <div className="flex flex-wrap gap-3 pt-0.5">
            {([
              ['keep', 'Keep current'],
              ['merge', 'Add new'],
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
          disabled={applying || (!applyDesc && techMode === 'keep')}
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
