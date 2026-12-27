'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'

interface EvidenceResponse {
  achievement: {
    id: string
    title: string
    category?: string
    categoryCode?: string | null
    subcategory?: string | null
    status?: string
    participationLevel?: string | null
    teamType?: string | null
    teamName?: string | null
    result?: string | null
    organizer?: string | null
    description?: string | null
    awardedAt?: string | null
    version: number
    verificationStatus: string
    rejectionReason: string | null
    legacyDocumentUrls: string[]
    studentName?: string
    studentEmail?: string
    enrollmentNumber?: string | null
    departmentName?: string | null
    courseName?: string | null
  }
  evidenceStatus: string
  evidence: Array<{
    id: string
    documentId: string
    pathname: string
    originalFilename: string
    mimeType: string
    sizeBytes: number
    scanStatus?: string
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

function formatDateUtc(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toISOString().slice(0, 10)
}

function formatTimestampUtc(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)} UTC`
}

function docInlineUrl(pathname: string): string {
  return pathname.startsWith('http')
    ? pathname
    : `/api/documents?pathname=${encodeURIComponent(pathname)}&disposition=inline`
}

function docDownloadUrl(pathname: string): string {
  return pathname.startsWith('http')
    ? pathname
    : `/api/documents?pathname=${encodeURIComponent(pathname)}&disposition=attachment`
}

export function AchievementEvidenceViewerModal({
  achievementId,
  onClose,
}: {
  achievementId: string
  onClose: () => void
}) {
  const router = useRouter()
  const [data, setData] = useState<EvidenceResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [zoom, setZoom] = useState(1)
  const [rotation, setRotation] = useState(0)
  const [selectedPhotoIdx, setSelectedPhotoIdx] = useState<number | null>(null)
  const [imgError, setImgError] = useState(false)

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      setError(null)
      setImgError(false)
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
  const archivedCerts = data?.evidence.filter((e) => e.evidenceType === 'CERTIFICATE' && Boolean(e.archivedAt)) ?? []
  const activePhotos = data?.evidence.filter((e) => e.evidenceType === 'EVENT_PHOTO' && !e.archivedAt) ?? []

  const certPath = activeCert?.pathname ?? data?.achievement.legacyDocumentUrls.find((u) => Boolean(u?.trim())) ?? null
  const isExternalLegacy = Boolean(certPath && /^https?:\/\//i.test(certPath))
  const certUrl = certPath ? docInlineUrl(certPath) : null
  const certDlUrl = certPath ? docDownloadUrl(certPath) : null
  const certScan = (activeCert?.scanStatus ?? 'CLEAN').toUpperCase()
  const certQuarantined = ['INFECTED', 'QUARANTINED', 'REJECTED', 'MALICIOUS'].includes(certScan)
  const certPendingScan = certScan === 'PENDING' || certScan === 'SCANNING'
  const certIsImage = activeCert
    ? activeCert.mimeType.toLowerCase().startsWith('image/')
    : Boolean(certPath && /\.(png|jpe?g|webp)$/i.test(certPath))
  const certIsPdf = activeCert
    ? activeCert.mimeType.toLowerCase() === 'application/pdf'
    : Boolean(certPath && /\.pdf$/i.test(certPath))

  const selectedPhoto = selectedPhotoIdx !== null ? activePhotos[selectedPhotoIdx] : null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Achievement evidence viewer"
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col rounded-2xl border border-border bg-popover text-popover-foreground shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold">
              {data?.achievement.title || 'Achievement Evidence'}
            </h2>
            {data && (
              <p className="text-[11px] text-muted-foreground">
                Status: {data.achievement.verificationStatus} · Evidence:{' '}
                {data.evidenceStatus.replaceAll('_', ' ')} · v{data.achievement.version}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              onClose()
              router.refresh()
            }}
            aria-label="Close evidence viewer"
            className="rounded-lg p-1.5 hover:bg-muted"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 grid gap-5 lg:grid-cols-5">
          {loading ? (
            <p className="text-xs text-muted-foreground lg:col-span-5">Loading achievement evidence…</p>
          ) : error ? (
            <p role="alert" className="text-xs text-destructive lg:col-span-5">{error}</p>
          ) : data ? (
            <>
              {/* LEFT: Real Document & Photo Viewer */}
              <div className="space-y-3 lg:col-span-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold">
                    {activeCert ? `Primary Certificate — ${activeCert.originalFilename}` : 'Certificate / Evidence'}
                  </span>
                  {certUrl && (
                    <div className="flex items-center gap-1">
                      <button type="button" onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))} aria-label="Zoom out" className="rounded border border-border p-1 hover:bg-muted"><ZoomOut size={13} /></button>
                      <span className="px-1 text-[11px] text-muted-foreground">{Math.round(zoom * 100)}%</span>
                      <button type="button" onClick={() => setZoom((z) => Math.min(2.5, z + 0.25))} aria-label="Zoom in" className="rounded border border-border p-1 hover:bg-muted"><ZoomIn size={13} /></button>
                      {certIsImage && (
                        <button type="button" onClick={() => setRotation((r) => (r + 90) % 360)} aria-label="Rotate certificate" className="rounded border border-border p-1 hover:bg-muted"><RotateCw size={13} /></button>
                      )}
                      {certDlUrl && (
                        <a href={certDlUrl} aria-label="Download original certificate" className="rounded border border-border p-1 hover:bg-muted"><Download size={13} /></a>
                      )}
                      <a href={certUrl} target="_blank" rel="noreferrer" aria-label="Open certificate in new tab" className="rounded border border-border p-1 hover:bg-muted"><ExternalLink size={13} /></a>
                    </div>
                  )}
                </div>

                {certUrl ? (
                  <div className="overflow-auto rounded-xl border border-border bg-muted/20 p-3 min-h-[260px] flex items-center justify-center">
                    {certQuarantined ? (
                      <div className="text-center text-xs text-destructive space-y-1.5">
                        <p className="font-semibold">Document Quarantined</p>
                        <p>This certificate failed security scanning and cannot be previewed or downloaded.</p>
                      </div>
                    ) : certPendingScan ? (
                      <div className="text-center text-xs text-muted-foreground space-y-2">
                        <p className="font-semibold text-foreground">Pending Security Scan</p>
                        <p>Inline preview is disabled until scanning completes.</p>
                        {certDlUrl && (
                          <a href={certDlUrl} className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 font-medium text-foreground hover:bg-muted">
                            <Download size={12} /> Download Original
                          </a>
                        )}
                      </div>
                    ) : isExternalLegacy ? (
                      <div className="text-center text-xs text-muted-foreground space-y-2">
                        <p>External legacy document link cannot be embedded inline for security reasons.</p>
                        <a href={certUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 font-medium text-foreground hover:bg-muted">
                          <ExternalLink size={12} /> Open External Link
                        </a>
                      </div>
                    ) : certIsImage && !imgError ? (
                      <img
                        src={certUrl}
                        alt={`Certificate for ${data.achievement.title}`}
                        onError={() => setImgError(true)}
                        style={{
                          transform: `scale(${zoom}) rotate(${rotation}deg)`,
                          transformOrigin: 'center center',
                        }}
                        className="max-h-[420px] w-auto object-contain rounded transition-transform duration-150"
                      />
                    ) : certIsPdf ? (
                      <iframe
                        src={certUrl}
                        title={`Certificate PDF for ${data.achievement.title}`}
                        className="h-[420px] w-full rounded bg-background"
                      />
                    ) : (
                      <div className="text-center text-xs text-muted-foreground space-y-2">
                        <p>Preview unavailable for this document.</p>
                        {certDlUrl && (
                          <a href={certDlUrl} className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 font-medium text-foreground hover:bg-muted">
                            <Download size={12} /> Download Original
                          </a>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                    No primary certificate attached.
                  </div>
                )}

                {activePhotos.length > 0 && (
                  <div className="space-y-2 pt-2">
                    <span className="text-xs font-semibold">Event Photographs ({activePhotos.length})</span>
                    <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                      {activePhotos.map((p, idx) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setSelectedPhotoIdx(idx)}
                          className={`group relative aspect-square overflow-hidden rounded-lg border ${
                            p.isCover ? 'border-amber-500 ring-1 ring-amber-500' : 'border-border'
                          }`}
                          aria-label={`View photograph ${idx + 1}: ${p.originalFilename}`}
                        >
                          <img
                            src={docInlineUrl(p.pathname)}
                            alt={p.caption || p.originalFilename}
                            className="size-full object-cover"
                            loading="lazy"
                          />
                          {p.isCover && (
                            <span className="absolute bottom-0.5 left-0.5 rounded bg-amber-600/90 px-1 py-0.5 text-[9px] font-semibold text-white">
                              Cover
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {archivedCerts.length > 0 && (
                  <div className="rounded-lg border border-border/70 bg-muted/10 px-3 py-2 text-[11px] text-muted-foreground">
                    {archivedCerts.length} previous certificate version{archivedCerts.length === 1 ? '' : 's'} archived for audit history.
                  </div>
                )}
              </div>

              {/* RIGHT: Metadata, Warnings & Audit History */}
              <div className="space-y-3 text-xs lg:col-span-2">
                <div className="rounded-xl border border-border bg-muted/15 p-3 space-y-1.5">
                  <h3 className="font-semibold">Record Details</h3>
                  {data.achievement.studentName && (
                    <p><span className="text-muted-foreground">Student:</span> <strong>{data.achievement.studentName}</strong></p>
                  )}
                  {data.achievement.departmentName && (
                    <p><span className="text-muted-foreground">Department:</span> {data.achievement.departmentName}</p>
                  )}
                  {data.achievement.courseName && (
                    <p><span className="text-muted-foreground">Course:</span> {data.achievement.courseName}</p>
                  )}
                  {data.achievement.categoryCode && (
                    <p><span className="text-muted-foreground">Category:</span> {data.achievement.categoryCode}{data.achievement.subcategory ? ` · ${data.achievement.subcategory}` : ''}</p>
                  )}
                  {data.achievement.organizer && (
                    <p><span className="text-muted-foreground">Organizer:</span> {data.achievement.organizer}</p>
                  )}
                  {data.achievement.awardedAt && (
                    <p><span className="text-muted-foreground">Date:</span> {formatDateUtc(data.achievement.awardedAt)}</p>
                  )}
                  {data.achievement.status && (
                    <p><span className="text-muted-foreground">Outcome:</span> {data.achievement.status}{data.achievement.result ? ` · ${data.achievement.result}` : ''}</p>
                  )}
                  {data.achievement.description && (
                    <p className="pt-1 text-muted-foreground">{data.achievement.description}</p>
                  )}
                </div>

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
                  <h3 className="font-semibold">Evidence &amp; Decision History</h3>
                  {data.auditHistory.length === 0 ? (
                    <p className="text-[11px] text-muted-foreground">No structured evidence events recorded yet.</p>
                  ) : (
                    <ul className="space-y-1 max-h-52 overflow-y-auto">
                      {data.auditHistory.map((h) => (
                        <li key={h.id} className="flex items-center justify-between gap-2 rounded-lg border border-border px-2.5 py-1.5 text-[11px]">
                          <span className="font-medium">{h.action.replaceAll('_', ' ')}</span>
                          <span className="text-muted-foreground">{formatTimestampUtc(h.createdAt)}</span>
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

      {/* Selected Photo Fullscreen Lightbox */}
      {selectedPhoto && selectedPhotoIdx !== null && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Event photograph viewer"
        >
          <div className="relative flex max-h-[92vh] w-full max-w-4xl flex-col rounded-2xl bg-popover p-3 shadow-2xl">
            <div className="flex items-center justify-between gap-2 border-b border-border pb-2 text-xs">
              <span className="truncate font-semibold">
                {selectedPhoto.originalFilename} ({selectedPhotoIdx + 1} / {activePhotos.length})
              </span>
              <button type="button" onClick={() => setSelectedPhotoIdx(null)} aria-label="Close photograph viewer" className="rounded-lg p-1 hover:bg-muted">
                <X size={16} />
              </button>
            </div>
            <div className="relative flex flex-1 items-center justify-center p-3">
              <img
                src={docInlineUrl(selectedPhoto.pathname)}
                alt={selectedPhoto.caption || selectedPhoto.originalFilename}
                className="max-h-[72vh] w-auto object-contain rounded"
              />
              {activePhotos.length > 1 && (
                <>
                  <button
                    type="button"
                    aria-label="Previous photograph"
                    onClick={() => setSelectedPhotoIdx((selectedPhotoIdx - 1 + activePhotos.length) % activePhotos.length)}
                    className="absolute left-3 rounded-full bg-background/90 p-2 shadow hover:bg-background"
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <button
                    type="button"
                    aria-label="Next photograph"
                    onClick={() => setSelectedPhotoIdx((selectedPhotoIdx + 1) % activePhotos.length)}
                    className="absolute right-3 rounded-full bg-background/90 p-2 shadow hover:bg-background"
                  >
                    <ChevronRight size={16} />
                  </button>
                </>
              )}
            </div>
            {selectedPhoto.caption && (
              <p className="border-t border-border pt-2 text-center text-xs text-muted-foreground">
                {selectedPhoto.caption}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
