'use client'

import { useEffect, useRef, useState } from 'react'
import {
  Award,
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
import { cleanCaptionText, generateShareCaption, type CaptionStyle } from '@/lib/public-verification/captions'
import {
  buildLinkedInAddCertificationUrl,
  buildLinkedInShareUrl,
} from '@/lib/public-verification/linkedin'
import { VerificationQrCode } from '@/components/shared/verification-qr'
import type {
  OwnerShareRecordDTO,
  PublicVerificationRecordType,
  SharePreviewDTO,
} from '@/lib/public-verification/contracts'

export function RecordShareDialog({
  recordType,
  recordId,
  recordTitle,
  verificationStatus,
  onClose,
}: {
  recordType: PublicVerificationRecordType
  recordId: string
  recordTitle: string
  verificationStatus: string
  onClose: () => void
}) {
  const busyRef = useRef(false)
  const [loading, setLoading] = useState(true)
  const [acting, setActing] = useState(false)
  const [preview, setPreview] = useState<SharePreviewDTO | null>(null)
  const [share, setShare] = useState<OwnerShareRecordDTO | null>(null)
  const [showRecipientName, setShowRecipientName] = useState(true)
  const [showDescription, setShowDescription] = useState(true)
  const [showInstitutionName, setShowInstitutionName] = useState(true)
  const [consentAccepted, setConsentAccepted] = useState(false)
  const [copied, setCopied] = useState(false)
  const [captionCopied, setCaptionCopied] = useState(false)
  const [captionStyle, setCaptionStyle] = useState<CaptionStyle>('professional')
  const [captionText, setCaptionText] = useState('')
  const captionEditedRef = useRef(false)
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
          `/api/public-verification?recordType=${encodeURIComponent(recordType)}&recordId=${encodeURIComponent(recordId)}`,
          { cache: 'no-store' },
        )
        const json = (await res.json()) as {
          preview?: SharePreviewDTO
          share?: OwnerShareRecordDTO | null
          error?: string
        }
        if (!res.ok || !json.preview) {
          throw new Error(json.error || 'Unable to load sharing details.')
        }
        if (!active) return
        setPreview(json.preview)
        setShare(json.share ?? null)
        if (json.share) {
          setShowRecipientName(json.share.showRecipientName)
          setShowDescription(json.share.showDescription)
          setShowInstitutionName(json.share.showInstitutionName)
        }
      } catch (e) {
        if (!active) return
        setError(e instanceof Error ? e.message : 'Unable to load sharing details.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [recordType, recordId])

  useEffect(() => {
    if (!share || !preview) return
    if (captionEditedRef.current) return
    setCaptionText(
      generateShareCaption({
        recordType: preview.recordType,
        title: preview.title,
        issuingOrganization: preview.issuingOrganization,
        categoryLabel: preview.categoryLabel,
        statusBadge: preview.statusBadge,
        institutionName: preview.institutionName,
        showInstitutionName,
        publicUrl: share.publicUrl,
        style: captionStyle,
      }),
    )
  }, [share, preview, captionStyle, showInstitutionName])

  async function enableSharing() {
    if (busyRef.current || !consentAccepted) return
    busyRef.current = true
    setActing(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch('/api/public-verification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recordType,
          recordId,
          consentAccepted: true,
          showRecipientName,
          showDescription,
          showInstitutionName,
        }),
      })
      const json = (await res.json()) as { share?: OwnerShareRecordDTO; error?: string }
      if (!res.ok || !json.share) throw new Error(json.error || 'Unable to enable public sharing.')
      setShare(json.share)
      setNotice('Verification link ready.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to enable public sharing.')
    } finally {
      busyRef.current = false
      setActing(false)
    }
  }

  async function updateSettings(patch: {
    status?: 'ACTIVE' | 'DISABLED'
    showRecipientName?: boolean
    showDescription?: boolean
    showInstitutionName?: boolean
  }) {
    if (!share || busyRef.current) return
    busyRef.current = true
    setActing(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`/api/public-verification/${encodeURIComponent(share.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      const json = (await res.json()) as { share?: OwnerShareRecordDTO; error?: string }
      if (!res.ok || !json.share) throw new Error(json.error || 'Unable to update settings.')
      setShare(json.share)
      setShowRecipientName(json.share.showRecipientName)
      setShowDescription(json.share.showDescription)
      setShowInstitutionName(json.share.showInstitutionName)
      setNotice(
        patch.status === 'DISABLED'
          ? 'Public sharing disabled.'
          : patch.status === 'ACTIVE'
            ? 'Public sharing re-enabled.'
            : 'Privacy preferences updated.',
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to update settings.')
    } finally {
      busyRef.current = false
      setActing(false)
    }
  }

  async function revokeLink() {
    if (!share || busyRef.current) return
    if (!window.confirm('Permanently revoke this verification link? Revoked links cannot be reactivated.')) {
      return
    }
    busyRef.current = true
    setActing(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`/api/public-verification/${encodeURIComponent(share.id)}/revoke`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Revoked by record owner.' }),
      })
      const json = (await res.json()) as { share?: OwnerShareRecordDTO; error?: string }
      if (!res.ok || !json.share) throw new Error(json.error || 'Unable to revoke link.')
      setShare(null)
      setShowQr(false)
      setConsentAccepted(false)
      setNotice('Verification link permanently revoked.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to revoke link.')
    } finally {
      busyRef.current = false
      setActing(false)
    }
  }

  async function replaceLink() {
    if (!share || busyRef.current) return
    if (!window.confirm('Replace this link? The current URL will be permanently revoked.')) {
      return
    }
    busyRef.current = true
    setActing(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`/api/public-verification/${encodeURIComponent(share.id)}/replace`, {
        method: 'POST',
      })
      const json = (await res.json()) as { share?: OwnerShareRecordDTO; error?: string }
      if (!res.ok || !json.share) throw new Error(json.error || 'Unable to replace link.')
      setShare(json.share)
      setNotice('New verification link created. Previous link revoked.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to replace link.')
    } finally {
      busyRef.current = false
      setActing(false)
    }
  }

  async function copyUrl() {
    if (!share) return
    try {
      await navigator.clipboard.writeText(share.publicUrl)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setError('Clipboard access denied. Please copy the link manually below.')
    }
  }

  async function copyCaption() {
    if (!captionText.trim()) return
    try {
      await navigator.clipboard.writeText(captionText)
      setCaptionCopied(true)
      window.setTimeout(() => setCaptionCopied(false), 2000)
    } catch {
      setError('Clipboard access denied. Please select and copy the caption manually.')
    }
  }

  function openLinkedInShare() {
    if (!share) return
    const win = window.open(buildLinkedInShareUrl(share.publicUrl), '_blank', 'noopener,noreferrer')
    if (!win) {
      setError('Popup was blocked by your browser. Copy your link from Manage sharing or allow popups for Attainly.')
      return
    }
    setNotice('LinkedIn opened in a new tab. Paste your caption there to post.')
  }

  const hiddenInstInEditedCaption = Boolean(
    share &&
      !showInstitutionName &&
      captionEditedRef.current &&
      preview?.institutionName &&
      captionText.toLowerCase().includes(cleanCaptionText(preview.institutionName).toLowerCase()),
  )
  const hiddenNameInEditedCaption = Boolean(
    share &&
      !showRecipientName &&
      captionEditedRef.current &&
      preview?.recipientName &&
      captionText.toLowerCase().includes(cleanCaptionText(preview.recipientName).toLowerCase()),
  )
  const isCertification =
    preview?.recordType === 'STUDENT_CERTIFICATION' ||
    preview?.recordType === 'FACULTY_CERTIFICATION'
  const linkedInProfileUrl =
    share && share.status === 'ACTIVE' && isCertification
      ? buildLinkedInAddCertificationUrl({
          name: preview.title,
          organizationName: preview.issuingOrganization,
          issueDateIso: preview.awardedAt,
          expirationDateIso: preview.expiresAt,
          issuerCredentialId: preview.issuerCredentialId,
          publicVerificationUrl: share.publicUrl,
        })
      : null

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-dialog-title"
    >
      <div className="flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-border bg-background shadow-2xl sm:max-w-[580px] sm:rounded-2xl">
        {/* Sticky Header */}
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 id="share-dialog-title" className="text-[20px] font-bold tracking-tight text-foreground">
              {share ? 'Share credential' : 'Enable public sharing'}
            </h2>
            <p className="mt-0.5 truncate text-[14px] text-muted-foreground">{recordTitle}</p>
          </div>
          <button
            type="button"
            disabled={acting}
            onClick={onClose}
            aria-label="Close sharing dialog"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-muted-foreground hover:bg-muted disabled:opacity-40"
          >
            <X size={18} />
          </button>
        </header>

        {/* Single Scrollable Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6">
          {error && (
            <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-[14px] text-destructive">
              {error}
            </p>
          )}
          {notice && !error && (
            <p role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-[14px] text-emerald-800 dark:text-emerald-200">
              {notice}
            </p>
          )}

          {loading ? (
            <p className="py-10 text-center text-[14px] text-muted-foreground">Loading credential preview…</p>
          ) : !preview?.eligible ? (
            <p className="py-6 text-[14px] leading-relaxed text-muted-foreground">
              {preview?.ineligibilityReason ||
                `This record is currently ${verificationStatus}. Institutional verification is required before public sharing.`}
            </p>
          ) : !share ? (
            /* STATE A: FIRST-TIME SHARING */
            <div className="space-y-5">
              <div className="space-y-1.5 border-l-4 border-[#ff5b33] pl-4">
                <p className="text-[13px] font-semibold text-emerald-700 dark:text-emerald-400">
                  {preview.authorityLabel}
                </p>
                <p className="text-[17px] font-semibold leading-snug break-words text-foreground">{cleanCaptionText(preview.title)}</p>
                <p className="text-[14px] text-muted-foreground">
                  {[
                    cleanCaptionText(preview.issuingOrganization),
                    showRecipientName ? cleanCaptionText(preview.recipientName) : null,
                    showInstitutionName ? cleanCaptionText(preview.institutionName) : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                {showDescription && preview.description && (
                  <p className="pt-1 text-[13px] leading-relaxed text-muted-foreground">
                    {cleanCaptionText(preview.description)}
                  </p>
                )}
              </div>

              <fieldset className="space-y-2.5">
                <legend className="mb-2 text-[13px] font-semibold text-foreground">
                  Choose what appears publicly
                </legend>
                <label className="flex min-h-[36px] cursor-pointer items-center gap-3 text-[15px]">
                  <input
                    type="checkbox"
                    checked={showRecipientName}
                    onChange={(e) => setShowRecipientName(e.target.checked)}
                    className="h-4 w-4 accent-[#132249]"
                  />
                  <span>Show my full name</span>
                </label>
                <label className="flex min-h-[36px] cursor-pointer items-center gap-3 text-[15px]">
                  <input
                    type="checkbox"
                    checked={showDescription}
                    onChange={(e) => setShowDescription(e.target.checked)}
                    className="h-4 w-4 accent-[#132249]"
                  />
                  <span>Show approved summary</span>
                </label>
                <label className="flex min-h-[36px] cursor-pointer items-center gap-3 text-[15px]">
                  <input
                    type="checkbox"
                    checked={showInstitutionName}
                    onChange={(e) => setShowInstitutionName(e.target.checked)}
                    className="h-4 w-4 accent-[#132249]"
                  />
                  <span>Show institution name</span>
                </label>
              </fieldset>

              <p className="text-[13px] leading-relaxed text-muted-foreground">
                PRN, email, phone, address, private documents, and reviewer comments are never shared.
              </p>

              <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-muted/40 p-3.5 text-[14px] leading-relaxed">
                <input
                  type="checkbox"
                  checked={consentAccepted}
                  onChange={(e) => setConsentAccepted(e.target.checked)}
                  className="mt-1 h-4 w-4 shrink-0 accent-[#132249]"
                />
                <span>
                  I consent to sharing these details via a public verification link. Third-party
                  platforms may cache shared content even after revocation.
                </span>
              </label>
            </div>
          ) : (
            /* STATE B: ALREADY ENABLED SHARING */
            <div className="space-y-5">
              {/* Compact Summary Line */}
              <div className="flex items-start justify-between gap-3 border-l-4 border-[#ff5b33] pl-3.5">
                <div className="min-w-0">
                  <p className="text-[17px] font-semibold leading-snug break-words text-foreground">{cleanCaptionText(preview.title)}</p>
                  <p className="mt-0.5 text-[13px] text-muted-foreground">
                    {[cleanCaptionText(preview.issuingOrganization), share.verificationRef].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-0.5 text-[12px] font-semibold ${
                    share.status === 'ACTIVE'
                      ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                      : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  {share.status === 'ACTIVE' ? 'Public' : 'Paused'}
                </span>
              </div>

              {/* Caption Editor (Primary Focus) */}
              {share.status === 'ACTIVE' && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="linkedin-caption-editor" className="text-[14px] font-semibold text-foreground">
                      Suggested caption
                    </label>
                    <div className="flex gap-1.5">
                      {(['professional', 'short', 'celebratory'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => {
                            captionEditedRef.current = false
                            setCaptionStyle(st)
                          }}
                          className={`min-h-[30px] rounded-full px-3 text-[13px] font-medium transition ${
                            captionStyle === st
                              ? 'bg-[#132249] text-white dark:bg-slate-100 dark:text-slate-950'
                              : 'bg-muted/60 text-muted-foreground hover:bg-muted'
                          }`}
                        >
                          {st === 'short' ? 'Short' : st[0].toUpperCase() + st.slice(1)}
                        </button>
                      ))}
                    </div>
                  </div>
                  <textarea
                    id="linkedin-caption-editor"
                    rows={4}
                    value={captionText}
                    onChange={(e) => {
                      captionEditedRef.current = true
                      setCaptionText(e.target.value)
                    }}
                    aria-label="Editable LinkedIn caption"
                    className="w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-[15px] leading-relaxed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#132249]"
                  />
                  <p className="text-[13px] text-muted-foreground">
                    Copy your caption first, then paste it into LinkedIn after opening.
                  </p>
                  {(hiddenInstInEditedCaption || hiddenNameInEditedCaption) && (
                    <p role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[12px] text-amber-900 dark:text-amber-200">
                      Your manually edited caption still mentions{' '}
                      {hiddenInstInEditedCaption && hiddenNameInEditedCaption
                        ? 'your name and institution name'
                        : hiddenNameInEditedCaption
                          ? 'your name'
                          : 'your institution name'}
                      , which {hiddenInstInEditedCaption && hiddenNameInEditedCaption ? 'are' : 'is'} currently hidden on the public page. Review or click a caption style to regenerate.
                    </p>
                  )}
                </div>
              )}

              {/* Compact Expandable Manage Sharing Section */}
              <details className="group border-t border-border pt-3">
                <summary className="flex min-h-[40px] cursor-pointer list-none items-center justify-between text-[14px] font-semibold text-foreground [&::-webkit-details-marker]:hidden">
                  <span>Manage sharing</span>
                  <ChevronDown size={16} className="text-muted-foreground transition group-open:rotate-180" />
                </summary>

                <div className="mt-3 space-y-4 pb-1">
                  {/* Verification Link Row */}
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={share.publicUrl}
                        aria-label="Public verification URL"
                        className="w-full rounded-lg border border-border bg-muted/30 px-3 py-2 font-mono text-[12px]"
                      />
                      <button
                        type="button"
                        onClick={() => void copyUrl()}
                        className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-[13px] font-medium hover:bg-muted"
                      >
                        {copied ? <Check size={14} /> : <Copy size={14} />}
                        {copied ? 'Copied' : 'Copy link'}
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-3 text-[13px]">
                      <a
                        href={share.publicUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-[#132249] hover:underline dark:text-slate-200"
                      >
                        Open public page <ExternalLink size={13} />
                      </a>
                      {share.status === 'ACTIVE' && (
                        <button
                          type="button"
                          onClick={() => setShowQr((v) => !v)}
                          className="font-medium text-[#132249] hover:underline dark:text-slate-200"
                        >
                          {showQr ? 'Hide QR code' : 'QR code (PNG / SVG)'}
                        </button>
                      )}
                    </div>
                  </div>

                  {showQr && share.status === 'ACTIVE' && (
                    <div className="flex justify-center rounded-xl bg-muted/30 py-4">
                      <VerificationQrCode url={share.publicUrl} refCode={share.verificationRef} size={140} showDownloads />
                    </div>
                  )}

                  {/* Privacy toggles */}
                  <fieldset className="space-y-2 border-t border-border pt-3 text-[14px]">
                    <legend className="mb-1 text-[13px] font-semibold text-muted-foreground">Privacy settings</legend>
                    <label className="flex min-h-[32px] cursor-pointer items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={showRecipientName}
                        disabled={acting}
                        onChange={(e) => {
                          const next = e.target.checked
                          setShowRecipientName(next)
                          void updateSettings({ showRecipientName: next })
                        }}
                        className="h-4 w-4 accent-[#132249]"
                      />
                      <span>Show my full name</span>
                    </label>
                    <label className="flex min-h-[32px] cursor-pointer items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={showDescription}
                        disabled={acting}
                        onChange={(e) => {
                          const next = e.target.checked
                          setShowDescription(next)
                          void updateSettings({ showDescription: next })
                        }}
                        className="h-4 w-4 accent-[#132249]"
                      />
                      <span>Show approved summary</span>
                    </label>
                    <label className="flex min-h-[32px] cursor-pointer items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={showInstitutionName}
                        disabled={acting}
                        onChange={(e) => {
                          const next = e.target.checked
                          setShowInstitutionName(next)
                          void updateSettings({ showInstitutionName: next })
                        }}
                        className="h-4 w-4 accent-[#132249]"
                      />
                      <span>Show institution name</span>
                    </label>
                  </fieldset>

                  {/* Lifecycle & Destructive Controls */}
                  <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                    <button
                      type="button"
                      disabled={acting}
                      onClick={() =>
                        void updateSettings({ status: share.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' })
                      }
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-border px-3 text-[13px] font-medium hover:bg-muted disabled:opacity-50"
                    >
                      {share.status === 'ACTIVE' ? 'Disable sharing' : 'Re-enable sharing'}
                    </button>
                    <button
                      type="button"
                      disabled={acting}
                      onClick={() => void replaceLink()}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-border px-3 text-[13px] font-medium hover:bg-muted disabled:opacity-50"
                    >
                      <RefreshCw size={13} /> Replace link
                    </button>
                    <button
                      type="button"
                      disabled={acting}
                      onClick={() => void revokeLink()}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-destructive/30 px-3 text-[13px] font-medium text-destructive hover:bg-destructive/10 disabled:opacity-50"
                    >
                      <ShieldOff size={13} /> Revoke link
                    </button>
                  </div>
                </div>
              </details>
            </div>
          )}
        </div>

        {/* Sticky Primary Action Footer */}
        {!loading && preview?.eligible && (
          <footer className="shrink-0 space-y-2 border-t border-border bg-background px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">
            {!share ? (
              <button
                type="button"
                disabled={!consentAccepted || acting}
                onClick={() => void enableSharing()}
                className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#132249] px-4 text-[15px] font-semibold text-white hover:opacity-95 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-950"
              >
                <ShieldCheck size={16} aria-hidden="true" />
                {acting ? 'Creating link…' : 'Create verification link'}
              </button>
            ) : share.status === 'ACTIVE' ? (
              <>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={openLinkedInShare}
                    className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#0A66C2] px-4 text-[15px] font-semibold text-white hover:opacity-95"
                  >
                    <Share2 size={15} aria-hidden="true" /> Share on LinkedIn
                  </button>
                  <button
                    type="button"
                    onClick={() => void copyCaption()}
                    className="inline-flex min-h-[46px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-border bg-background px-4 text-[14px] font-semibold hover:bg-muted"
                  >
                    {captionCopied ? <Check size={15} /> : <Copy size={15} />}
                    {captionCopied ? 'Copied' : 'Copy Caption'}
                  </button>
                </div>
                {linkedInProfileUrl && (
                  <a
                    href={linkedInProfileUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-[#0A66C2]/35 bg-[#0A66C2]/5 px-4 text-[14px] font-semibold text-[#0A66C2] hover:bg-[#0A66C2]/10"
                  >
                    <Award size={15} aria-hidden="true" /> Add to LinkedIn Profile
                  </a>
                )}
              </>
            ) : (
              <button
                type="button"
                disabled={acting}
                onClick={() => void updateSettings({ status: 'ACTIVE' })}
                className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#132249] px-4 text-[15px] font-semibold text-white hover:opacity-95 disabled:opacity-50"
              >
                Re-enable sharing
              </button>
            )}
          </footer>
        )}
      </div>
    </div>
  )
}
