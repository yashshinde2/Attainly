'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { CheckCircle2, Image as ImageIcon, RotateCw, ShieldAlert, Star, Trash2, Upload, X } from 'lucide-react'

interface EvidenceItem {
  id: string
  documentId: string
  pathname: string
  originalFilename: string
  mimeType: string
  sizeBytes: number
  scanStatus: string
  evidenceType: 'CERTIFICATE' | 'EVENT_PHOTO' | 'SUPPORTING_DOCUMENT'
  displayOrder: number
  isCover: boolean
  caption: string | null
  archivedAt: string | null
}

interface EvidencePayload {
  achievement: {
    id: string
    title: string
    version: number
    verificationStatus: string
    rejectionReason: string | null
  }
  evidenceStatus: string
  evidence: EvidenceItem[]
}

const QUARANTINED_STATES = new Set(['INFECTED', 'QUARANTINED', 'REJECTED', 'MALICIOUS'])

function inlineDocUrl(pathname: string): string {
  return `/api/documents?pathname=${encodeURIComponent(pathname)}&disposition=inline`
}

async function uploadDoc(file: File): Promise<{ id: string; originalFilename: string }> {
  const fd = new FormData()
  fd.append('file', file)
  const res = await fetch('/api/documents', { method: 'POST', body: fd })
  const json = (await res.json()) as {
    error?: string
    duplicateDetected?: boolean
    existingDocument?: { id: string; originalFilename: string }
    documentId?: string
    originalFilename?: string
  }
  if (!res.ok) throw new Error(json.error || 'Upload failed.')
  if (json.duplicateDetected && json.existingDocument) {
    return { id: json.existingDocument.id, originalFilename: json.existingDocument.originalFilename }
  }
  if (json.documentId) {
    return { id: json.documentId, originalFilename: json.originalFilename || file.name }
  }
  throw new Error('Server did not return document metadata.')
}

export function AchievementEvidenceManagerModal({
  achievementId,
  onClose,
}: {
  achievementId: string
  onClose: () => void
}) {
  const router = useRouter()
  const [data, setData] = useState<EvidencePayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [rotation, setRotation] = useState(0)

  async function refresh() {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/achievements/${encodeURIComponent(achievementId)}/evidence`)
      const json = (await res.json()) as EvidencePayload & { error?: string }
      if (!res.ok) throw new Error(json.error || 'Unable to load achievement evidence.')
      setData(json)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load achievement evidence.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [achievementId])

  async function handleReplaceCertificate(file: File | undefined) {
    if (!file || !data) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const uploaded = await uploadDoc(file)
      const res = await fetch(`/api/achievements/${encodeURIComponent(achievementId)}/evidence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'REPLACE_CERTIFICATE',
          documentId: uploaded.id,
          expectedVersion: data.achievement.version,
          isResubmission: data.achievement.verificationStatus === 'REJECTED',
        }),
      })
      const json = (await res.json()) as { error?: string; verificationStatus?: string }
      if (!res.ok) throw new Error(json.error || 'Unable to replace certificate.')
      setNotice(
        json.verificationStatus === 'PENDING'
          ? 'Certificate updated and submitted for re-verification.'
          : 'Certificate updated.',
      )
      setRotation(0)
      await refresh()
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to replace certificate.')
    } finally {
      setBusy(false)
    }
  }

  async function handleAddPhoto(file: File | undefined) {
    if (!file || !data) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const uploaded = await uploadDoc(file)
      const res = await fetch(`/api/achievements/${encodeURIComponent(achievementId)}/evidence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'ADD_PHOTO',
          documentId: uploaded.id,
          expectedVersion: data.achievement.version,
        }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || 'Unable to add photograph.')
      setNotice('Event photograph added.')
      await refresh()
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to add photograph.')
    } finally {
      setBusy(false)
    }
  }

  async function handleRemovePhoto(evidenceId: string) {
    if (!data) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`/api/achievements/${encodeURIComponent(achievementId)}/evidence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'REMOVE_PHOTO',
          evidenceId,
          expectedVersion: data.achievement.version,
        }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || 'Unable to remove photograph.')
      setNotice('Photograph removed.')
      await refresh()
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to remove photograph.')
    } finally {
      setBusy(false)
    }
  }

  async function handleSetCover(evidenceId: string) {
    if (!data) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/achievements/${encodeURIComponent(achievementId)}/evidence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'UPDATE_PHOTO',
          evidenceId,
          isCover: true,
          expectedVersion: data.achievement.version,
        }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || 'Unable to update cover photograph.')
      setNotice('Cover photograph updated.')
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to update cover photograph.')
    } finally {
      setBusy(false)
    }
  }

  const activeCert = data?.evidence.find((e) => e.evidenceType === 'CERTIFICATE' && !e.archivedAt)
  const activePhotos = data?.evidence.filter((e) => e.evidenceType === 'EVENT_PHOTO' && !e.archivedAt) ?? []
  const certScan = (activeCert?.scanStatus ?? 'CLEAN').toUpperCase()
  const certBlocked = QUARANTINED_STATES.has(certScan)
  const certPending = certScan === 'PENDING' || certScan === 'SCANNING'

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Manage achievement evidence"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-2xl border border-border bg-popover text-popover-foreground shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold">
              {data?.achievement.title ?? 'Manage Achievement Evidence'}
            </h2>
            {data && (
              <p className="text-[11px] text-muted-foreground">
                Status: {data.achievement.verificationStatus} · Version v{data.achievement.version}
              </p>
            )}
          </div>
          <button type="button" onClick={onClose} aria-label="Close evidence manager" className="rounded-lg p-1.5 hover:bg-muted">
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {error && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-destructive">{error}</p>}
          {notice && !error && <p role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-emerald-800 dark:text-emerald-200">{notice}</p>}

          {data?.achievement.verificationStatus === 'REJECTED' && data.achievement.rejectionReason && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-amber-900 dark:text-amber-200">
              <p className="font-semibold">Reviewer feedback</p>
              <p className="mt-0.5">{data.achievement.rejectionReason}</p>
            </div>
          )}

          {loading ? (
            <p className="text-muted-foreground">Loading evidence…</p>
          ) : data ? (
            <>
              <section className="space-y-2 rounded-xl border border-border bg-muted/10 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">Primary Certificate</span>
                  <label className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-primary px-3 text-[11px] font-semibold text-primary-foreground ${busy ? 'opacity-50 pointer-events-none' : 'cursor-pointer hover:opacity-90'}`}>
                    <Upload size={12} />
                    {data.achievement.verificationStatus === 'REJECTED' ? 'Replace & Resubmit' : 'Replace Certificate'}
                    <input
                      type="file"
                      accept="application/pdf,image/jpeg,image/png,image/webp"
                      className="sr-only"
                      disabled={busy}
                      onChange={(e) => {
                        const f = e.target.files?.[0]
                        e.target.value = ''
                        void handleReplaceCertificate(f)
                      }}
                    />
                  </label>
                </div>

                {activeCert ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-medium truncate">
                        {certBlocked ? <ShieldAlert size={13} className="text-destructive" /> : <CheckCircle2 size={13} className="text-emerald-600" />}
                        {activeCert.originalFilename}
                      </span>
                      {!certBlocked && !certPending && activeCert.mimeType.startsWith('image/') && (
                        <button type="button" onClick={() => setRotation((r) => (r + 90) % 360)} className="rounded border border-border px-2 py-0.5 text-[11px] hover:bg-muted inline-flex items-center gap-1">
                          <RotateCw size={11} /> Rotate
                        </button>
                      )}
                    </div>
                    {certBlocked ? (
                      <p className="text-destructive">This file was quarantined and cannot be previewed.</p>
                    ) : certPending ? (
                      <p className="text-amber-700 dark:text-amber-300">Pending security scan. Inline preview will appear once clean.</p>
                    ) : activeCert.mimeType.startsWith('image/') ? (
                      <div className="flex justify-center rounded-lg border border-border bg-background p-2">
                        <img
                          src={inlineDocUrl(activeCert.pathname)}
                          alt={activeCert.originalFilename}
                          style={{ transform: `rotate(${rotation}deg)` }}
                          className="max-h-56 w-auto object-contain rounded transition-transform"
                        />
                      </div>
                    ) : activeCert.mimeType === 'application/pdf' ? (
                      <iframe
                        src={inlineDocUrl(activeCert.pathname)}
                        title={activeCert.originalFilename}
                        className="h-60 w-full rounded-lg border border-border bg-background"
                      />
                    ) : null}
                  </div>
                ) : (
                  <p className="text-muted-foreground">No structured primary certificate attached yet.</p>
                )}
              </section>

              <section className="space-y-2 rounded-xl border border-border bg-muted/10 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">Event Photographs ({activePhotos.length} of 5)</span>
                  <label className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-[11px] font-medium ${busy || activePhotos.length >= 5 ? 'opacity-50 pointer-events-none' : 'cursor-pointer hover:bg-muted'}`}>
                    <ImageIcon size={12} /> Add Photo
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="sr-only"
                      disabled={busy || activePhotos.length >= 5}
                      onChange={(e) => {
                        const f = e.target.files?.[0]
                        e.target.value = ''
                        void handleAddPhoto(f)
                      }}
                    />
                  </label>
                </div>
                {activePhotos.length === 0 ? (
                  <p className="text-muted-foreground">No optional event photographs attached.</p>
                ) : (
                  <div className="space-y-2">
                    {activePhotos.map((p) => (
                      <div key={p.id} className="flex items-center gap-2.5 rounded-lg border border-border bg-background p-2">
                        <img src={inlineDocUrl(p.pathname)} alt={p.caption || p.originalFilename} className="size-12 rounded object-cover border border-border shrink-0" loading="lazy" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{p.originalFilename}</p>
                          {p.caption && <p className="truncate text-[11px] text-muted-foreground">{p.caption}</p>}
                        </div>
                        <button type="button" disabled={busy} onClick={() => void handleSetCover(p.id)} aria-label="Set as cover photo" className={`rounded border border-border p-1 ${p.isCover ? 'text-amber-600' : 'text-muted-foreground'}`}>
                          <Star size={12} />
                        </button>
                        <button type="button" disabled={busy} onClick={() => void handleRemovePhoto(p.id)} aria-label="Remove photo" className="rounded border border-destructive/30 p-1 text-destructive">
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          ) : null}
        </div>
      </div>
    </div>
  )
}
