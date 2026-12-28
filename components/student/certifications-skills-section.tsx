'use client'

import { useActionState, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import { AlertTriangle, Clock, Edit3, ExternalLink, FileScan, PenLine, Plus, Share2 } from 'lucide-react'
import {
  addStudentCertification,
  addStudentSkill,
  deleteStudentCertification,
  deleteStudentSkill,
  updateStudentCertification,
  updateStudentSkill,
  type StudentActionState,
} from '@/app/actions/student'
import type { StudentCertification, StudentSkill } from '@/generated/prisma/client'
import { RecordShareDialog } from '@/components/shared/record-share-dialog'
import {
  ExtractionProgress,
} from '@/components/document-extraction/extraction-progress'
import {
  ExtractionReview,
  type AppliedCertificationValues,
} from '@/components/document-extraction/extraction-review'
import {
  ExtractionCancelledError,
  type CertificationExtractionOutput,
  type ExtractionLanguageMode,
  type ExtractionProgressEvent,
  type ExtractionStage,
} from '@/lib/document-extraction/types'
import { ocrWorkerManager } from '@/lib/document-extraction/worker-manager'
import {
  ACCREDITATION_CRITERIA,
  ActionMessage,
  ConfirmDeleteForm,
  DocumentPreviewLink,
  ReviewerFeedbackBanner,
  SingleDocumentUploadField,
  StudentSectionHeader,
  VerificationBadge,
  studentFieldClass,
  studentLabelClass,
} from './shared-ui'
import {
  DuplicateRecordSuggestionBanner,
  FormDraftBanner,
} from '@/components/shared/smart-evidence-uploader'
import { CERTIFICATE_ISSUER_SUGGESTIONS } from '@/lib/classifications/form-rules'

const initialState: StudentActionState = { status: 'idle', message: '' }

const utcDateFormatter = new Intl.DateTimeFormat('en-US', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})

function formatUtcDate(value: Date | string): string {
  return utcDateFormatter.format(new Date(value))
}

export function StudentCertificationsSkillsSection({
  certifications,
  skills,
}: {
  certifications: StudentCertification[]
  skills: StudentSkill[]
}) {
  const { data: session } = useSession()
  const [certAddState, certAddAction, certAddPending] = useActionState(addStudentCertification, initialState)
  const [certEditState, certEditAction, certEditPending] = useActionState(updateStudentCertification, initialState)
  const [certDelState, certDelAction] = useActionState(deleteStudentCertification, initialState)
  const [editingCertId, setEditingCertId] = useState<string | null>(null)
  const [sharingCert, setSharingCert] = useState<StudentCertification | null>(null)

  const [skillAddState, skillAddAction, skillAddPending] = useActionState(addStudentSkill, initialState)
  const [skillEditState, skillEditAction, skillEditPending] = useActionState(updateStudentSkill, initialState)
  const [skillDelState, skillDelAction] = useActionState(deleteStudentSkill, initialState)
  const [editingSkillId, setEditingSkillId] = useState<string | null>(null)
  const [draftCertName, setDraftCertName] = useState('')
  const [certIssuer, setCertIssuer] = useState('')
  const [certCredentialId, setCertCredentialId] = useState('')
  const [certCredentialUrl, setCertCredentialUrl] = useState('')
  const [certDuration, setCertDuration] = useState('')
  const [certSkills, setCertSkills] = useState('')
  const [certIssuedAt, setCertIssuedAt] = useState('')
  const [certExpiresAt, setCertExpiresAt] = useState('')
  const certFormRef = useRef<HTMLFormElement>(null)
  const [clientNow, setClientNow] = useState<number | null>(null)

  // Document extraction state (lazy — zero OCR initialization on page load)
  const [entryMode, setEntryMode] = useState<'auto' | 'manual'>('auto')
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [ocrLanguage, setOcrLanguage] = useState<ExtractionLanguageMode>('eng')
  const [ocrStage, setOcrStage] = useState<ExtractionStage>('idle')
  const [ocrProgress, setOcrProgress] = useState<ExtractionProgressEvent | null>(null)
  const [ocrError, setOcrError] = useState<string | null>(null)
  const [ocrOutput, setOcrOutput] = useState<CertificationExtractionOutput | null>(null)
  const [showReview, setShowReview] = useState(false)
  const extractionRunIdRef = useRef(0)

  useEffect(() => {
    setClientNow(Date.now())
  }, [])

  useEffect(() => {
    if (!selectedFile) {
      setPreviewUrl(null)
      return
    }
    const url = URL.createObjectURL(selectedFile)
    setPreviewUrl(url)
    return () => {
      URL.revokeObjectURL(url)
    }
  }, [selectedFile])

  useEffect(() => {
    return () => {
      extractionRunIdRef.current += 1
      ocrWorkerManager.cancelActive()
    }
  }, [])

  useEffect(() => {
    if (certAddState.status === 'success') {
      setDraftCertName('')
      setCertIssuer('')
      setCertCredentialId('')
      setCertCredentialUrl('')
      setCertDuration('')
      setCertSkills('')
      setCertIssuedAt('')
      setCertExpiresAt('')
      setSelectedFile(null)
      setOcrOutput(null)
      setOcrStage('idle')
      setOcrProgress(null)
      setOcrError(null)
      setShowReview(false)
    }
  }, [certAddState])

  const runExtraction = useCallback(
    async (file: File, language: ExtractionLanguageMode) => {
      const runId = ++extractionRunIdRef.current
      setOcrError(null)
      setOcrOutput(null)
      setShowReview(false)
      setOcrStage('preparing')
      setOcrProgress({ stage: 'preparing', message: 'Preparing document…' })

      try {
        // Dynamic import keeps OCR code completely out of initial page bundle
        const { extractCertificationFromFile } = await import('@/lib/document-extraction/document-processor')
        const output = await extractCertificationFromFile({
          file,
          language,
          onProgress: (event) => {
            if (extractionRunIdRef.current !== runId) return
            setOcrStage(event.stage)
            setOcrProgress(event)
          },
        })
        if (extractionRunIdRef.current !== runId) return
        setOcrOutput(output)
        setOcrStage('ready')
        setOcrProgress({ stage: 'ready', message: 'Ready for review', ratio: 1 })
        setShowReview(true)
      } catch (err) {
        if (extractionRunIdRef.current !== runId) return
        if (err instanceof ExtractionCancelledError) {
          setOcrStage('cancelled')
          setOcrProgress({ stage: 'cancelled', message: 'Reading cancelled' })
          setOcrError('You can retry reading this document or enter details manually.')
          return
        }
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Unable to read this document. You can still enter details manually.'
        setOcrStage('error')
        setOcrProgress({ stage: 'error', message: 'Unable to read document' })
        setOcrError(message)
      }
    },
    [],
  )

  const handleFileSelected = useCallback(
    (file: File) => {
      setSelectedFile(file)
      if (entryMode === 'auto') {
        void runExtraction(file, ocrLanguage)
      }
    },
    [entryMode, ocrLanguage, runExtraction],
  )

  const handleFileCleared = useCallback(() => {
    extractionRunIdRef.current += 1
    ocrWorkerManager.cancelActive()
    setSelectedFile(null)
    setOcrOutput(null)
    setOcrStage('idle')
    setOcrProgress(null)
    setOcrError(null)
    setShowReview(false)
  }, [])

  const handleCancelExtraction = useCallback(() => {
    extractionRunIdRef.current += 1
    ocrWorkerManager.cancelActive()
    setOcrStage('cancelled')
    setOcrProgress({ stage: 'cancelled', message: 'Reading cancelled' })
    setOcrError('Reading stopped. You can retry or enter details manually.')
  }, [])

  const handleApplySuggestions = useCallback((values: AppliedCertificationValues) => {
    if (values.name !== undefined) setDraftCertName(values.name)
    if (values.issuer !== undefined) setCertIssuer(values.issuer)
    if (values.credentialId !== undefined) setCertCredentialId(values.credentialId)
    if (values.credentialUrl !== undefined) setCertCredentialUrl(values.credentialUrl)
    if (values.duration !== undefined) setCertDuration(values.duration)
    if (values.skillsEarned !== undefined) setCertSkills(values.skillsEarned)
    if (values.issuedAt !== undefined) setCertIssuedAt(values.issuedAt)
    if (values.expiresAt !== undefined) setCertExpiresAt(values.expiresAt)
    setShowReview(false)
  }, [])

  const methodLabel = useMemo(() => {
    if (!ocrOutput) return ''
    switch (ocrOutput.document.method) {
      case 'digital-pdf':
        return 'PDF text'
      case 'ocr-pdf':
        return 'Scanned PDF OCR'
      case 'mixed-pdf':
        return 'Mixed PDF text + OCR'
      default:
        return 'Image OCR'
    }
  }, [ocrOutput])

  useEffect(() => {
    if (certEditState.status === 'success') {
      setEditingCertId(null)
    }
  }, [certEditState])

  useEffect(() => {
    if (skillEditState.status === 'success') {
      setEditingSkillId(null)
    }
  }, [skillEditState])

  const expiryAlerts = useMemo(() => {
    if (clientNow === null) return []
    const sixtyDaysMs = 60 * 24 * 60 * 60 * 1000
    return certifications
      .filter((c) => c.expiresAt && new Date(c.expiresAt).getTime() - clientNow <= sixtyDaysMs)
      .map((c) => {
        const days = Math.ceil((new Date(c.expiresAt!).getTime() - clientNow) / (24 * 60 * 60 * 1000))
        return { id: c.id, name: c.name, days, isExpired: days < 0 }
      })
  }, [certifications, clientNow])

  return (
    <div className="mt-6 flex flex-col gap-6">
      {/* Certifications */}
      <section className="rounded-[20px] border border-[var(--stroke)] bg-[var(--surface)] p-5 shadow-[0_3px_6px_rgba(19,34,73,0.03)] sm:p-7">
        <StudentSectionHeader
          title="Certifications"
          description="Track professional certificates with credential IDs, verification URLs, durations, expiry dates, and skills earned."
          badge={`${certifications.length} Certifications`}
        />

        {expiryAlerts.length > 0 && (
          <div
            role="status"
            className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-900 dark:text-amber-200"
          >
            <div className="flex items-center gap-1.5 font-semibold">
              <Clock size={14} />
              <span>Credential Expiry Tracking ({expiryAlerts.length} attention needed)</span>
            </div>
            <ul className="mt-1.5 space-y-1">
              {expiryAlerts.map((a) => (
                <li key={a.id} className="flex items-center gap-1.5">
                  <AlertTriangle size={12} className="shrink-0" />
                  <span>
                    <strong>{a.name}</strong> —{' '}
                    {a.isExpired
                      ? `Expired ${Math.abs(a.days)} day(s) ago`
                      : `Expires in ${a.days} day(s)`}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <form ref={certFormRef} action={certAddAction} className="mb-6 grid gap-4 rounded-xl border border-border bg-muted/20 p-4 sm:grid-cols-3">
          <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--stroke)] bg-[var(--surface)] px-3.5 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={entryMode === 'auto'}
                onClick={() => setEntryMode('auto')}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  entryMode === 'auto'
                    ? 'bg-primary text-primary-foreground'
                    : 'border border-[var(--input)] bg-[var(--surface)] text-[var(--ink)] hover:bg-muted'
                }`}
              >
                <FileScan size={14} aria-hidden="true" /> Upload &amp; Auto-fill
              </button>
              <button
                type="button"
                aria-pressed={entryMode === 'manual'}
                onClick={() => {
                  setEntryMode('manual')
                  if (
                    ocrStage === 'preparing' ||
                    ocrStage === 'reading-pdf' ||
                    ocrStage === 'loading-engine' ||
                    ocrStage === 'recognizing-text' ||
                    ocrStage === 'identifying-fields'
                  ) {
                    handleCancelExtraction()
                  }
                }}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  entryMode === 'manual'
                    ? 'bg-primary text-primary-foreground'
                    : 'border border-[var(--input)] bg-[var(--surface)] text-[var(--ink)] hover:bg-muted'
                }`}
              >
                <PenLine size={14} aria-hidden="true" /> Enter manually
              </button>
            </div>
            <p className="text-xs text-[var(--subtle)]">
              {entryMode === 'auto'
                ? 'Choose a certificate to read details privately in your browser before saving.'
                : 'Fill in certification details directly and attach proof below.'}
            </p>
          </div>

          <div className="sm:col-span-3 space-y-3">
            <SingleDocumentUploadField
              id="cert-file"
              name="fileUrl"
              label="Certificate Proof (PDF / JPG / PNG / WebP)"
              buttonLabel={entryMode === 'auto' ? 'Upload & Auto-fill Certificate' : undefined}
              onFileSelected={handleFileSelected}
              onFileCleared={handleFileCleared}
            />

            {selectedFile && previewUrl && (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--stroke)] bg-[var(--surface)] p-3">
                {selectedFile.type.startsWith('image/') ? (
                  <img
                    src={previewUrl}
                    alt={`Preview of ${selectedFile.name}`}
                    className="h-20 w-28 rounded-lg border border-border object-contain bg-muted/30"
                  />
                ) : (
                  <div className="flex h-20 w-28 flex-col items-center justify-center rounded-lg border border-border bg-muted/30 text-[var(--subtle)]">
                    <FileScan size={20} aria-hidden="true" />
                    <span className="mt-1 text-[10px] font-medium uppercase">PDF</span>
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-[var(--ink)]">{selectedFile.name}</p>
                  <p className="text-[11px] text-[var(--subtle)]">
                    {(selectedFile.size / 1024).toFixed(0)} KB · Same file is used for reading and upload (no duplicate upload).
                  </p>
                  {ocrStage === 'idle' && entryMode === 'manual' && (
                    <button
                      type="button"
                      onClick={() => {
                        setEntryMode('auto')
                        void runExtraction(selectedFile, ocrLanguage)
                      }}
                      className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-[var(--focus)] hover:underline"
                    >
                      <FileScan size={12} aria-hidden="true" /> Read details from this file
                    </button>
                  )}
                </div>
              </div>
            )}

            <ExtractionProgress
              stage={ocrStage}
              progress={ocrProgress}
              language={ocrLanguage}
              errorMessage={ocrError}
              fileName={selectedFile?.name}
              durationMs={ocrOutput?.processingMs}
              onLanguageChange={(nextLang) => {
                setOcrLanguage(nextLang)
                if (selectedFile && entryMode === 'auto') {
                  void runExtraction(selectedFile, nextLang)
                }
              }}
              onCancel={handleCancelExtraction}
              onRetry={() => {
                if (selectedFile) void runExtraction(selectedFile, ocrLanguage)
              }}
              onEnterManually={() => {
                setEntryMode('manual')
                setShowReview(false)
              }}
            />

            {showReview && ocrOutput && (
              <ExtractionReview
                candidates={ocrOutput.fields}
                methodLabel={methodLabel}
                existingValues={{
                  name: draftCertName,
                  issuer: certIssuer,
                  credentialId: certCredentialId,
                  credentialUrl: certCredentialUrl,
                  duration: certDuration,
                  skillsEarned: certSkills,
                  issuedAt: certIssuedAt,
                  expiresAt: certExpiresAt,
                }}
                expectedStudentName={session?.user?.name}
                onApply={handleApplySuggestions}
                onDismiss={() => setShowReview(false)}
              />
            )}
          </div>

          <FormDraftBanner
            draftKey="student-certification"
            formRef={certFormRef}
            clearWhenSuccess={certAddState.status === 'success'}
          />
          <div>
            <label htmlFor="cert-name" className={studentLabelClass}>Certificate Name</label>
            <input
              id="cert-name"
              name="name"
              required
              value={draftCertName}
              onChange={(e) => setDraftCertName(e.target.value)}
              className={studentFieldClass}
              placeholder="AWS Certified Cloud Practitioner"
            />
          </div>
          <DuplicateRecordSuggestionBanner type="CERTIFICATION" title={draftCertName} />
          <div>
            <label htmlFor="cert-issuer" className={studentLabelClass}>Issuing Organization</label>
            <input
              id="cert-issuer"
              name="issuer"
              list="cert-issuer-suggestions"
              value={certIssuer}
              onChange={(e) => setCertIssuer(e.target.value)}
              className={studentFieldClass}
              placeholder="Amazon Web Services (free text allowed)"
            />
            <datalist id="cert-issuer-suggestions">
              {CERTIFICATE_ISSUER_SUGGESTIONS.map((issuer) => (
                <option key={issuer} value={issuer} />
              ))}
            </datalist>
          </div>
          <div>
            <label htmlFor="cert-cred-id" className={studentLabelClass}>Credential ID</label>
            <input
              id="cert-cred-id"
              name="credentialId"
              value={certCredentialId}
              onChange={(e) => setCertCredentialId(e.target.value)}
              className={studentFieldClass}
              placeholder="AWS-CP-12345"
            />
          </div>
          <div>
            <label htmlFor="cert-cred-url" className={studentLabelClass}>Verification URL</label>
            <input
              id="cert-cred-url"
              name="credentialUrl"
              type="url"
              value={certCredentialUrl}
              onChange={(e) => setCertCredentialUrl(e.target.value)}
              className={studentFieldClass}
              placeholder="https://..."
            />
          </div>
          <div>
            <label htmlFor="cert-duration" className={studentLabelClass}>Duration</label>
            <input
              id="cert-duration"
              name="duration"
              value={certDuration}
              onChange={(e) => setCertDuration(e.target.value)}
              className={studentFieldClass}
              placeholder="e.g. 6 weeks / 40 hours"
            />
          </div>
          <div>
            <label htmlFor="cert-skills" className={studentLabelClass}>Skills Earned (comma-separated)</label>
            <input
              id="cert-skills"
              name="skillsEarned"
              value={certSkills}
              onChange={(e) => setCertSkills(e.target.value)}
              className={studentFieldClass}
              placeholder="Cloud, IAM, S3"
            />
          </div>
          <div>
            <label htmlFor="cert-issued" className={studentLabelClass}>Issue Date</label>
            <input
              id="cert-issued"
              name="issuedAt"
              type="date"
              value={certIssuedAt}
              onChange={(e) => setCertIssuedAt(e.target.value)}
              className={studentFieldClass}
            />
          </div>
          <div>
            <label htmlFor="cert-expires" className={studentLabelClass}>Expiry Date (Optional)</label>
            <input
              id="cert-expires"
              name="expiresAt"
              type="date"
              value={certExpiresAt}
              onChange={(e) => setCertExpiresAt(e.target.value)}
              className={studentFieldClass}
            />
          </div>
          <div>
            <label htmlFor="cert-criterion" className={studentLabelClass}>Accreditation Criterion</label>
            <select id="cert-criterion" name="criterionCode" className={studentFieldClass}>
              <option value="">None</option>
              {ACCREDITATION_CRITERIA.map((c) => (
                <option key={c.code} value={c.code}>{c.label}</option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-3 flex items-center gap-3">
            <button
              type="submit"
              disabled={certAddPending}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-60"
            >
              <Plus size={14} /> {certAddPending ? 'Saving…' : 'Add Certification'}
            </button>
            <ActionMessage state={certAddState} />
            <ActionMessage state={certDelState} />
          </div>
        </form>

        <div className="divide-y divide-border">
          {certifications.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No certifications added yet.</p>
          ) : (
            certifications.map((cert) =>
              editingCertId === cert.id ? (
                <form key={cert.id} action={certEditAction} className="grid gap-3 py-4 sm:grid-cols-3">
                  <input type="hidden" name="id" value={cert.id} />
                  <input name="name" defaultValue={cert.name} required className={studentFieldClass} />
                  <input name="issuer" defaultValue={cert.issuer ?? ''} placeholder="Issuer" className={studentFieldClass} />
                  <input name="credentialId" defaultValue={cert.credentialId ?? ''} placeholder="Credential ID" className={studentFieldClass} />
                  <input name="credentialUrl" type="url" defaultValue={cert.credentialUrl ?? ''} placeholder="Verification URL" className={studentFieldClass} />
                  <input name="duration" defaultValue={cert.duration ?? ''} placeholder="Duration" className={studentFieldClass} />
                  <input name="skillsEarned" defaultValue={cert.skillsEarned.join(', ')} placeholder="Skills" className={studentFieldClass} />
                  <input name="issuedAt" type="date" defaultValue={cert.issuedAt ? new Date(cert.issuedAt).toISOString().slice(0, 10) : ''} className={studentFieldClass} />
                  <input name="expiresAt" type="date" defaultValue={cert.expiresAt ? new Date(cert.expiresAt).toISOString().slice(0, 10) : ''} className={studentFieldClass} />
                  <div className="sm:col-span-3">
                    <SingleDocumentUploadField id={`edit-cert-file-${cert.id}`} name="fileUrl" defaultValue={cert.fileUrl ?? ''} />
                  </div>
                  <div className="sm:col-span-3 flex items-center gap-2">
                    <button type="submit" disabled={certEditPending} className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground">
                      {certEditPending ? 'Saving…' : 'Save Changes'}
                    </button>
                    <button type="button" onClick={() => setEditingCertId(null)} className="rounded-lg border border-border px-3 py-1.5 text-xs">
                      Cancel
                    </button>
                    <ActionMessage state={certEditState} />
                  </div>
                </form>
              ) : (
                <div key={cert.id} className="flex flex-wrap items-start justify-between gap-3 py-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-foreground">{cert.name}</h3>
                      <VerificationBadge status={cert.verificationStatus} verifiedAt={cert.verifiedAt} rejectionReason={cert.rejectionReason} />
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {[
                        cert.issuer,
                        cert.credentialId && `ID: ${cert.credentialId}`,
                        cert.duration && `Duration: ${cert.duration}`,
                        cert.issuedAt && `Issued: ${formatUtcDate(cert.issuedAt)}`,
                        cert.expiresAt && `Expires: ${formatUtcDate(cert.expiresAt)}`,
                      ]
                        .filter(Boolean)
                        .join(' • ')}
                    </p>
                    {cert.skillsEarned.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {cert.skillsEarned.map((s) => (
                          <span key={s} className="rounded-md bg-teal-500/10 px-2 py-0.5 text-[11px] font-medium text-teal-700 dark:text-teal-300">
                            {s}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-3">
                      <DocumentPreviewLink fileUrl={cert.fileUrl} />
                      {cert.credentialUrl && (
                        <a
                          href={cert.credentialUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-teal-600 hover:underline"
                        >
                          <ExternalLink size={12} /> Verify Credential
                        </a>
                      )}
                    </div>
                    <ReviewerFeedbackBanner status={cert.verificationStatus} rejectionReason={cert.rejectionReason} />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={cert.verificationStatus !== 'VERIFIED'}
                      title={
                        cert.verificationStatus !== 'VERIFIED'
                          ? 'Only verified certifications can be shared publicly.'
                          : 'Share verified credential'
                      }
                      onClick={() => {
                        if (cert.verificationStatus === 'VERIFIED') setSharingCert(cert)
                      }}
                      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium ${
                        cert.verificationStatus === 'VERIFIED'
                          ? 'bg-[#132249]/10 text-[#132249] hover:bg-[#132249]/15 dark:bg-slate-800 dark:text-slate-100'
                          : 'cursor-not-allowed border border-border text-muted-foreground opacity-50'
                      }`}
                    >
                      <Share2 size={12} aria-hidden="true" /> Share
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingCertId(cert.id)}
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-500/10"
                    >
                      <Edit3 size={12} /> Edit
                    </button>
                    <ConfirmDeleteForm id={cert.id} action={certDelAction} itemLabel={cert.name} />
                  </div>
                </div>
              ),
            )
          )}
        </div>
      </section>

      {/* Skills Matrix */}
      <section className="rounded-[20px] border border-[var(--stroke)] bg-[var(--surface)] p-5 shadow-[0_3px_6px_rgba(19,34,73,0.03)] sm:p-7">
        <StudentSectionHeader
          title="Skills Matrix"
          description="Highlight your technical, domain, and analytical competencies."
          badge={`${skills.length} Skills`}
        />

        <form action={skillAddAction} className="mb-5 flex flex-wrap items-end gap-3 rounded-xl border border-border bg-muted/20 p-4">
          <div className="min-w-[200px] flex-1">
            <label htmlFor="skill-name" className={studentLabelClass}>Skill Name</label>
            <input id="skill-name" name="skillName" required className={studentFieldClass} placeholder="e.g. TypeScript, React, SQL" />
          </div>
          <div className="w-44">
            <label htmlFor="skill-prof" className={studentLabelClass}>Proficiency</label>
            <select id="skill-prof" name="proficiency" defaultValue="INTERMEDIATE" className={studentFieldClass}>
              <option value="BEGINNER">Beginner</option>
              <option value="INTERMEDIATE">Intermediate</option>
              <option value="ADVANCED">Advanced</option>
              <option value="EXPERT">Expert</option>
            </select>
          </div>
          <button
            type="submit"
            disabled={skillAddPending}
            className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-60"
          >
            <Plus size={14} /> {skillAddPending ? 'Adding…' : 'Add Skill'}
          </button>
          <div className="w-full">
            <ActionMessage state={skillAddState} />
            <ActionMessage state={skillDelState} />
          </div>
        </form>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {skills.map((sk) =>
            editingSkillId === sk.id ? (
              <form key={sk.id} action={skillEditAction} className="rounded-xl border border-border p-3 space-y-2">
                <input type="hidden" name="id" value={sk.id} />
                <input name="skillName" defaultValue={sk.skillName} required className={studentFieldClass} />
                <select name="proficiency" defaultValue={sk.proficiency} className={studentFieldClass}>
                  <option value="BEGINNER">Beginner</option>
                  <option value="INTERMEDIATE">Intermediate</option>
                  <option value="ADVANCED">Advanced</option>
                  <option value="EXPERT">Expert</option>
                </select>
                <div className="flex gap-2">
                  <button type="submit" disabled={skillEditPending} className="rounded-lg bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground">Save</button>
                  <button type="button" onClick={() => setEditingSkillId(null)} className="rounded-lg border border-border px-3 py-1 text-xs">Cancel</button>
                </div>
                <ActionMessage state={skillEditState} />
              </form>
            ) : (
              <div key={sk.id} className="flex items-center justify-between rounded-xl border border-border bg-background px-3.5 py-2.5">
                <div>
                  <p className="text-sm font-semibold text-foreground">{sk.skillName}</p>
                  <p className="text-[11px] font-medium text-teal-600 dark:text-teal-400">{sk.proficiency}</p>
                </div>
                <div className="flex items-center gap-1">
                  <button type="button" onClick={() => setEditingSkillId(sk.id)} className="rounded p-1 text-indigo-600 hover:bg-indigo-500/10" aria-label={`Edit ${sk.skillName}`}>
                    <Edit3 size={13} />
                  </button>
                  <ConfirmDeleteForm id={sk.id} action={skillDelAction} itemLabel={sk.skillName} />
                </div>
              </div>
            ),
          )}
        </div>
      </section>
      {sharingCert && (
        <RecordShareDialog
          recordType="STUDENT_CERTIFICATION"
          recordId={sharingCert.id}
          recordTitle={sharingCert.name}
          verificationStatus={sharingCert.verificationStatus}
          onClose={() => setSharingCert(null)}
        />
      )}
    </div>
  )
}
