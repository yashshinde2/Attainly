'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  Image as ImageIcon,
  RotateCw,
  Save,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { mapConfigToLegacyCategory } from '@/lib/classification'
import { buildAchievementCategoryOptions, PARTICIPATION_LEVEL_OPTIONS } from '@/lib/classifications/catalog'
import { SmartSelect } from '@/components/ui/smart-select'
import type { AchievementCategoryConfig } from '@/generated/prisma/client'

interface OwnedDocItem {
  id: string
  originalFilename: string
  mimeType: string
  sizeBytes: number
  pathname: string
}

interface DraftPhotoItem {
  documentId: string
  originalFilename: string
  pathname: string
  displayOrder: number
  isCover: boolean
  caption: string
}

export interface AchievementDraftSummary {
  id: string
  title: string
  categoryCode: string | null
  organizer: string | null
  awardedAt: string | null
  primaryCertificateDocumentId: string | null
  version: number
  lastSavedAt: string
}

export function AchievementEvidenceWizard({
  categories,
  initialDrafts = [],
  onClose,
}: {
  categories: AchievementCategoryConfig[]
  initialDrafts?: AchievementDraftSummary[]
  onClose: () => void
}) {
  const router = useRouter()
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1)
  const [draftId, setDraftId] = useState<string | null>(null)
  const [draftVersion, setDraftVersion] = useState<number | undefined>(undefined)
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null)

  // Step 1: Certificate
  const [certDoc, setCertDoc] = useState<OwnedDocItem | null>(null)
  const [existingDocs, setExistingDocs] = useState<OwnedDocItem[]>([])
  const [showDocPicker, setShowDocPicker] = useState(false)
  const [uploadingCert, setUploadingCert] = useState(false)

  // Step 2: Details
  const categoryOptions = buildAchievementCategoryOptions(categories, { forNewRecord: true })
  const [title, setTitle] = useState('')
  const [categoryCode, setCategoryCode] = useState(categories[0]?.code ?? 'TECHNICAL')
  const [subcategory, setSubcategory] = useState('')
  const [organizer, setOrganizer] = useState('')
  const [awardedAt, setAwardedAt] = useState('')
  const [status, setStatus] = useState<'PARTICIPATION' | 'WINNER'>('PARTICIPATION')
  const [participationLevel, setParticipationLevel] = useState('')
  const [teamType, setTeamType] = useState('INDIVIDUAL')
  const [teamName, setTeamName] = useState('')
  const [result, setResult] = useState('')
  const [description, setDescription] = useState('')

  // Step 3: Event Photographs (0–5)
  const [photos, setPhotos] = useState<DraftPhotoItem[]>([])
  const [uploadingPhoto, setUploadingPhoto] = useState(false)
  const [previewRotation, setPreviewRotation] = useState(0)

  // Feedback
  const [saving, setSaving] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  async function uploadSingleFile(file: File): Promise<OwnedDocItem> {
    const fd = new FormData()
    fd.append('file', file)
    const res = await fetch('/api/documents', { method: 'POST', body: fd })
    const json = (await res.json()) as { error?: string; document?: OwnedDocItem; id?: string; pathname?: string; originalFilename?: string; mimeType?: string; sizeBytes?: number }
    if (!res.ok) throw new Error(json.error || 'Upload failed.')
    const doc = json.document ?? (json.id && json.pathname ? {
      id: json.id,
      pathname: json.pathname,
      originalFilename: json.originalFilename || file.name,
      mimeType: json.mimeType || file.type,
      sizeBytes: json.sizeBytes || file.size,
    } : null)
    if (!doc) throw new Error('Server did not return document metadata.')
    return doc
  }

  async function handleCertFile(file: File | undefined) {
    if (!file) return
    setUploadingCert(true)
    setError(null)
    try {
      const doc = await uploadSingleFile(file)
      setCertDoc(doc)
      setNotice(`Certificate uploaded: ${doc.originalFilename}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to upload certificate.')
    } finally {
      setUploadingCert(false)
    }
  }

  async function openExistingDocs() {
    setShowDocPicker(true)
    setError(null)
    try {
      const res = await fetch('/api/documents/mine?pageSize=20')
      const json = (await res.json()) as { items?: OwnedDocItem[]; error?: string }
      if (!res.ok) throw new Error(json.error || 'Unable to load documents.')
      setExistingDocs(json.items ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load existing documents.')
    }
  }

  async function handlePhotoFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return
    const remaining = 5 - photos.length
    if (remaining <= 0) {
      setError('Maximum of 5 event photographs allowed per achievement.')
      return
    }
    const toUpload = Array.from(fileList)
    if (toUpload.length > remaining) {
      setError(`You can add ${remaining} more photograph${remaining === 1 ? '' : 's'} (maximum 5 total). Only the first ${remaining} will be uploaded.`)
    } else {
      setError(null)
    }
    setUploadingPhoto(true)
    try {
      const next: DraftPhotoItem[] = []
      for (const f of toUpload.slice(0, remaining)) {
        const doc = await uploadSingleFile(f)
        next.push({
          documentId: doc.id,
          originalFilename: doc.originalFilename,
          pathname: doc.pathname,
          displayOrder: photos.length + next.length,
          isCover: photos.length === 0 && next.length === 0,
          caption: '',
        })
      }
      setPhotos((prev) => [...prev, ...next])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to upload photograph.')
    } finally {
      setUploadingPhoto(false)
    }
  }

  function movePhoto(index: number, delta: -1 | 1) {
    setPhotos((prev) => {
      const target = index + delta
      if (target < 0 || target >= prev.length) return prev
      const copy = [...prev]
      const [moved] = copy.splice(index, 1)
      copy.splice(target, 0, moved)
      return copy.map((p, i) => ({ ...p, displayOrder: i }))
    })
  }

  function setCoverPhoto(documentId: string) {
    setPhotos((prev) => prev.map((p) => ({ ...p, isCover: p.documentId === documentId })))
  }

  async function saveDraft(): Promise<{ id: string; version: number } | null> {
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/achievements/drafts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(draftId ? { draftId, expectedVersion: draftVersion } : {}),
          title: title.trim(),
          category: mapConfigToLegacyCategory(categoryCode),
          categoryCode,
          subcategory: subcategory.trim() || null,
          status,
          participationLevel: participationLevel || null,
          teamType,
          teamName: teamType === 'TEAM' ? teamName.trim() || null : null,
          result: result.trim() || null,
          organizer: organizer.trim() || null,
          description: description.trim() || null,
          awardedAt: awardedAt || null,
          primaryCertificateDocumentId: certDoc?.id ?? null,
          eventPhotos: photos.map((p, i) => ({
            documentId: p.documentId,
            displayOrder: i,
            isCover: p.isCover,
            caption: p.caption.trim() || null,
          })),
        }),
      })
      const json = (await res.json()) as {
        error?: string
        draft?: { id: string; version: number; lastSavedAt: string }
      }
      if (!res.ok || !json.draft) throw new Error(json.error || 'Unable to save draft.')
      setDraftId(json.draft.id)
      setDraftVersion(json.draft.version)
      setLastSavedAt(json.draft.lastSavedAt)
      setNotice('Draft saved.')
      return { id: json.draft.id, version: json.draft.version }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save draft.')
      return null
    } finally {
      setSaving(false)
    }
  }

  async function handleSubmit() {
    if (submitting) return
    setError(null)
    if (!title.trim()) { setError('Achievement title is required.'); setStep(2); return }
    if (!organizer.trim()) { setError('Organizer is required.'); setStep(2); return }
    if (!awardedAt) { setError('Achievement date is required.'); setStep(2); return }
    if (!certDoc) { setError('A valid primary certificate is required before submitting.'); setStep(1); return }

    setSubmitting(true)
    try {
      const saved = await saveDraft()
      if (!saved) return
      const res = await fetch(`/api/achievements/drafts/${saved.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedVersion: saved.version }),
      })
      const json = (await res.json()) as { error?: string; achievementId?: string }
      if (!res.ok) throw new Error(json.error || 'Unable to submit achievement.')
      setNotice('Achievement submitted for verification.')
      router.refresh()
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Submission failed.')
    } finally {
      setSubmitting(false)
    }
  }

  const stepLabels = ['1. Certificate', '2. Details', '3. Photos', '4. Review'] as const

  return (
    <div className="mb-6 rounded-2xl border border-border bg-muted/15 p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Submit Achievement</h3>
          <p className="text-[11px] text-muted-foreground">
            {lastSavedAt ? `Draft saved at ${new Date(lastSavedAt).toLocaleTimeString()}` : 'Saved on server — never stored in browser local storage.'}
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close achievement wizard" className="rounded-lg p-1.5 hover:bg-muted">
          <X size={16} />
        </button>
      </div>

      {/* Step Indicator */}
      <nav aria-label="Achievement submission steps" className="flex flex-wrap gap-1.5">
        {stepLabels.map((lbl, idx) => {
          const s = (idx + 1) as 1 | 2 | 3 | 4
          return (
            <button
              key={lbl}
              type="button"
              onClick={() => setStep(s)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                step === s
                  ? 'bg-primary text-primary-foreground'
                  : 'border border-border bg-background text-muted-foreground hover:bg-muted'
              }`}
            >
              {lbl}
            </button>
          )
        })}
      </nav>

      {initialDrafts.length > 0 && !draftId && (
        <div className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-muted-foreground">
          You have {initialDrafts.length} saved draft{initialDrafts.length === 1 ? '' : 's'} available on your profile.
        </div>
      )}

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

      {/* STEP 1 — CERTIFICATE */}
      {step === 1 && (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">
            Upload your primary certificate (PDF, JPEG, PNG, or WebP) or select an existing document. Optional while saving as a draft; required before final submission.
          </p>
          <div className="flex flex-wrap gap-2">
            <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:opacity-90">
              <Upload size={13} />
              {uploadingCert ? 'Uploading…' : certDoc ? 'Replace Certificate' : 'Upload Certificate'}
              <input
                type="file"
                accept="application/pdf,image/jpeg,image/png,image/webp"
                className="sr-only"
                disabled={uploadingCert}
                onChange={(e) => void handleCertFile(e.target.files?.[0])}
              />
            </label>
            <button
              type="button"
              onClick={() => void openExistingDocs()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-border bg-background px-3 text-xs font-medium hover:bg-muted"
            >
              <FileText size={13} /> Choose Existing Document
            </button>
            <button
              type="button"
              onClick={() => setStep(2)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-border bg-background px-3 text-xs font-medium hover:bg-muted"
            >
              Enter Manually
            </button>
          </div>

          {certDoc && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background p-3 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 size={15} className="shrink-0 text-emerald-600" />
                <div className="min-w-0">
                  <p className="font-medium truncate">{certDoc.originalFilename}</p>
                  <p className="text-[11px] text-muted-foreground">{Math.round(certDoc.sizeBytes / 1024)} KB · {certDoc.mimeType}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewRotation((r) => (r + 90) % 360)}
                  className="rounded-lg border border-border px-2 py-1 text-[11px] hover:bg-muted inline-flex items-center gap-1"
                >
                  <RotateCw size={11} /> Rotate Preview
                </button>
                <button
                  type="button"
                  onClick={() => setCertDoc(null)}
                  className="rounded-lg border border-destructive/30 px-2 py-1 text-[11px] text-destructive hover:bg-destructive/10"
                >
                  Remove
                </button>
              </div>
            </div>
          )}

          {showDocPicker && (
            <div className="rounded-xl border border-border bg-background p-3 space-y-2">
              <div className="flex items-center justify-between text-xs font-medium">
                <span>Select an uploaded document</span>
                <button type="button" onClick={() => setShowDocPicker(false)} className="text-muted-foreground hover:text-foreground">Close</button>
              </div>
              <div className="max-h-48 overflow-y-auto divide-y divide-border">
                {existingDocs.length === 0 ? (
                  <p className="py-3 text-xs text-muted-foreground">No existing documents found.</p>
                ) : (
                  existingDocs.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => {
                        setCertDoc(d)
                        setShowDocPicker(false)
                      }}
                      className="flex w-full items-center justify-between px-2 py-2 text-left text-xs hover:bg-muted/50"
                    >
                      <span className="truncate font-medium">{d.originalFilename}</span>
                      <span className="text-[11px] text-muted-foreground shrink-0 ml-2">{Math.round(d.sizeBytes / 1024)} KB</span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* STEP 2 — DETAILS */}
      {step === 2 && (
        <div className="grid gap-3 sm:grid-cols-2 text-xs">
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-medium text-muted-foreground mb-1">Achievement Title *</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} className="w-full min-h-[38px] rounded-xl border border-input bg-background px-3 text-xs" placeholder="Smart India Hackathon Finalist" />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-muted-foreground mb-1">Category *</label>
            <SmartSelect
              id="wiz-cat-code"
              name="categoryCode"
              ariaLabel="Achievement category"
              value={categoryCode}
              onChange={(val) => { if (val) setCategoryCode(val) }}
              options={categoryOptions}
              placeholder="Select category"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-muted-foreground mb-1">Subcategory</label>
            <input value={subcategory} onChange={(e) => setSubcategory(e.target.value)} className="w-full min-h-[38px] rounded-xl border border-input bg-background px-3 text-xs" placeholder="Hackathon, Coding, Sports…" />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-muted-foreground mb-1">Organizer *</label>
            <input value={organizer} onChange={(e) => setOrganizer(e.target.value)} className="w-full min-h-[38px] rounded-xl border border-input bg-background px-3 text-xs" placeholder="Ministry of Education / IEEE" />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-muted-foreground mb-1">Achievement Date *</label>
            <input type="date" value={awardedAt} onChange={(e) => setAwardedAt(e.target.value)} className="w-full min-h-[38px] rounded-xl border border-input bg-background px-3 text-xs" />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-muted-foreground mb-1">Status *</label>
            <select value={status} onChange={(e) => setStatus(e.target.value === 'WINNER' ? 'WINNER' : 'PARTICIPATION')} className="w-full min-h-[38px] rounded-xl border border-input bg-background px-3 text-xs">
              <option value="PARTICIPATION">Participation</option>
              <option value="WINNER">Winner</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-muted-foreground mb-1">Participation Level</label>
            <select value={participationLevel} onChange={(e) => setParticipationLevel(e.target.value)} className="w-full min-h-[38px] rounded-xl border border-input bg-background px-3 text-xs">
              <option value="">Select level</option>
              {PARTICIPATION_LEVEL_OPTIONS.map((o) => (
                <option key={o.code} value={o.code}>{o.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-muted-foreground mb-1">Participation Type</label>
            <select value={teamType} onChange={(e) => setTeamType(e.target.value)} className="w-full min-h-[38px] rounded-xl border border-input bg-background px-3 text-xs">
              <option value="INDIVIDUAL">Individual</option>
              <option value="TEAM">Team</option>
            </select>
          </div>
          {teamType === 'TEAM' && (
            <div>
              <label className="block text-[11px] font-medium text-muted-foreground mb-1">Team Name</label>
              <input value={teamName} onChange={(e) => setTeamName(e.target.value)} className="w-full min-h-[38px] rounded-xl border border-input bg-background px-3 text-xs" />
            </div>
          )}
          {status === 'WINNER' && (
            <div>
              <label className="block text-[11px] font-medium text-muted-foreground mb-1">Position / Result</label>
              <input value={result} onChange={(e) => setResult(e.target.value)} className="w-full min-h-[38px] rounded-xl border border-input bg-background px-3 text-xs" placeholder="First Place / Gold Medal" />
            </div>
          )}
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-medium text-muted-foreground mb-1">Description</label>
            <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs" />
          </div>
        </div>
      )}

      {/* STEP 3 — EVENT PHOTOGRAPHS */}
      {step === 3 && (
        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-muted-foreground">Optional event photographs (JPEG, PNG, WebP). Private by default.</p>
            <span className="rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-medium">{photos.length} of 5 photographs</span>
          </div>
          <label className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-border bg-background px-3.5 text-xs font-medium ${photos.length >= 5 ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer hover:bg-muted'}`}>
            <ImageIcon size={13} /> {uploadingPhoto ? 'Uploading…' : 'Add Photographs'}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              disabled={uploadingPhoto || photos.length >= 5}
              className="sr-only"
              onChange={(e) => void handlePhotoFiles(e.target.files)}
            />
          </label>
          <div className="space-y-2">
            {photos.map((p, idx) => (
              <div key={p.documentId} className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-background p-2.5">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-medium">{p.originalFilename}</span>
                    {p.isCover && <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">Cover</span>}
                  </div>
                  <input
                    value={p.caption}
                    onChange={(e) => setPhotos((prev) => prev.map((x) => (x.documentId === p.documentId ? { ...x, caption: e.target.value } : x)))}
                    placeholder="Optional caption"
                    className="w-full rounded-lg border border-input bg-background px-2 py-1 text-[11px]"
                  />
                </div>
                <div className="flex items-center gap-1">
                  <button type="button" onClick={() => movePhoto(idx, -1)} disabled={idx === 0} aria-label="Move photograph up" className="rounded border border-border p-1 disabled:opacity-40"><ChevronUp size={12} /></button>
                  <button type="button" onClick={() => movePhoto(idx, 1)} disabled={idx === photos.length - 1} aria-label="Move photograph down" className="rounded border border-border p-1 disabled:opacity-40"><ChevronDown size={12} /></button>
                  <button type="button" onClick={() => setCoverPhoto(p.documentId)} aria-label="Set as cover photograph" className="rounded border border-border p-1 text-amber-600 hover:bg-muted"><Star size={12} /></button>
                  <button type="button" onClick={() => setPhotos((prev) => prev.filter((x) => x.documentId !== p.documentId))} aria-label="Remove photograph" className="rounded border border-destructive/30 p-1 text-destructive hover:bg-destructive/10"><Trash2 size={12} /></button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* STEP 4 — REVIEW & SUBMIT */}
      {step === 4 && (
        <div className="space-y-3 rounded-xl border border-border bg-background p-3 text-xs">
          <div className="grid gap-2 sm:grid-cols-2">
            <div><span className="text-muted-foreground">Title:</span> <strong>{title || 'Missing'}</strong></div>
            <div><span className="text-muted-foreground">Organizer:</span> <strong>{organizer || 'Missing'}</strong></div>
            <div><span className="text-muted-foreground">Date:</span> <strong>{awardedAt || 'Missing'}</strong></div>
            <div><span className="text-muted-foreground">Category:</span> <strong>{categoryCode}</strong></div>
            <div><span className="text-muted-foreground">Status:</span> <strong>{status}</strong></div>
            <div><span className="text-muted-foreground">Photos:</span> <strong>{photos.length} of 5</strong></div>
          </div>
          <div className="border-t border-border pt-2">
            <span className="text-muted-foreground">Primary Certificate:</span>{' '}
            <strong className={certDoc ? 'text-emerald-700 dark:text-emerald-300' : 'text-destructive'}>
              {certDoc ? certDoc.originalFilename : 'Required before submitting'}
            </strong>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Submitting sends this achievement to your institution&apos;s Verification Center. Event photographs remain private by default.
          </p>
        </div>
      )}

      {/* Footer Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <div className="flex gap-2">
          <button type="button" disabled={step === 1} onClick={() => setStep((s) => Math.max(1, s - 1) as 1 | 2 | 3 | 4)} className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-border bg-background px-3 text-xs disabled:opacity-40">
            <ArrowLeft size={13} /> Back
          </button>
          <button type="button" disabled={saving} onClick={() => void saveDraft()} className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-border bg-background px-3 text-xs font-medium hover:bg-muted disabled:opacity-50">
            <Save size={13} /> {saving ? 'Saving…' : 'Save Draft'}
          </button>
        </div>
        {step < 4 ? (
          <button type="button" onClick={() => setStep((s) => Math.min(4, s + 1) as 1 | 2 | 3 | 4)} className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground">
            Next <ArrowRight size={13} />
          </button>
        ) : (
          <button type="button" disabled={submitting || !certDoc} onClick={() => void handleSubmit()} className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:opacity-50">
            <CheckCircle2 size={13} /> {submitting ? 'Submitting…' : 'Submit for Verification'}
          </button>
        )}
      </div>
    </div>
  )
}
