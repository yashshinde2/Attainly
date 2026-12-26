'use client'

import { useEffect, useState } from 'react'
import { AlertTriangle, FileText, RotateCw, X, ZoomIn, ZoomOut } from 'lucide-react'

interface EvidenceResponse {
  achievement: {
    id: string
    title: string
    version: number
    verificationStatus: string
    rejectionReason: string | null
    legacyDocumentUrls: string[]
  }
  evidenceStatus: string
  evidence: Array<{
    id: string
    documentId: string
    pathname: string
    originalFilename: string
    mimeType: string
    sizeBytes: number
    evidenceType: 'CERTIFICATE' | 'EVENT_PHOTO' | 'SUPPORTING_DOCUMENT'
    displayOrder: number
    isCover: boolean
    caption: string | null
    archivedAt: string | null
  }>
  duplicateWarnings: Array<{
    kind: string
    message: string
    relatedAchievementId?: string
    relatedTitle?: string
  }>
  auditHistory: Array<{
    id: string
    action: string
    createdAt: string
  }>
}

export function AchievementEvidenceViewerModal({
  achievementId,
  onClose,
}: {
  achievementId: string
  onClose: () => void
}) {
  const [data, setData] = useState<EvidenceResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [zoom, setZoom] = useState(1)
  const [rotation, setRotation] = useState(0)

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      setError(null)
      try {
        const res = await fetch(`/api/achievements/${encodeURIComponent(achievementId)}/evidence`)
        const json = (await res.json()) as EvidenceResponse & { error?: string }
        if (!res.ok) throw new Error(json.error || 'Unable to load evidence.')
        if (active) setData(json)
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : 'Unable to load evidence.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => { active = false }
  }, [achievementId])

  const activeCert = data?.evidence.find((e) => e.evidenceType === 'CERTIFICATE' && !e.archivedAt)
  const activePhotos = data?.evidence.filter((e) => e.evidenceType === 'EVENT_PHOTO' && !e.archivedAt) ?? []

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label="Achievement evidence viewer">
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-2xl border border-border bg-popover text-popover-foreground shadow-xl overflow-hidden">
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold">{data?.achievement.title || 'Achievement Evidence'}</h2>
            {data && (
              <p className="text-[11px] text-muted-foreground">
                Status: {data.achievement.verificationStatus} · Evidence: {data.evidenceStatus.replaceAll('_', ' ')}
              </p>
            )}
          </div>
          <button type="button" onClick={onClose} aria-label="Close evidence viewer" className="rounded-lg p-1.5 hover:bg-muted">
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 grid gap-4 md:grid-cols-2">
          {loading ? (
            <p className="text-xs text-muted-foreground md:col-span-2">Loading achievement evidence…</p>
          ) : error ? (
            <p role="alert" className="text-xs text-destructive md:col-span-2">{error}</p>
          ) : data ? (
            <>
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold">Primary Certificate</span>
                  <div className="flex items-center gap-1">
                    <button type="button" onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))} aria-label="Zoom out" className="rounded border border-border p-1 hover:bg-muted"><ZoomOut size={12} /></button>
                    <button type="button" onClick={() => setZoom((z) => Math.min(2, z + 0.25))} aria-label="Zoom in" className="rounded border border-border p-1 hover:bg-muted"><ZoomIn size={12} /></button>
                    <button type="button" onClick={() => setRotation((r) => (r + 90) % 360)} aria-label="Rotate" className="rounded border border-border p-1 hover:bg-muted"><RotateCw size={12} /></button>
                  </div>
                </div>
                {activeCert ? (
                  <div className="rounded-xl border border-border bg-muted/20 p-3 text-xs space-y-2">
                    <div className="flex items-center gap-2" style={{ transform: `scale(${zoom}) rotate(${rotation}deg)`, transformOrigin: 'top left' }}>
                      <FileText size={16} />
                      <span className="truncate font-medium">{activeCert.originalFilename}</span>
                    </div>
                    <p className="text-[11px] text-muted-foreground">{activeCert.mimeType} · {Math.round(activeCert.sizeBytes / 1024)} KB</p>
                  </div>
                ) : data.achievement.legacyDocumentUrls.length > 0 ? (
                  <div className="rounded-xl border border-border bg-muted/20 p-3 text-xs space-y-1">
                    <p className="font-medium">Legacy Unclassified Evidence</p>
                    <p className="text-[11px] text-muted-foreground">{data.achievement.legacyDocumentUrls.length} legacy attachment(s) preserved.</p>
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-border p-4 text-xs text-muted-foreground">
                    No primary certificate attached.
                  </div>
                )}

                {activePhotos.length > 0 && (
                  <div className="space-y-1.5 pt-2">
                    <span className="text-xs font-semibold">Event Photographs ({activePhotos.length})</span>
                    <ul className="space-y-1 text-xs">
                      {activePhotos.map((p) => (
                        <li key={p.id} className="rounded-lg border border-border px-2.5 py-1.5 flex items-center justify-between gap-2">
                          <span className="truncate">{p.originalFilename}</span>
                          {p.isCover && <span className="text-[10px] font-semibold text-amber-700">Cover</span>}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              <div className="space-y-3 text-xs">
                {data.duplicateWarnings.length > 0 && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 space-y-1">
                    <p className="flex items-center gap-1.5 font-semibold text-amber-900 dark:text-amber-200">
                      <AlertTriangle size={13} /> Duplicate Evidence Guidance
                    </p>
                    {data.duplicateWarnings.map((w, i) => (
                      <p key={i} className="text-[11px] text-amber-900/90 dark:text-amber-200/90">{w.message}</p>
                    ))}
                  </div>
                )}

                {data.achievement.rejectionReason && (
                  <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 space-y-1">
                    <p className="font-semibold text-destructive">Previous Feedback</p>
                    <p className="text-[11px]">{data.achievement.rejectionReason}</p>
                  </div>
                )}

                <div className="space-y-1.5">
                  <h3 className="font-semibold">Evidence & Decision History</h3>
                  {data.auditHistory.length === 0 ? (
                    <p className="text-[11px] text-muted-foreground">No structured evidence events recorded yet.</p>
                  ) : (
                    <ul className="space-y-1 max-h-48 overflow-y-auto">
                      {data.auditHistory.map((h) => (
                        <li key={h.id} className="flex items-center justify-between gap-2 rounded-lg border border-border px-2.5 py-1.5 text-[11px]">
                          <span className="font-medium">{h.action.replaceAll('_', ' ')}</span>
                          <span className="text-muted-foreground">{new Date(h.createdAt).toLocaleString()}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  )
}
