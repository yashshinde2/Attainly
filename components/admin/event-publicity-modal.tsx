'use client'

import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, Globe, Image as ImageIcon, ShieldOff, Trophy, X } from 'lucide-react'

interface MediaRow {
  id: string
  mediaUrl: string
  kind: 'POSTER' | 'PHOTO'
  isCover: boolean
  caption: string | null
  altText: string
  approvalStatus: 'PRIVATE' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN'
  consentBasis: string | null
  consentConfirmed: boolean
}

interface WinnerRow {
  id: string
  name: string
  position: string
  teamName: string | null
  publicRecognitionApproved: boolean
  publicDisplayName: string | null
  publicRecognitionConsentAt: string | null
}

export function EventPublicityModal({
  eventId,
  eventTitle,
  eventStatus,
  onClose,
}: {
  eventId: string
  eventTitle: string
  eventStatus: string
  onClose: () => void
}) {
  const [tab, setTab] = useState<'media' | 'winners' | 'registration'>('media')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [media, setMedia] = useState<MediaRow[]>([])
  const [winners, setWinners] = useState<WinnerRow[]>([])
  const [extUrl, setExtUrl] = useState('')
  const [extApproved, setExtApproved] = useState(false)

  // Add media form
  const [newUrl, setNewUrl] = useState('')
  const [newKind, setNewKind] = useState<'POSTER' | 'PHOTO'>('POSTER')
  const [newAlt, setNewAlt] = useState('')
  const [newCaption, setNewCaption] = useState('')
  const [uploading, setUploading] = useState(false)

  // Approval basis state
  const [consentBasis, setConsentBasis] = useState('')
  const [consentChecked, setConsentChecked] = useState(false)

  // Winner documented consent basis
  const [winnerConsentBasis, setWinnerConsentBasis] = useState('')
  const [winnerConsentChecked, setWinnerConsentChecked] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(eventId)}/media`, { cache: 'no-store' })
      const json = (await res.json()) as {
        event?: { externalRegistrationUrl: string | null; externalRegistrationApproved: boolean }
        media?: MediaRow[]
        winners?: WinnerRow[]
        error?: string
      }
      if (!res.ok) throw new Error(json.error || 'Unable to load publicity details.')
      setMedia(json.media ?? [])
      setWinners(json.winners ?? [])
      setExtUrl(json.event?.externalRegistrationUrl ?? '')
      setExtApproved(json.event?.externalRegistrationApproved === true)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load publicity details.')
    } finally {
      setLoading(false)
    }
  }, [eventId])

  useEffect(() => { void load() }, [load])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  async function addMedia(e: React.FormEvent) {
    e.preventDefault()
    if (!newUrl.trim() || busy) return
    setBusy(true); setError(null); setNotice(null)
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(eventId)}/media`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mediaUrl: newUrl.trim(),
          kind: newKind,
          altText: newAlt.trim(),
          caption: newCaption.trim() || null,
        }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || 'Unable to add media.')
      setNewUrl(''); setNewAlt(''); setNewCaption('')
      setNotice('Media added as Private. Confirm consent below to approve for public display.')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add media.')
    } finally {
      setBusy(false)
    }
  }

  async function mediaAction(mediaId: string, action: 'APPROVE' | 'WITHDRAW' | 'REJECT' | 'SET_COVER') {
    if (busy) return
    setBusy(true); setError(null); setNotice(null)
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(eventId)}/media/${encodeURIComponent(mediaId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          action === 'APPROVE'
            ? { action, consentConfirmed: consentChecked, consentBasis: consentBasis.trim() }
            : { action },
        ),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || 'Unable to update media.')
      if (action === 'APPROVE') { setConsentChecked(false); setConsentBasis('') }
      setNotice(`Media updated: ${action.replace(/_/g, ' ').toLowerCase()}.`)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update media.')
    } finally {
      setBusy(false)
    }
  }

  async function handleLocalFiles(files: FileList | null) {
    if (!files || files.length === 0 || busy || uploading) return
    setUploading(true); setError(null); setNotice(null)
    let uploadedCount = 0
    try {
      for (const file of Array.from(files).slice(0, 6)) {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
          throw new Error(`Unsupported image type for "${file.name}". Use JPEG, PNG, or WebP.`)
        }
        const fd = new FormData()
        fd.append('file', file)
        const upRes = await fetch('/api/documents', { method: 'POST', body: fd })
        const upJson = (await upRes.json()) as {
          documentId?: string
          fileUrl?: string
          existingDocument?: { id: string; fileUrl: string }
          error?: string
        }
        if (!upRes.ok) throw new Error(upJson.error || `Upload failed for "${file.name}".`)
        const docId = upJson.documentId ?? upJson.existingDocument?.id ?? null
        const fileUrl = upJson.fileUrl ?? upJson.existingDocument?.fileUrl ?? ''
        if (!docId || !fileUrl) throw new Error('Upload response missing document metadata.')
        const regRes = await fetch(`/api/events/${encodeURIComponent(eventId)}/media`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            documentId: docId,
            mediaUrl: fileUrl.startsWith('/') || fileUrl.startsWith('https://') ? fileUrl : `/api/documents?download=1`,
            kind: newKind,
            altText: newAlt.trim() || file.name.replace(/\.[^.]+$/, ''),
            caption: newCaption.trim() || null,
          }),
        })
        if (!regRes.ok) {
          const rj = (await regRes.json().catch(() => ({}))) as { error?: string }
          throw new Error(rj.error || 'Failed to register uploaded media.')
        }
        uploadedCount += 1
      }
      setNewAlt(''); setNewCaption('')
      setNotice(`${uploadedCount} image${uploadedCount === 1 ? '' : 's'} uploaded as Private. Confirm consent below to approve.`)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload event images.')
    } finally {
      setUploading(false)
    }
  }

  async function toggleWinnerConsent(w: WinnerRow, approved: boolean) {
    if (busy) return
    if (approved && (!winnerConsentChecked || winnerConsentBasis.trim().length < 5)) {
      setError('Document the participant consent basis (min 5 characters) and check the confirmation box before recording winner consent.')
      return
    }
    setBusy(true); setError(null); setNotice(null)
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(eventId)}/publicity`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          participationId: w.id,
          publicRecognitionApproved: approved,
          publicDisplayName: w.publicDisplayName || w.name,
        }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || 'Unable to update winner consent.')
      setNotice(approved ? `${w.name} approved for public winner recognition.` : `${w.name} withdrawn from public winner recognition.`)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update winner consent.')
    } finally {
      setBusy(false)
    }
  }

  async function saveRegistration(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true); setError(null); setNotice(null)
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(eventId)}/publicity`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          externalRegistrationUrl: extUrl.trim() || null,
          externalRegistrationApproved: extApproved,
        }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || 'Unable to save registration settings.')
      setNotice('Registration destination saved.')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save registration settings.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="publicity-modal-title">
      <div className="flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-border bg-background shadow-2xl sm:max-w-2xl sm:rounded-2xl">
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 id="publicity-modal-title" className="text-lg font-bold text-foreground">Event Publicity &amp; Media</h2>
            <p className="truncate text-xs text-muted-foreground">{eventTitle} · {eventStatus}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close publicity dialog" className="flex h-9 w-9 items-center justify-center rounded-xl text-muted-foreground hover:bg-muted">
            <X size={18} />
          </button>
        </header>

        <nav className="flex shrink-0 gap-1 border-b border-border bg-muted/20 px-5 pt-2 sm:px-6" aria-label="Publicity sections">
          {[
            { id: 'media' as const, label: 'Poster & Media', icon: ImageIcon },
            { id: 'winners' as const, label: 'Winner Recognition', icon: Trophy },
            { id: 'registration' as const, label: 'External Registration', icon: Globe },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition ${
                tab === id ? 'border-[#ff5b33] text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              <Icon size={14} /> {label}
            </button>
          ))}
        </nav>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 sm:px-6">
          {error && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</p>}
          {notice && !error && <p role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200">{notice}</p>}

          {loading ? (
            <p className="py-8 text-center text-sm text-muted-foreground">Loading publicity settings…</p>
          ) : tab === 'media' ? (
            <div className="space-y-4">
              <form onSubmit={(e) => void addMedia(e)} className="grid gap-2.5 rounded-xl border border-border bg-muted/20 p-3.5 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <label htmlFor="event-media-file-upload" className="block text-[11px] font-semibold text-foreground">
                    Upload poster or photographs (JPEG, PNG, WebP — max 10 MB each)
                  </label>
                  <input
                    id="event-media-file-upload"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    disabled={busy || uploading}
                    onChange={(e) => {
                      void handleLocalFiles(e.target.files)
                      e.target.value = ''
                    }}
                    className="block w-full rounded-lg border border-dashed border-border bg-background px-3 py-2 text-xs file:mr-3 file:rounded-md file:border-0 file:bg-[#132249] file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white"
                  />
                  {uploading && <p className="text-[11px] text-muted-foreground">Uploading securely to institutional storage…</p>}
                </div>
                <select value={newKind} onChange={(e) => setNewKind(e.target.value as 'POSTER' | 'PHOTO')} className="rounded-lg border border-border bg-background px-3 py-2 text-xs">
                  <option value="POSTER">Event Poster</option>
                  <option value="PHOTO">Event Photograph</option>
                </select>
                <input type="text" value={newAlt} onChange={(e) => setNewAlt(e.target.value)} placeholder="Accessible alt text" className="rounded-lg border border-border bg-background px-3 py-2 text-xs" />
                <input type="text" value={newCaption} onChange={(e) => setNewCaption(e.target.value)} placeholder="Optional caption" className="rounded-lg border border-border bg-background px-3 py-2 text-xs sm:col-span-2" />
                <details className="sm:col-span-2 text-[11px]">
                  <summary className="cursor-pointer font-medium text-muted-foreground">Advanced: attach by HTTPS URL instead</summary>
                  <div className="mt-2 flex gap-2">
                    <input type="text" value={newUrl} onChange={(e) => setNewUrl(e.target.value)} placeholder="https://..." className="flex-1 rounded-lg border border-border bg-background px-3 py-1.5 text-xs" />
                    <button type="submit" disabled={busy || !newUrl.trim()} className="rounded-lg bg-[#132249] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
                      Add URL
                    </button>
                  </div>
                </details>
              </form>

              <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-3 text-xs space-y-2">
                <p className="font-semibold text-foreground">Media approval consent basis</p>
                <input type="text" value={consentBasis} onChange={(e) => setConsentBasis(e.target.value)} placeholder="e.g., Signed institutional event media release" className="w-full rounded-lg border border-border bg-background px-3 py-1.5 text-xs" />
                <label className="flex items-start gap-2 cursor-pointer">
                  <input type="checkbox" checked={consentChecked} onChange={(e) => setConsentChecked(e.target.checked)} className="mt-0.5" />
                  <span>I confirm required permissions and consent for identifiable people have been obtained.</span>
                </label>
              </div>

              {media.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted-foreground">No event media added yet. Public page displays a branded Attainly fallback.</p>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {media.map((m) => (
                    <div key={m.id} className="overflow-hidden rounded-xl border border-border bg-card">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={m.mediaUrl} alt={m.altText || m.kind} className="h-32 w-full object-cover bg-muted" />
                      <div className="space-y-2 p-3 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">{m.kind}{m.isCover ? ' · Cover' : ''}</span>
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${m.approvalStatus === 'APPROVED' ? 'bg-emerald-500/15 text-emerald-800' : m.approvalStatus === 'WITHDRAWN' ? 'bg-red-500/15 text-red-700' : 'bg-amber-500/15 text-amber-800'}`}>
                            {m.approvalStatus}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {m.approvalStatus !== 'APPROVED' && (
                            <button type="button" disabled={busy} onClick={() => void mediaAction(m.id, 'APPROVE')} className="rounded border border-emerald-500/40 px-2 py-1 text-[11px] font-semibold text-emerald-800">Approve</button>
                          )}
                          {m.approvalStatus === 'APPROVED' && !m.isCover && (
                            <button type="button" disabled={busy} onClick={() => void mediaAction(m.id, 'SET_COVER')} className="rounded border border-border px-2 py-1 text-[11px] font-medium">Set Cover</button>
                          )}
                          {m.approvalStatus === 'APPROVED' && (
                            <button type="button" disabled={busy} onClick={() => void mediaAction(m.id, 'WITHDRAW')} className="rounded border border-red-500/40 px-2 py-1 text-[11px] font-semibold text-red-700">Withdraw</button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : tab === 'winners' ? (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">
                Individual consent is required per participant. One team member&apos;s consent never authorizes another.
              </p>
              <div className="space-y-2 rounded-xl border border-amber-500/25 bg-amber-500/5 p-3 text-xs">
                <p className="font-semibold text-foreground">Documented consent basis (offline or participant-submitted)</p>
                <input type="text" value={winnerConsentBasis} onChange={(e) => setWinnerConsentBasis(e.target.value)} placeholder="e.g., Signed student publicity consent form #142" className="w-full rounded-lg border border-border bg-background px-3 py-1.5 text-xs" />
                <label className="flex cursor-pointer items-start gap-2">
                  <input type="checkbox" checked={winnerConsentChecked} onChange={(e) => setWinnerConsentChecked(e.target.checked)} className="mt-0.5" />
                  <span>I confirm this participant personally consented to public winner recognition.</span>
                </label>
              </div>
              {winners.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted-foreground">No winners or positions recorded for this event yet.</p>
              ) : (
                <ul className="divide-y divide-border rounded-xl border border-border">
                  {winners.map((w) => (
                    <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
                      <div>
                        <p className="font-semibold text-foreground">{w.name} · {w.position}</p>
                        {w.teamName && <p className="text-muted-foreground">Team: {w.teamName}</p>}
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void toggleWinnerConsent(w, !w.publicRecognitionApproved)}
                        className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold ${w.publicRecognitionApproved ? 'border border-red-500/30 text-red-700' : 'bg-[#132249] text-white'}`}
                      >
                        {w.publicRecognitionApproved ? <><ShieldOff size={12} /> Withdraw consent</> : <><CheckCircle2 size={12} /> Record consent</>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <form onSubmit={(e) => void saveRegistration(e)} className="space-y-3 text-xs">
              <p className="text-muted-foreground">
                Leave blank to use Attainly&apos;s built-in institutional login registration. External URLs must be valid HTTPS and enabled under Admin &gt; Settings &gt; Public Sharing &amp; Privacy.
              </p>
              <input type="url" value={extUrl} onChange={(e) => setExtUrl(e.target.value)} placeholder="https://events.example.edu/register" className="w-full rounded-lg border border-border bg-background px-3 py-2 text-xs" />
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={extApproved} onChange={(e) => setExtApproved(e.target.checked)} />
                <span>Approve this external HTTPS registration URL for public display</span>
              </label>
              <button type="submit" disabled={busy} className="rounded-lg bg-[#132249] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">
                Save Registration Settings
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
