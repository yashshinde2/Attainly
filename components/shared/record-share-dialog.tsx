'use client'

import { useEffect, useRef, useState } from 'react'
import {
  Award,
  Check,
  Copy,
  ExternalLink,
  Eye,
  RefreshCw,
  Share2,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  X,
} from 'lucide-react'
import { generateShareCaption, type CaptionStyle } from '@/lib/public-verification/captions'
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
      setNotice('Public verification link created.')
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
            : 'Visibility preferences updated.',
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
    if (!window.confirm('Generate a replacement link? The current link will be permanently revoked.')) {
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
      setNotice('Replacement verification link created. Previous link revoked.')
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
      setError('Unable to copy automatically. Please select and copy the link manually.')
    }
  }

  useEffect(() => {
    if (!share || !preview) return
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

  async function copyCaption() {
    if (!captionText.trim()) return
    try {
      await navigator.clipboard.writeText(captionText)
      setCaptionCopied(true)
      window.setTimeout(() => setCaptionCopied(false), 2000)
    } catch {
      setError('Unable to copy caption automatically. Please select and copy the text manually.')
    }
  }

  function openLinkedInShare() {
    if (!share) return
    const win = window.open(buildLinkedInShareUrl(share.publicUrl), '_blank', 'noopener,noreferrer')
    if (!win) {
      setError('Popup was blocked by your browser. Copy the link below or allow popups for Attainly.')
      return
    }
    setNotice('LinkedIn opened in a new tab. Paste your caption there to complete your post.')
  }

  const linkedInProfileUrl =
    share &&
    share.status === 'ACTIVE' &&
    preview?.recordType === 'STUDENT_CERTIFICATION'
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-dialog-title"
    >
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border bg-background p-5 shadow-2xl sm:p-6">
        <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
          <div className="min-w-0">
            <h2 id="share-dialog-title" className="text-base font-semibold text-foreground">
              Share Verified Credential
            </h2>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">{recordTitle}</p>
          </div>
          <button
            type="button"
            disabled={acting}
            onClick={onClose}
            aria-label="Close sharing dialog"
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted disabled:opacity-40"
          >
            <X size={16} />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          {error && (
            <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </p>
          )}
          {notice && !error && (
            <p role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200">
              {notice}
            </p>
          )}

          {loading ? (
            <p className="py-6 text-center text-xs text-muted-foreground">Loading verification preview…</p>
          ) : !preview?.eligible ? (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-900 dark:text-amber-200">
              <div className="flex items-center gap-2 font-semibold">
                <ShieldAlert size={16} aria-hidden="true" />
                <span>Not eligible for public sharing ({verificationStatus})</span>
              </div>
              <p className="mt-1.5 leading-relaxed">
                {preview?.ineligibilityReason ||
                  'Only institution-verified records can be shared publicly with a verification link.'}
              </p>
            </div>
          ) : (
            <>
              {/* Public Information Preview */}
              <div className="rounded-xl border border-border bg-muted/20 p-3.5 text-xs space-y-2">
                <div className="flex items-center gap-1.5 font-semibold text-foreground">
                  <Eye size={14} aria-hidden="true" />
                  <span>What visitors will see</span>
                </div>
                <dl className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
                  <div>
                    <dt className="text-muted-foreground">Status</dt>
                    <dd className="font-medium text-foreground">{preview.authorityLabel}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Issuer</dt>
                    <dd className="font-medium text-foreground">{preview.issuingOrganization || '—'}</dd>
                  </div>
                  {showRecipientName && (
                    <div>
                      <dt className="text-muted-foreground">Recipient</dt>
                      <dd className="font-medium text-foreground">{preview.recipientName}</dd>
                    </div>
                  )}
                  {showInstitutionName && (
                    <div>
                      <dt className="text-muted-foreground">Institution</dt>
                      <dd className="font-medium text-foreground">{preview.institutionName}</dd>
                    </div>
                  )}
                </dl>
                {showDescription && preview.description && (
                  <p className="border-t border-border pt-2 text-[11px] text-muted-foreground">
                    {preview.description}
                  </p>
                )}
                <p className="text-[11px] text-muted-foreground">
                  PRN, email, phone, address, private documents, and reviewer notes are never shared.
                </p>
              </div>

              {/* Visibility Controls */}
              <fieldset className="space-y-2 rounded-xl border border-border p-3.5 text-xs">
                <legend className="px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Public Field Controls
                </legend>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={showRecipientName}
                    disabled={acting}
                    onChange={(e) => {
                      const next = e.target.checked
                      setShowRecipientName(next)
                      if (share) void updateSettings({ showRecipientName: next })
                    }}
                  />
                  <span>Show my full name</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={showDescription}
                    disabled={acting}
                    onChange={(e) => {
                      const next = e.target.checked
                      setShowDescription(next)
                      if (share) void updateSettings({ showDescription: next })
                    }}
                  />
                  <span>Show approved summary / description</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={showInstitutionName}
                    disabled={acting}
                    onChange={(e) => {
                      const next = e.target.checked
                      setShowInstitutionName(next)
                      if (share) void updateSettings({ showInstitutionName: next })
                    }}
                  />
                  <span>Show institution name</span>
                </label>
              </fieldset>

              {!share ? (
                <div className="space-y-3">
                  <label className="flex items-start gap-2 rounded-xl border border-border bg-muted/15 p-3 text-xs leading-relaxed">
                    <input
                      type="checkbox"
                      checked={consentAccepted}
                      onChange={(e) => setConsentAccepted(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      I consent to making the previewed credential information accessible through a
                      public verification link. I understand that third-party platforms may cache or
                      copy shared content even after revocation.
                    </span>
                  </label>
                  <button
                    type="button"
                    disabled={!consentAccepted || acting}
                    onClick={() => void enableSharing()}
                    className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
                  >
                    <ShieldCheck size={15} aria-hidden="true" />
                    {acting ? 'Creating Link…' : 'Create Verification Link'}
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="rounded-xl border border-border bg-muted/20 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-mono text-muted-foreground">{share.verificationRef}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 font-semibold ${
                          share.status === 'ACTIVE'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {share.status === 'ACTIVE' ? 'Public' : 'Disabled'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={share.publicUrl}
                        aria-label="Public verification URL"
                        className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-[11px]"
                      />
                      <button
                        type="button"
                        onClick={() => void copyUrl()}
                        className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-lg bg-primary px-3 text-[11px] font-semibold text-primary-foreground"
                      >
                        {copied ? <Check size={13} /> : <Copy size={13} />}
                        {copied ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <a
                      href={share.publicUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                    >
                      Open verification page <ExternalLink size={12} />
                    </a>
                  </div>

                  {/* LinkedIn Primary & Add-to-Profile Actions */}
                  {share.status === 'ACTIVE' && (
                    <div className="space-y-3 rounded-xl border border-border bg-muted/15 p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                          Suggested Caption
                        </span>
                        <div className="flex gap-1">
                          {(['professional', 'short', 'celebratory'] as const).map((st) => (
                            <button
                              key={st}
                              type="button"
                              onClick={() => setCaptionStyle(st)}
                              className={`rounded-full px-2 py-0.5 text-[10px] font-medium transition ${
                                captionStyle === st
                                  ? 'bg-primary text-primary-foreground'
                                  : 'border border-border bg-background text-muted-foreground hover:bg-muted'
                              }`}
                            >
                              {st === 'short' ? 'Short' : st[0].toUpperCase() + st.slice(1)}
                            </button>
                          ))}
                        </div>
                      </div>
                      <textarea
                        rows={4}
                        value={captionText}
                        onChange={(e) => setCaptionText(e.target.value)}
                        aria-label="Editable LinkedIn caption"
                        className="w-full rounded-lg border border-border bg-background p-2.5 text-xs leading-relaxed"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={openLinkedInShare}
                          className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#0A66C2] px-3.5 text-xs font-semibold text-white hover:opacity-95"
                        >
                          <Share2 size={13} aria-hidden="true" /> Share on LinkedIn
                        </button>
                        <button
                          type="button"
                          onClick={() => void copyCaption()}
                          className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-3 text-xs font-medium hover:bg-muted"
                        >
                          {captionCopied ? <Check size={13} /> : <Copy size={13} />}
                          {captionCopied ? 'Copied' : 'Copy Caption'}
                        </button>
                      </div>
                      {linkedInProfileUrl && (
                        <a
                          href={linkedInProfileUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-lg border border-[#0A66C2]/40 bg-[#0A66C2]/5 px-3 text-xs font-semibold text-[#0A66C2] hover:bg-[#0A66C2]/10"
                        >
                          <Award size={13} aria-hidden="true" /> Add to LinkedIn Profile
                        </a>
                      )}
                      <p className="text-[11px] text-muted-foreground">
                        LinkedIn does not prefill post captions automatically. Copy your caption above, then paste it on LinkedIn.
                      </p>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setShowQr((v) => !v)}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-xs font-medium hover:bg-muted"
                    >
                      {showQr ? 'Hide QR Code' : 'Show QR Code'}
                    </button>
                    <button
                      type="button"
                      disabled={acting}
                      onClick={() =>
                        void updateSettings({
                          status: share.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE',
                        })
                      }
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-xs font-medium hover:bg-muted disabled:opacity-50"
                    >
                      {share.status === 'ACTIVE' ? 'Disable Sharing' : 'Re-enable Sharing'}
                    </button>
                    <button
                      type="button"
                      disabled={acting}
                      onClick={() => void replaceLink()}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-xs font-medium hover:bg-muted disabled:opacity-50"
                    >
                      <RefreshCw size={12} /> Replace Link
                    </button>
                    <button
                      type="button"
                      disabled={acting}
                      onClick={() => void revokeLink()}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-destructive/30 px-3 text-xs font-medium text-destructive hover:bg-destructive/10 disabled:opacity-50"
                    >
                      <ShieldOff size={12} /> Revoke Link
                    </button>
                  </div>

                  {showQr && share.status === 'ACTIVE' && (
                    <div className="flex justify-center rounded-xl border border-border bg-muted/15 p-4">
                      <VerificationQrCode url={share.publicUrl} refCode={share.verificationRef} size={156} showDownloads />
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
