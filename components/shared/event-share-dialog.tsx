'use client'

import { useEffect, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  RefreshCw,
  Share2,
  ShieldCheck,
  ShieldOff,
  X,
} from 'lucide-react'
import {
  generateEventShareCaption,
  type AdminEventShareDTO,
  type AdminEventSharePreviewDTO,
  type EventCaptionStyle,
  type EventCaptionTemplate,
  type PublicEventRecordType,
} from '@/lib/public-verification/event-sharing'
import { buildLinkedInShareUrl } from '@/lib/public-verification/linkedin'
import { VerificationQrCode } from '@/components/shared/verification-qr'

export function EventShareDialog({
  eventId,
  eventTitle,
  eventStatus,
  recordType,
  onClose,
}: {
  eventId: string
  eventTitle: string
  eventStatus: string
  recordType: PublicEventRecordType
  onClose: () => void
}) {
  const busyRef = useRef(false)
  const captionEditedRef = useRef(false)
  const [loading, setLoading] = useState(true)
  const [acting, setActing] = useState(false)
  const [preview, setPreview] = useState<AdminEventSharePreviewDTO | null>(null)
  const [share, setShare] = useState<AdminEventShareDTO | null>(null)
  const [showInstitutionName, setShowInstitutionName] = useState(true)
  const [showDescription, setShowDescription] = useState(true)
  const [showStats, setShowStats] = useState(true)
  const [consentAccepted, setConsentAccepted] = useState(false)
  const [captionStyle, setCaptionStyle] = useState<EventCaptionStyle>('professional')
  const [captionTemplate, setCaptionTemplate] = useState<EventCaptionTemplate>(
    eventStatus === 'CANCELLED'
      ? 'cancelled'
      : recordType === 'ADMIN_EVENT_HIGHLIGHTS'
        ? 'highlights'
        : 'announcement',
  )
  const [captionText, setCaptionText] = useState('')
  const [copied, setCopied] = useState(false)
  const [captionCopied, setCaptionCopied] = useState(false)
  const [showQr, setShowQr] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !busyRef.current) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      setError(null)
      try {
        const res = await fetch(
          `/api/public-events?eventId=${encodeURIComponent(eventId)}&recordType=${encodeURIComponent(recordType)}`,
          { cache: 'no-store' },
        )
        const json = (await res.json()) as {
          preview?: AdminEventSharePreviewDTO
          share?: AdminEventShareDTO | null
          error?: string
        }
        if (!res.ok || !json.preview) throw new Error(json.error || 'Unable to load event preview.')
        if (!active) return
        setPreview(json.preview)
        setShare(json.share ?? null)
        if (json.share) {
          setShowInstitutionName(json.share.showInstitutionName)
          setShowDescription(json.share.showDescription)
          setShowStats(json.share.showRecipientName)
        }
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : 'Unable to load event preview.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => { active = false }
  }, [eventId, recordType])

  useEffect(() => {
    if (!share || !preview || captionEditedRef.current) return
    setCaptionText(
      generateEventShareCaption({
        recordType,
        template: captionTemplate,
        title: preview.title,
        categoryLabel: preview.categoryLabel,
        eventStatus: preview.eventStatus,
        startsAtIso: preview.startsAtIso,
        registrationDeadlineIso: preview.registrationDeadlineIso,
        venue: preview.venue,
        institutionName: preview.institutionName,
        departmentName: preview.departmentName,
        showInstitutionName,
        showStats,
        stats: preview.stats,
        publicUrl: share.publicUrl,
        style: captionStyle,
      }),
    )
  }, [share, preview, recordType, captionTemplate, captionStyle, showInstitutionName, showStats])

  async function enableSharing() {
    if (busyRef.current || !consentAccepted) return
    busyRef.current = true
    setActing(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch('/api/public-events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId, recordType, consentAccepted: true, showInstitutionName, showDescription, showStats }),
      })
      const json = (await res.json()) as { share?: AdminEventShareDTO; error?: string }
      if (!res.ok || !json.share) throw new Error(json.error || 'Unable to enable sharing.')
      setShare(json.share)
      setNotice('Public event link ready.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to enable sharing.')
    } finally {
      busyRef.current = false
      setActing(false)
    }
  }

  async function updateSettings(patch: { status?: 'ACTIVE' | 'DISABLED'; showInstitutionName?: boolean; showDescription?: boolean; showStats?: boolean }) {
    if (!share || busyRef.current) return
    busyRef.current = true
    setActing(true)
    setError(null)
    try {
      const res = await fetch(`/api/public-events/${encodeURIComponent(share.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      const json = (await res.json()) as { share?: AdminEventShareDTO; error?: string }
      if (!res.ok || !json.share) throw new Error(json.error || 'Unable to update settings.')
      setShare(json.share)
      setShowInstitutionName(json.share.showInstitutionName)
      setShowDescription(json.share.showDescription)
      setShowStats(json.share.showRecipientName)
      setNotice(patch.status === 'DISABLED' ? 'Public event page paused.' : patch.status === 'ACTIVE' ? 'Public event page active.' : 'Visibility updated.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to update settings.')
    } finally {
      busyRef.current = false
      setActing(false)
    }
  }

  async function revokeLink() {
    if (!share || busyRef.current || !window.confirm('Permanently revoke this public event link?')) return
    busyRef.current = true
    setActing(true)
    setError(null)
    try {
      const res = await fetch(`/api/public-events/${encodeURIComponent(share.id)}/revoke`, { method: 'POST' })
      if (!res.ok) throw new Error('Unable to revoke link.')
      setShare(null)
      setShowQr(false)
      setConsentAccepted(false)
      setNotice('Public event link revoked.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to revoke link.')
    } finally {
      busyRef.current = false
      setActing(false)
    }
  }

  async function replaceLink() {
    if (!share || busyRef.current || !window.confirm('Replace this link? The old URL will be permanently revoked.')) return
    busyRef.current = true
    setActing(true)
    setError(null)
    try {
      const res = await fetch(`/api/public-events/${encodeURIComponent(share.id)}/replace`, { method: 'POST' })
      const json = (await res.json()) as { share?: AdminEventShareDTO; error?: string }
      if (!res.ok || !json.share) throw new Error(json.error || 'Unable to replace link.')
      setShare(json.share)
      setNotice('New public event link created.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to replace link.')
    } finally {
      busyRef.current = false
      setActing(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="event-share-title">
      <div className="flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-border bg-background shadow-2xl sm:max-w-[580px] sm:rounded-2xl">
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 id="event-share-title" className="text-[20px] font-bold tracking-tight text-foreground">
              {recordType === 'ADMIN_EVENT_HIGHLIGHTS' ? 'Share event highlights' : 'Share event announcement'}
            </h2>
            <p className="mt-0.5 truncate text-[14px] text-muted-foreground">{eventTitle}</p>
          </div>
          <button type="button" disabled={acting} onClick={onClose} aria-label="Close event sharing dialog" className="flex h-10 w-10 items-center justify-center rounded-xl text-muted-foreground hover:bg-muted">
            <X size={18} />
          </button>
        </header>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6">
          {error && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-[14px] text-destructive">{error}</p>}
          {notice && !error && <p role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-[14px] text-emerald-800 dark:text-emerald-200">{notice}</p>}

          {loading ? (
            <p className="py-8 text-center text-[14px] text-muted-foreground">Loading event preview…</p>
          ) : !preview?.eligible ? (
            <p className="py-6 text-[14px] text-muted-foreground">
              {preview?.ineligibilityReason || `Event is currently ${eventStatus} and cannot be shared publicly.`}
            </p>
          ) : !share ? (
            <div className="space-y-4">
              <div className="space-y-1 border-l-4 border-[#ff5b33] pl-4">
                <p className="text-[13px] font-semibold text-[#132249] dark:text-slate-200">{preview.categoryLabel}</p>
                <p className="text-[17px] font-semibold break-words text-foreground">{preview.title}</p>
                <p className="text-[13px] text-muted-foreground">
                  {[preview.departmentName, showInstitutionName ? preview.institutionName : null].filter(Boolean).join(' · ')}
                </p>
              </div>
              <fieldset className="space-y-2 text-[14px]">
                <legend className="mb-1 text-[13px] font-semibold">Public fields</legend>
                <label className="flex items-center gap-2.5"><input type="checkbox" checked={showInstitutionName} onChange={(e) => setShowInstitutionName(e.target.checked)} /> Show institution name</label>
                <label className="flex items-center gap-2.5"><input type="checkbox" checked={showDescription} onChange={(e) => setShowDescription(e.target.checked)} /> Show event description / summary</label>
                {recordType === 'ADMIN_EVENT_HIGHLIGHTS' && (
                  <label className="flex items-center gap-2.5"><input type="checkbox" checked={showStats} onChange={(e) => setShowStats(e.target.checked)} /> Show confirmed participant statistics</label>
                )}
              </fieldset>
              <label className="flex items-start gap-2.5 rounded-xl bg-muted/40 p-3 text-[13px] leading-relaxed">
                <input type="checkbox" checked={consentAccepted} onChange={(e) => setConsentAccepted(e.target.checked)} className="mt-0.5" />
                <span>I confirm this institutional event information is approved for public sharing. Private documents, attendance sheets, and personal contact details are never exposed.</span>
              </label>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3 border-l-4 border-[#ff5b33] pl-3.5">
                <div className="min-w-0">
                  <p className="text-[17px] font-semibold break-words">{preview.title}</p>
                  <p className="text-[13px] text-muted-foreground">{share.verificationRef}</p>
                </div>
                <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[12px] font-semibold ${share.status === 'ACTIVE' ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300' : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'}`}>
                  {share.status === 'ACTIVE' ? 'Public' : 'Paused'}
                </span>
              </div>
              {share.status === 'ACTIVE' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="event-caption" className="text-[14px] font-semibold">Suggested caption</label>
                    <div className="flex gap-1.5">
                      {(['professional', 'short', 'celebratory'] as const).map((st) => (
                        <button key={st} type="button" onClick={() => { captionEditedRef.current = false; setCaptionStyle(st) }} className={`rounded-full px-3 py-1 text-[12px] font-medium ${captionStyle === st ? 'bg-[#132249] text-white' : 'bg-muted/60 text-muted-foreground'}`}>
                          {st === 'short' ? 'Short' : st[0].toUpperCase() + st.slice(1)}
                        </button>
                      ))}
                    </div>
                  </div>
                  <select
                    aria-label="Caption template"
                    value={captionTemplate}
                    onChange={(e) => {
                      captionEditedRef.current = false
                      setCaptionTemplate(e.target.value as EventCaptionTemplate)
                    }}
                    className="min-h-[36px] w-full rounded-lg border border-border bg-background px-3 text-[13px]"
                  >
                    {preview.eventStatus === 'CANCELLED' ? (
                      <option value="cancelled">Event Cancellation Notice</option>
                    ) : recordType === 'ADMIN_EVENT_HIGHLIGHTS' || preview.eventStatus === 'COMPLETED' ? (
                      <>
                        <option value="highlights">Event Highlights</option>
                        <option value="completed">Event Completed Summary</option>
                        <option value="winner_announcement">Winner Announcement</option>
                      </>
                    ) : (
                      <>
                        <option value="announcement">Event Announcement</option>
                        <option value="registrations_open">Registrations Open</option>
                        <option value="registration_reminder">Registration Reminder</option>
                        <option value="closing_soon">Registration Closing Soon</option>
                        <option value="last_day">Last Day to Register</option>
                      </>
                    )}
                  </select>
                  <textarea id="event-caption" rows={4} value={captionText} onChange={(e) => { captionEditedRef.current = true; setCaptionText(e.target.value) }} className="w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-[15px]" />
                  <p className="text-[12px] text-muted-foreground">
                    Copy your caption, then paste it into LinkedIn. Attach approved event photos manually there.
                  </p>
                  {captionEditedRef.current &&
                    ((!showInstitutionName && preview.institutionName && captionText.toLowerCase().includes(preview.institutionName.trim().toLowerCase())) ||
                      (!showStats && recordType === 'ADMIN_EVENT_HIGHLIGHTS' && /\b(confirmed attendance|participant|team)\b/i.test(captionText))) && (
                      <p role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[12px] text-amber-900 dark:text-amber-200">
                        Your manually edited caption may still contain details that are now hidden on the public event page. Review it or click a caption style to regenerate.
                      </p>
                    )}
                </div>
              )}
              <details className="border-t border-border pt-3">
                <summary className="flex min-h-[40px] cursor-pointer list-none items-center justify-between text-[14px] font-semibold">
                  <span>Manage sharing</span><ChevronDown size={16} />
                </summary>
                <div className="mt-3 space-y-3">
                  <div className="flex items-center gap-2">
                    <input type="text" readOnly value={share.publicUrl} className="w-full rounded-lg border border-border bg-muted/30 px-3 py-2 font-mono text-[12px]" />
                    <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(share.publicUrl); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { setError('Clipboard denied. Copy manually.') } }} className="inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-lg border border-border px-3 text-[13px] font-medium">
                      {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-3 text-[13px]">
                    <a href={share.publicUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-[#132249] hover:underline">Open public page <ExternalLink size={13} /></a>
                    {share.status === 'ACTIVE' && <button type="button" onClick={() => setShowQr((v) => !v)} className="font-medium text-[#132249] hover:underline">{showQr ? 'Hide QR code' : 'QR code (PNG / SVG)'}</button>}
                  </div>
                  {showQr && share.status === 'ACTIVE' && (
                    <div className="flex justify-center rounded-xl bg-muted/30 py-4">
                      <VerificationQrCode url={share.publicUrl} refCode={share.verificationRef} size={136} showDownloads />
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2 border-t border-border pt-3">
                    <button type="button" disabled={acting} onClick={() => void updateSettings({ status: share.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' })} className="rounded-lg border border-border px-3 py-1.5 text-[13px] font-medium">{share.status === 'ACTIVE' ? 'Disable sharing' : 'Re-enable sharing'}</button>
                    <button type="button" disabled={acting} onClick={() => void replaceLink()} className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-[13px] font-medium"><RefreshCw size={13} /> Replace link</button>
                    <button type="button" disabled={acting} onClick={() => void revokeLink()} className="inline-flex items-center gap-1 rounded-lg border border-destructive/30 px-3 py-1.5 text-[13px] font-medium text-destructive"><ShieldOff size={13} /> Revoke link</button>
                  </div>
                </div>
              </details>
            </div>
          )}
        </div>

        {!loading && preview?.eligible && (
          <footer className="shrink-0 border-t border-border bg-background px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">
            {!share ? (
              <button type="button" disabled={!consentAccepted || acting} onClick={() => void enableSharing()} className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#132249] px-4 text-[15px] font-semibold text-white disabled:opacity-50">
                <ShieldCheck size={16} /> {acting ? 'Publishing…' : 'Create public event link'}
              </button>
            ) : share.status === 'ACTIVE' ? (
              <div className="flex gap-2">
                <a
                  href={buildLinkedInShareUrl(share.publicUrl)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => {
                    setError(null)
                    setNotice('Opening LinkedIn in a new tab. Copy your caption, then paste it into LinkedIn.')
                  }}
                  className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#0A66C2] px-4 text-[15px] font-semibold text-white hover:opacity-95"
                >
                  <Share2 size={15} aria-hidden="true" /> Share on LinkedIn
                </a>
                <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(captionText); setCaptionCopied(true); setTimeout(() => setCaptionCopied(false), 2000) } catch { setError('Clipboard denied. Copy manually.') } }} className="inline-flex min-h-[46px] shrink-0 items-center gap-1.5 rounded-xl border border-border px-4 text-[14px] font-semibold">
                  {captionCopied ? <Check size={15} /> : <Copy size={15} />} {captionCopied ? 'Copied' : 'Copy Caption'}
                </button>
              </div>
            ) : (
              <button type="button" disabled={acting} onClick={() => void updateSettings({ status: 'ACTIVE' })} className="inline-flex min-h-[46px] w-full items-center justify-center rounded-xl bg-[#132249] px-4 text-[15px] font-semibold text-white">Re-enable sharing</button>
            )}
          </footer>
        )}
      </div>
    </div>
  )
}
