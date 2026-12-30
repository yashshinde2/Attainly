'use client'

import { useActionState, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Edit3,
  ExternalLink,
  Eye,
  FileScan,
  FileUp,
  FolderSearch,
  Loader2,
  PenLine,
  Plus,
  RefreshCw,
  Share2,
  Trash2,
  X,
} from 'lucide-react'
import {
  type EvidenceUploadSnapshot,
  type SmartUploadActionHandle,
} from '@/components/shared/smart-evidence-uploader'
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
  ExtractionDetailsDisclosure,
  FieldOriginPill,
  InlineFieldSuggestion,
} from '@/components/document-extraction/inline-field-assist'
import {
  ExtractionCancelledError,
  type CertificationExtractionOutput,
  type ExtractionLanguageMode,
  type ExtractionProgressEvent,
  type ExtractionStage,
  type FieldOrigin,
} from '@/lib/document-extraction/types'
import { ocrWorkerManager } from '@/lib/document-extraction/worker-manager'
import { isAdvancedScanEnabled, runAdvancedOcrScan } from '@/lib/document-extraction/advanced-scan-client'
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

type CertFieldKey =
  | 'name'
  | 'issuer'
  | 'credentialId'
  | 'credentialUrl'
  | 'duration'
  | 'skillsEarned'
  | 'issuedAt'
  | 'expiresAt'

const EMPTY_FIELD_ORIGINS: Record<CertFieldKey, FieldOrigin> = {
  name: 'empty',
  issuer: 'empty',
  credentialId: 'empty',
  credentialUrl: 'empty',
  duration: 'empty',
  skillsEarned: 'empty',
  issuedAt: 'empty',
  expiresAt: 'empty',
}

const EMPTY_FIELD_CONFIDENCES: Record<CertFieldKey, number> = {
  name: 0,
  issuer: 0,
  credentialId: 0,
  credentialUrl: 0,
  duration: 0,
  skillsEarned: 0,
  issuedAt: 0,
  expiresAt: 0,
}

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

  // Unified uploader state (kept strictly independent from OCR state)
  const uploadActionRef = useRef<SmartUploadActionHandle | null>(null)
  const [uploadSnapshot, setUploadSnapshot] = useState<EvidenceUploadSnapshot>({
    status: 'IDLE',
    fileUrl: '',
    progress: 0,
    error: '',
    duplicateMatch: null,
  })
  const [ackWithoutEvidence, setAckWithoutEvidence] = useState(false)
  const [inspectOpen, setInspectOpen] = useState(false)
  const [reusedDocMeta, setReusedDocMeta] = useState<{
    pathname: string
    originalFilename: string
    mimeType: string
    sizeBytes: number
  } | null>(null)

  // Document extraction state (lazy — zero OCR initialization on page load)
  const [entryMode, setEntryMode] = useState<'auto' | 'manual'>('auto')
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [ocrLanguage, setOcrLanguage] = useState<ExtractionLanguageMode>('eng')
  const [ocrStage, setOcrStage] = useState<ExtractionStage>('idle')
  const [ocrProgress, setOcrProgress] = useState<ExtractionProgressEvent | null>(null)
  const [ocrError, setOcrError] = useState<string | null>(null)
  const [ocrOutput, setOcrOutput] = useState<CertificationExtractionOutput | null>(null)
  const [ocrSummary, setOcrSummary] = useState<{
    filledCount: number
    reviewCount: number
    detectedCount: number
    tone: 'success' | 'warning' | 'neutral'
  }>({ filledCount: 0, reviewCount: 0, detectedCount: 0, tone: 'neutral' })
  const [fieldOrigins, setFieldOrigins] = useState<Record<CertFieldKey, FieldOrigin>>(EMPTY_FIELD_ORIGINS)
  const [fieldConfidences, setFieldConfidences] = useState<Record<CertFieldKey, number>>(EMPTY_FIELD_CONFIDENCES)
  const [dismissedSuggestions, setDismissedSuggestions] = useState<Partial<Record<CertFieldKey, boolean>>>({})
  const [advancedScanning, setAdvancedScanning] = useState(false)
  const [activeScanMode, setActiveScanMode] = useState<'standard' | 'advanced' | null>(null)
  const extractionRunIdRef = useRef(0)
  const fieldOriginsRef = useRef<Record<CertFieldKey, FieldOrigin>>(EMPTY_FIELD_ORIGINS)
  const fieldConfidencesRef = useRef<Record<CertFieldKey, number>>(EMPTY_FIELD_CONFIDENCES)
  const formValuesRef = useRef<Record<CertFieldKey, string>>({
    name: '',
    issuer: '',
    credentialId: '',
    credentialUrl: '',
    duration: '',
    skillsEarned: '',
    issuedAt: '',
    expiresAt: '',
  })

  useEffect(() => {
    fieldOriginsRef.current = fieldOrigins
  }, [fieldOrigins])

  useEffect(() => {
    fieldConfidencesRef.current = fieldConfidences
  }, [fieldConfidences])

  useEffect(() => {
    formValuesRef.current = {
      name: draftCertName,
      issuer: certIssuer,
      credentialId: certCredentialId,
      credentialUrl: certCredentialUrl,
      duration: certDuration,
      skillsEarned: certSkills,
      issuedAt: certIssuedAt,
      expiresAt: certExpiresAt,
    }
  }, [
    draftCertName,
    certIssuer,
    certCredentialId,
    certCredentialUrl,
    certDuration,
    certSkills,
    certIssuedAt,
    certExpiresAt,
  ])

  const setFieldValueByKey = useCallback((key: CertFieldKey, value: string) => {
    switch (key) {
      case 'name': setDraftCertName(value); break
      case 'issuer': setCertIssuer(value); break
      case 'credentialId': setCertCredentialId(value); break
      case 'credentialUrl': setCertCredentialUrl(value); break
      case 'duration': setCertDuration(value); break
      case 'skillsEarned': setCertSkills(value); break
      case 'issuedAt': setCertIssuedAt(value); break
      case 'expiresAt': setCertExpiresAt(value); break
    }
  }, [])

  const handleFieldManualChange = useCallback((key: CertFieldKey, nextVal: string) => {
    // Ignore no-op updates (e.g. focus/blur or identical value) so machine fields stay machine-generated
    if (nextVal === formValuesRef.current[key]) return
    setFieldValueByKey(key, nextVal)
    setFieldOrigins((prev) => {
      const current = prev[key]
      if (!nextVal.trim()) return { ...prev, [key]: 'empty' }
      if (current === 'auto-extracted' || current === 'accepted-suggestion') {
        return { ...prev, [key]: 'manual-corrected' }
      }
      if (current === 'empty') {
        return { ...prev, [key]: 'manual' }
      }
      return prev
    })
  }, [setFieldValueByKey])

  const handleAcceptSuggestion = useCallback((key: CertFieldKey, value: string) => {
    setFieldValueByKey(key, value)
    setFieldOrigins((prev) => ({ ...prev, [key]: 'accepted-suggestion' }))
    setDismissedSuggestions((prev) => ({ ...prev, [key]: true }))
  }, [setFieldValueByKey])

  const clearMachineGeneratedFields = useCallback(() => {
    const origins = fieldOriginsRef.current
    const nextOrigins: Record<CertFieldKey, FieldOrigin> = { ...origins }
    const nextConfs: Record<CertFieldKey, number> = { ...fieldConfidencesRef.current }
    for (const key of Object.keys(origins) as CertFieldKey[]) {
      if (origins[key] === 'auto-extracted' || origins[key] === 'accepted-suggestion') {
        setFieldValueByKey(key, '')
        nextOrigins[key] = 'empty'
        nextConfs[key] = 0
      }
    }
    setFieldOrigins(nextOrigins)
    setFieldConfidences(nextConfs)
    setDismissedSuggestions({})
  }, [setFieldValueByKey])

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
      setReusedDocMeta(null)
      setAckWithoutEvidence(false)
      setInspectOpen(false)
      setOcrOutput(null)
      setOcrStage('idle')
      setOcrProgress(null)
      setOcrError(null)
      setOcrSummary({ filledCount: 0, reviewCount: 0, detectedCount: 0, tone: 'neutral' })
      setFieldOrigins(EMPTY_FIELD_ORIGINS)
      setFieldConfidences(EMPTY_FIELD_CONFIDENCES)
      setDismissedSuggestions({})
      uploadActionRef.current?.clear()
    }
  }, [certAddState])

  const runExtraction = useCallback(
    async (file: File, language: ExtractionLanguageMode, options?: { enhanceScan?: boolean }) => {
      const runId = ++extractionRunIdRef.current
      setOcrError(null)
      setOcrOutput(null)
      setOcrSummary({ filledCount: 0, reviewCount: 0, detectedCount: 0, tone: 'neutral' })
      setDismissedSuggestions({})
      setOcrStage('preparing')
      setOcrProgress({
        stage: 'preparing',
        message: options?.enhanceScan ? 'Enhancing scan contrast…' : 'Preparing document…',
      })

      try {
        // Dynamic import keeps OCR code completely out of initial page bundle
        const { extractCertificationFromFile } = await import('@/lib/document-extraction/document-processor')
        const output = await extractCertificationFromFile({
          file,
          language,
          enhanceScan: options?.enhanceScan,
          onProgress: (event) => {
            if (extractionRunIdRef.current !== runId) return
            setOcrStage(event.stage)
            setOcrProgress(event)
          },
        })
        if (extractionRunIdRef.current !== runId) return
        setOcrOutput(output)
        setActiveScanMode('standard')

        // Strict candidate.state gating:
        // - ONLY state === 'extracted' candidates auto-fill form fields.
        // - state === 'needs-review' candidates NEVER silently populate inputs; they appear
        //   inline beneath each field with explicit Accept / alternative / region preview.
        // - Manual, manually corrected, and accepted fields are NEVER overwritten.
        // - On Retry / Improve scan, an unedited auto-extracted value is replaced ONLY when
        //   the new candidate has equal or higher confidence.
        const f = output.fields
        const currentValues = formValuesRef.current
        const currentOrigins = fieldOriginsRef.current
        const currentConfs = fieldConfidencesRef.current

        const nextOrigins: Record<CertFieldKey, FieldOrigin> = { ...currentOrigins }
        const nextConfs: Record<CertFieldKey, number> = { ...currentConfs }

        const candidateEntries: Array<{
          key: CertFieldKey
          value: string
          state: 'extracted' | 'needs-review' | 'manual'
          confidence: number
        }> = [
          { key: 'name', value: f.name?.value ?? '', state: f.name?.state ?? 'manual', confidence: f.name?.confidence ?? output.document.confidence ?? 0 },
          { key: 'issuer', value: f.issuer?.value ?? '', state: f.issuer?.state ?? 'manual', confidence: f.issuer?.confidence ?? output.document.confidence ?? 0 },
          { key: 'credentialId', value: f.credentialId?.value ?? '', state: f.credentialId?.state ?? 'manual', confidence: f.credentialId?.confidence ?? output.document.confidence ?? 0 },
          { key: 'credentialUrl', value: f.credentialUrl?.value ?? '', state: f.credentialUrl?.state ?? 'manual', confidence: f.credentialUrl?.confidence ?? output.document.confidence ?? 0 },
          { key: 'duration', value: f.duration?.value ?? '', state: f.duration?.state ?? 'manual', confidence: f.duration?.confidence ?? output.document.confidence ?? 0 },
          { key: 'skillsEarned', value: f.skillsEarned?.value?.join(', ') ?? '', state: f.skillsEarned?.state ?? 'manual', confidence: f.skillsEarned?.confidence ?? output.document.confidence ?? 0 },
          { key: 'issuedAt', value: f.issuedAt?.value ?? '', state: f.issuedAt?.state ?? 'manual', confidence: f.issuedAt?.confidence ?? output.document.confidence ?? 0 },
          { key: 'expiresAt', value: f.expiresAt?.value ?? '', state: f.expiresAt?.state ?? 'manual', confidence: f.expiresAt?.confidence ?? output.document.confidence ?? 0 },
        ]

        let filledCount = 0
        let reviewCount = 0
        let detectedCount = 0

        for (const entry of candidateEntries) {
          const hasValue = entry.value.trim().length > 0
          if (hasValue) detectedCount += 1

          const origin = currentOrigins[entry.key]
          const isProtectedManual =
            origin === 'manual' ||
            origin === 'manual-corrected' ||
            origin === 'accepted-suggestion'

          if (hasValue) {
            const isEmpty = !currentValues[entry.key].trim()
            const canUpgradeAuto =
              origin === 'auto-extracted' && entry.confidence > (currentConfs[entry.key] ?? 0)
            // Direct auto-fill: populate EVERY usable extracted value into empty inputs immediately
            // (no individual Accept click required!). Keep amber warning/crop on uncertain fields.
            if (!isProtectedManual && (isEmpty || canUpgradeAuto)) {
              setFieldValueByKey(entry.key, entry.value)
              nextOrigins[entry.key] = 'auto-extracted'
              nextConfs[entry.key] = entry.confidence
              filledCount += 1
            } else if (origin === 'auto-extracted') {
              filledCount += 1
            }
            if (entry.state === 'needs-review' && !isProtectedManual) {
              reviewCount += 1
            }
          }
        }

        setFieldOrigins(nextOrigins)
        setFieldConfidences(nextConfs)

        let tone: 'success' | 'warning' | 'neutral' = 'success'
        let summaryMessage = ''
        if (detectedCount === 0 && reviewCount === 0) {
          tone = 'warning'
          summaryMessage =
            'We could not confidently identify the certificate details. Try improving the scan or enter details manually.'
        } else if (filledCount === 0 && reviewCount > 0) {
          tone = 'warning'
          summaryMessage = `${reviewCount} suggestion${reviewCount === 1 ? '' : 's'} ${reviewCount === 1 ? 'needs' : 'need'} review — confirm inline below`
        } else if (filledCount > 0 && reviewCount > 0) {
          tone = 'warning'
          summaryMessage = `${filledCount} field${filledCount === 1 ? '' : 's'} filled automatically · ${reviewCount} suggestion${reviewCount === 1 ? '' : 's'} ${reviewCount === 1 ? 'needs' : 'need'} review`
        } else if (filledCount > 0) {
          tone = 'success'
          summaryMessage = `${filledCount} field${filledCount === 1 ? '' : 's'} filled automatically — review details before saving`
        } else {
          tone = 'neutral'
          summaryMessage = `${detectedCount} field${detectedCount === 1 ? '' : 's'} detected — existing entries kept`
        }

        setOcrSummary({ filledCount, reviewCount, detectedCount, tone })
        setOcrStage('ready')
        setOcrProgress({
          stage: 'ready',
          message: summaryMessage,
          ratio: 1,
        })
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
    [setFieldValueByKey],
  )

  const runAdvancedScan = useCallback(
    async (file: File, options?: { forceReplaceManual?: boolean }) => {
      const runId = ++extractionRunIdRef.current
      setAdvancedScanning(true)
      setOcrError(null)
      setOcrStage('recognizing-text')
      setOcrProgress({ stage: 'recognizing-text', message: 'Running Advanced Scan…' })

      try {
        const res = await runAdvancedOcrScan(file, ocrLanguage)
        if (extractionRunIdRef.current !== runId) return
        if (!res.ok || !res.document) {
          setOcrStage('error')
          setOcrProgress({ stage: 'error', message: 'Advanced Scan unavailable' })
          setOcrError(res.error || 'Advanced Scan is unavailable right now. Standard Scan remains active.')
          return
        }

        const { extractCertificationFields } = await import('@/lib/document-extraction/extractors/certification')
        const doc = res.document
        const advFields = extractCertificationFields(doc)
        const prevFields = ocrOutput?.fields

        // Field-by-field merge: never erase a valid Standard Scan field when Advanced Scan is empty
        const mergedFields = {
          ...advFields,
          name: advFields.name ?? prevFields?.name,
          issuer: advFields.issuer ?? prevFields?.issuer,
          credentialUrl: advFields.credentialUrl ?? prevFields?.credentialUrl,
          duration: advFields.duration ?? prevFields?.duration,
          issuedAt: advFields.issuedAt ?? prevFields?.issuedAt,
          expiresAt: advFields.expiresAt ?? prevFields?.expiresAt,
          skillsEarned:
            advFields.skillsEarned && advFields.skillsEarned.value.length > 0
              ? advFields.skillsEarned
              : prevFields?.skillsEarned,
          credentialId: (() => {
            const stdId = prevFields?.credentialId
            const advId = advFields.credentialId
            if (stdId?.value && advId?.value && stdId.value.trim() !== advId.value.trim()) {
              return {
                ...stdId,
                state: 'needs-review' as const,
                candidates: Array.from(new Set([stdId.value.trim(), advId.value.trim()])),
                warning:
                  'Standard Scan and Advanced Scan disagreed on Credential ID. Verify against the original image crop.',
              }
            }
            if (advId?.value) {
              return stdId?.region && !advId.region ? { ...advId, region: stdId.region } : advId
            }
            return stdId
          })(),
        }

        setOcrOutput({ document: doc, fields: mergedFields, processingMs: res.durationMs ?? 0 })
        setActiveScanMode('advanced')

        const currentValues = formValuesRef.current
        const currentOrigins = fieldOriginsRef.current
        const nextOrigins = { ...currentOrigins }
        let filledCount = 0
        let reviewCount = 0
        const entries: Array<[CertFieldKey, string, 'extracted' | 'needs-review' | 'manual']> = [
          ['name', mergedFields.name?.value ?? '', mergedFields.name?.state ?? 'manual'],
          ['issuer', mergedFields.issuer?.value ?? '', mergedFields.issuer?.state ?? 'manual'],
          ['credentialId', mergedFields.credentialId?.value ?? '', mergedFields.credentialId?.state ?? 'manual'],
          ['credentialUrl', mergedFields.credentialUrl?.value ?? '', mergedFields.credentialUrl?.state ?? 'manual'],
          ['duration', mergedFields.duration?.value ?? '', mergedFields.duration?.state ?? 'manual'],
          ['skillsEarned', mergedFields.skillsEarned?.value?.join(', ') ?? '', mergedFields.skillsEarned?.state ?? 'manual'],
          ['issuedAt', mergedFields.issuedAt?.value ?? '', mergedFields.issuedAt?.state ?? 'manual'],
          ['expiresAt', mergedFields.expiresAt?.value ?? '', mergedFields.expiresAt?.state ?? 'manual'],
        ]
        for (const [key, val, state] of entries) {
          if (!val.trim()) continue
          const origin = currentOrigins[key]
          const isProtectedManual =
            origin === 'manual' || origin === 'manual-corrected' || origin === 'accepted-suggestion'
          if (isProtectedManual && !options?.forceReplaceManual) continue
          if (options?.forceReplaceManual || !currentValues[key].trim() || origin === 'auto-extracted') {
            setFieldValueByKey(key, val)
            nextOrigins[key] = 'auto-extracted'
            filledCount += 1
            if (state === 'needs-review') reviewCount += 1
          }
        }
        setFieldOrigins(nextOrigins)
        setOcrSummary({
          filledCount,
          reviewCount,
          detectedCount: filledCount,
          tone: filledCount > 0 && reviewCount === 0 ? 'success' : 'warning',
        })
        setOcrStage('ready')
        setOcrProgress({
          stage: 'ready',
          ratio: 1,
          message:
            filledCount > 0
              ? reviewCount > 0
                ? `${filledCount} field${filledCount === 1 ? '' : 's'} filled automatically · ${reviewCount} may need correction`
                : `${filledCount} field${filledCount === 1 ? '' : 's'} filled automatically`
              : 'Advanced Scan finished — enter any remaining details manually',
        })
      } catch {
        if (extractionRunIdRef.current !== runId) return
        setOcrStage('error')
        setOcrProgress({ stage: 'error', message: 'Advanced Scan unavailable' })
        setOcrError('Could not reach Advanced Scan. Standard Scan remains active.')
      } finally {
        setAdvancedScanning(false)
      }
    },
    [ocrLanguage, ocrOutput, setFieldValueByKey],
  )

  const handleFileSelected = useCallback(
    (file: File) => {
      // Cancel any in-flight OCR from a previous file and clear stale machine values
      extractionRunIdRef.current += 1
      ocrWorkerManager.cancelActive()
      clearMachineGeneratedFields()
      setSelectedFile(file)
      setReusedDocMeta(null)
      setAckWithoutEvidence(false)
      if (entryMode === 'auto') {
        void runExtraction(file, ocrLanguage)
      }
    },
    [clearMachineGeneratedFields, entryMode, ocrLanguage, runExtraction],
  )

  const handleExistingDocSelected = useCallback(
    async (doc: {
      id: string
      pathname: string
      originalFilename: string
      mimeType: string
      sizeBytes: number
    }) => {
      extractionRunIdRef.current += 1
      ocrWorkerManager.cancelActive()
      clearMachineGeneratedFields()
      setSelectedFile(null)
      setReusedDocMeta(doc)
      setAckWithoutEvidence(false)
      setOcrOutput(null)
      setOcrStage('idle')
      setOcrProgress(null)
      setOcrError(null)
      setOcrSummary({ filledCount: 0, reviewCount: 0, detectedCount: 0, tone: 'neutral' })

      if (entryMode === 'auto') {
        try {
          const authUrl = `/api/documents?pathname=${encodeURIComponent(doc.pathname)}&disposition=inline`
          const res = await fetch(authUrl, { credentials: 'same-origin', cache: 'no-store' })
          if (!res.ok) {
            setOcrStage('error')
            setOcrError('Could not load document bytes for reading. Evidence is attached — enter details manually.')
            return
          }
          const blob = await res.blob()
          const file = new File([blob], doc.originalFilename, { type: doc.mimeType || blob.type })
          setSelectedFile(file)
          void runExtraction(file, ocrLanguage)
        } catch {
          setOcrStage('error')
          setOcrError('Could not read the reused document. Evidence is attached — enter details manually.')
        }
      }
    },
    [clearMachineGeneratedFields, entryMode, ocrLanguage, runExtraction],
  )

  const handleFileCleared = useCallback(() => {
    extractionRunIdRef.current += 1
    ocrWorkerManager.cancelActive()
    clearMachineGeneratedFields()
    setSelectedFile(null)
    setReusedDocMeta(null)
    setAckWithoutEvidence(false)
    setInspectOpen(false)
    setOcrOutput(null)
    setOcrStage('idle')
    setOcrProgress(null)
    setOcrError(null)
    setOcrSummary({ filledCount: 0, reviewCount: 0, detectedCount: 0, tone: 'neutral' })
  }, [clearMachineGeneratedFields])

  const handleCancelExtraction = useCallback(() => {
    extractionRunIdRef.current += 1
    ocrWorkerManager.cancelActive()
    setOcrStage('cancelled')
    setOcrProgress({ stage: 'cancelled', message: 'Reading cancelled' })
    setOcrError('Reading stopped. You can retry or enter details manually.')
  }, [])

  const methodLabel = useMemo(() => {
    if (!ocrOutput) return ''
    if (activeScanMode === 'advanced') return 'Advanced Scan'
    switch (ocrOutput.document.method) {
      case 'digital-pdf':
        return 'Standard Scan · PDF text'
      case 'mixed-pdf':
        return 'Standard Scan · Mixed PDF'
      default:
        return 'Standard Scan'
    }
  }, [activeScanMode, ocrOutput])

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

  const needsReviewCount = useMemo(() => {
    if (!ocrOutput) return 0
    const f = ocrOutput.fields
    const entries: Array<[CertFieldKey, { state?: string } | undefined]> = [
      ['name', f.name],
      ['issuer', f.issuer],
      ['credentialId', f.credentialId],
      ['credentialUrl', f.credentialUrl],
      ['issuedAt', f.issuedAt],
      ['expiresAt', f.expiresAt],
      ['duration', f.duration],
      ['skillsEarned', f.skillsEarned],
    ]
    return entries.filter(([key, cand]) => {
      if (!cand || cand.state !== 'needs-review') return false
      if (dismissedSuggestions[key]) return false
      const origin = fieldOrigins[key]
      return origin === 'empty' || origin === 'auto-extracted'
    }).length
  }, [ocrOutput, dismissedSuggestions, fieldOrigins])

  const submitBlockedByUpload =
    uploadSnapshot.status === 'UPLOADING' ||
    uploadSnapshot.status === 'DUPLICATE_REVIEW' ||
    ((uploadSnapshot.status === 'FAILED' || uploadSnapshot.status === 'CANCELLED') && !ackWithoutEvidence)

  const hasActiveDocument =
    Boolean(selectedFile) ||
    Boolean(reusedDocMeta) ||
    uploadSnapshot.status !== 'IDLE'

  const activeDocName = selectedFile?.name ?? reusedDocMeta?.originalFilename ?? uploadSnapshot.fileName ?? 'Certificate'
  const activeDocSize = selectedFile?.size ?? reusedDocMeta?.sizeBytes ?? uploadSnapshot.fileSize
  const activeDocMime = selectedFile?.type ?? reusedDocMeta?.mimeType ?? uploadSnapshot.mimeType ?? ''
  const isOcrBusy =
    ocrStage === 'preparing' ||
    ocrStage === 'reading-pdf' ||
    ocrStage === 'loading-engine' ||
    ocrStage === 'recognizing-text' ||
    ocrStage === 'identifying-fields'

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

        <form ref={certFormRef} action={certAddAction} className="mb-6 grid grid-cols-1 gap-4 rounded-xl border border-border bg-muted/20 p-3 sm:grid-cols-3 sm:p-4 [&>*]:min-w-0">
          {/* Hidden authoritative uploader engine (single file input, zero duplicate uploads) */}
          <div className="min-w-0 space-y-3 sm:col-span-3">
            <SingleDocumentUploadField
              id="cert-file"
              name="fileUrl"
              label="Certificate Proof (PDF / JPG / PNG / WebP)"
              hideChrome
              actionRef={uploadActionRef}
              onFileSelected={handleFileSelected}
              onFileCleared={handleFileCleared}
              onStatusChange={(snap) => {
                setUploadSnapshot(snap)
                if (snap.status === 'UPLOADED') setAckWithoutEvidence(false)
              }}
              onExistingDocumentSelected={(doc) => void handleExistingDocSelected(doc)}
            />

            {/* Clean document-first header */}
            <div className="min-w-0 max-w-full overflow-hidden rounded-xl border border-[var(--stroke)] bg-[var(--surface)] p-3 sm:p-4">
              <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <h2 className="text-base font-bold text-[var(--ink)]">Add Certification</h2>
                  <p className="mt-0.5 break-words text-xs text-[var(--subtle)]">
                    Upload a certificate to fill in the details automatically.
                  </p>
                </div>
                <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">
                  <button
                    type="button"
                    disabled={uploadSnapshot.status === 'UPLOADING'}
                    onClick={() => {
                      setEntryMode('auto')
                      uploadActionRef.current?.openFileChooser()
                    }}
                    className="inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-60 sm:w-auto"
                  >
                    <FileUp size={14} className="shrink-0" aria-hidden="true" />
                    <span className="truncate">{hasActiveDocument ? 'Replace certificate' : 'Choose certificate'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={uploadSnapshot.status === 'UPLOADING'}
                    onClick={() => uploadActionRef.current?.openPicker()}
                    className="inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--input)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--ink)] hover:bg-muted disabled:opacity-60 sm:w-auto"
                  >
                    <FolderSearch size={14} className="shrink-0" aria-hidden="true" />
                    <span className="break-words">Reuse existing document</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEntryMode('manual')
                      if (isOcrBusy) handleCancelExtraction()
                    }}
                    className="inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--input)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--ink)] hover:bg-muted sm:w-auto"
                  >
                    <PenLine size={14} className="shrink-0" aria-hidden="true" />
                    <span className="break-words">Enter details manually</span>
                  </button>
                </div>
              </div>

              {/* Compact unified document card with independent Upload + Extraction statuses */}
              {hasActiveDocument && (
                <div className="mt-3 flex min-w-0 flex-wrap items-center gap-3 rounded-lg border border-[var(--stroke)] bg-muted/20 p-3">
                  {previewUrl && activeDocMime.startsWith('image/') ? (
                    <img
                      src={previewUrl}
                      alt={`Preview of ${activeDocName}`}
                      className="h-16 w-24 shrink-0 rounded-md border border-border bg-white object-contain"
                    />
                  ) : (
                    <div className="flex h-16 w-24 shrink-0 flex-col items-center justify-center rounded-md border border-border bg-muted/40 text-[var(--subtle)]">
                      <FileScan size={18} aria-hidden="true" />
                      <span className="mt-0.5 text-[10px] font-medium uppercase">
                        {activeDocMime.includes('pdf') ? 'PDF' : 'FILE'}
                      </span>
                    </div>
                  )}

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-xs font-semibold text-[var(--ink)]">{activeDocName}</p>
                      {typeof activeDocSize === 'number' && activeDocSize > 0 && (
                        <span className="text-[11px] text-[var(--subtle)]">
                          {(activeDocSize / 1024).toFixed(0)} KB
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {/* Upload status badge */}
                      {uploadSnapshot.status === 'UPLOADING' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--pale)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--focus)]">
                          <Loader2 size={11} className="animate-spin" aria-hidden="true" />
                          Uploading ({uploadSnapshot.progress}%)…
                        </span>
                      )}
                      {uploadSnapshot.status === 'UPLOADED' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-verified-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--status-verified)]">
                          <CheckCircle2 size={11} aria-hidden="true" /> Document uploaded
                        </span>
                      )}
                      {uploadSnapshot.status === 'DUPLICATE_REVIEW' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-pending-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--status-pending)]">
                          <AlertTriangle size={11} aria-hidden="true" /> Duplicate found — choose action
                        </span>
                      )}
                      {uploadSnapshot.status === 'FAILED' && (
                        <button
                          type="button"
                          onClick={() => uploadActionRef.current?.retry()}
                          className="inline-flex items-center gap-1 rounded-full bg-[var(--status-rejected-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--status-rejected)] hover:opacity-90"
                        >
                          <AlertCircle size={11} aria-hidden="true" /> Upload failed — Retry
                        </button>
                      )}
                      {uploadSnapshot.status === 'CANCELLED' && (
                        <button
                          type="button"
                          onClick={() => uploadActionRef.current?.retry()}
                          className="inline-flex items-center gap-1 rounded-full bg-[var(--status-pending-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--status-pending)]"
                        >
                          <RefreshCw size={11} aria-hidden="true" /> Upload cancelled — Retry
                        </button>
                      )}

                      {/* Independent OCR status badge */}
                      {isOcrBusy && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--pale)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--focus)]">
                          <Loader2 size={11} className="animate-spin" aria-hidden="true" /> Reading certificate
                        </span>
                      )}
                      {ocrStage === 'ready' && (
                        ocrSummary.detectedCount === 0 && needsReviewCount === 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-pending-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--status-pending)]">
                            <AlertTriangle size={11} aria-hidden="true" />
                            Enter details manually
                          </span>
                        ) : needsReviewCount > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-pending-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--status-pending)]">
                            <AlertTriangle size={11} aria-hidden="true" />
                            {needsReviewCount} field{needsReviewCount === 1 ? '' : 's'} {needsReviewCount === 1 ? 'needs' : 'need'} review
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-verified-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--status-verified)]">
                            <CheckCircle2 size={11} aria-hidden="true" />
                            {ocrSummary.filledCount > 0
                              ? `${ocrSummary.filledCount} field${ocrSummary.filledCount === 1 ? '' : 's'} filled`
                              : 'Details extracted'}
                          </span>
                        )
                      )}
                      {ocrStage === 'error' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-pending-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--status-pending)]">
                          <AlertTriangle size={11} aria-hidden="true" /> Reading unavailable
                        </span>
                      )}
                    </div>

                    {uploadSnapshot.status === 'FAILED' && uploadSnapshot.error && (
                      <p role="alert" className="text-[11px] text-[var(--status-rejected)]">
                        {uploadSnapshot.error}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {previewUrl && (
                      <button
                        type="button"
                        onClick={() => setInspectOpen(true)}
                        className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[var(--input)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--ink)] hover:bg-muted"
                      >
                        <Eye size={12} aria-hidden="true" /> Inspect original
                      </button>
                    )}
                    {uploadSnapshot.status === 'UPLOADING' && (
                      <button
                        type="button"
                        onClick={() => uploadActionRef.current?.cancel()}
                        className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[var(--input)] px-2.5 py-1 text-xs text-[var(--subtle)] hover:text-destructive"
                      >
                        <X size={12} aria-hidden="true" /> Cancel upload
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => uploadActionRef.current?.clear()}
                      className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[var(--input)] px-2.5 py-1 text-xs text-[var(--subtle)] hover:text-destructive"
                    >
                      <Trash2 size={12} aria-hidden="true" /> Remove
                    </button>
                  </div>
                </div>
              )}

              {/* Explicit continuation acknowledgement when upload failed/cancelled (evidence optional) */}
              {(uploadSnapshot.status === 'FAILED' || uploadSnapshot.status === 'CANCELLED') && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
                  <label className="inline-flex cursor-pointer items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={ackWithoutEvidence}
                      onChange={(e) => setAckWithoutEvidence(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-amber-600"
                    />
                    <span>Continue without certificate file (you can attach proof later)</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => uploadActionRef.current?.retry()}
                    className="inline-flex items-center gap-1 rounded-md border border-amber-600/40 bg-[var(--surface)] px-2.5 py-1 font-semibold text-[var(--ink)] hover:bg-muted"
                  >
                    <RefreshCw size={11} aria-hidden="true" /> Retry upload
                  </button>
                </div>
              )}
            </div>

            <ExtractionProgress
              stage={ocrStage}
              progress={ocrProgress}
              language={ocrLanguage}
              errorMessage={ocrError}
              fileName={selectedFile?.name}
              durationMs={ocrOutput?.processingMs}
              resultTone={ocrSummary.tone}
              canImproveScan={Boolean(selectedFile && (activeDocMime.startsWith('image/') || activeDocMime === 'application/pdf'))}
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
              onImproveScan={() => {
                if (selectedFile) void runExtraction(selectedFile, ocrLanguage, { enhanceScan: true })
              }}
              onEnterManually={() => {
                setEntryMode('manual')
              }}
            />

            {isAdvancedScanEnabled() && selectedFile && !isOcrBusy && !advancedScanning && (
              <div className="flex flex-wrap justify-end gap-2">
                {Object.values(fieldOrigins).some(
                  (o) => o === 'manual' || o === 'manual-corrected' || o === 'accepted-suggestion',
                ) && (
                  <button
                    type="button"
                    onClick={() => {
                      if (
                        window.confirm(
                          'Replace all fields including your manual edits using Advanced Scan?',
                        )
                      ) {
                        void runAdvancedScan(selectedFile, { forceReplaceManual: true })
                      }
                    }}
                    className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-[var(--input)] bg-[var(--surface)] px-3 py-1 text-xs font-medium text-[var(--subtle)] hover:bg-muted hover:text-[var(--ink)]"
                  >
                    <RefreshCw size={12} aria-hidden="true" />
                    Rescan all fields
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void runAdvancedScan(selectedFile)}
                  className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-[var(--input)] bg-[var(--surface)] px-3 py-1 text-xs font-medium text-[var(--ink)] hover:bg-muted"
                >
                  <FileScan size={13} aria-hidden="true" />
                  Advanced Scan
                </button>
              </div>
            )}

            {ocrOutput && (
              <ExtractionDetailsDisclosure
                candidates={ocrOutput.fields}
                methodLabel={methodLabel}
                durationMs={ocrOutput.processingMs}
                totalPages={ocrOutput.document.totalPages}
                expectedStudentName={session?.user?.name}
                confidence={ocrOutput.document.confidence}
              />
            )}
          </div>

          <FormDraftBanner
            draftKey="student-certification"
            formRef={certFormRef}
            clearWhenSuccess={certAddState.status === 'success'}
          />
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
              <label htmlFor="cert-name" className={studentLabelClass + ' mb-0'}>Certificate Name</label>
              <FieldOriginPill
                origin={fieldOrigins.name}
                needsReview={Boolean(ocrOutput?.fields.name?.state === 'needs-review' && !dismissedSuggestions.name && (fieldOrigins.name === 'empty' || fieldOrigins.name === 'auto-extracted'))}
              />
            </div>
            <input
              id="cert-name"
              name="name"
              required
              value={draftCertName}
              onChange={(e) => handleFieldManualChange('name', e.target.value)}
              className={studentFieldClass}
              placeholder="AWS Certified Cloud Practitioner"
            />
            <InlineFieldSuggestion
              autoFillDirect
              candidate={ocrOutput?.fields.name}
              displayValue={ocrOutput?.fields.name?.value ?? ''}
              dismissed={Boolean(dismissedSuggestions.name || fieldOrigins.name === 'manual' || fieldOrigins.name === 'manual-corrected' || fieldOrigins.name === 'accepted-suggestion')}
              onAccept={(v) => handleAcceptSuggestion('name', v)}
              onDismiss={() => setDismissedSuggestions((p) => ({ ...p, name: true }))}
            />
          </div>
          <DuplicateRecordSuggestionBanner type="CERTIFICATION" title={draftCertName} />
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
              <label htmlFor="cert-issuer" className={studentLabelClass + ' mb-0'}>Issuing Organization</label>
              <FieldOriginPill
                origin={fieldOrigins.issuer}
                needsReview={Boolean(ocrOutput?.fields.issuer?.state === 'needs-review' && !dismissedSuggestions.issuer && (fieldOrigins.issuer === 'empty' || fieldOrigins.issuer === 'auto-extracted'))}
              />
            </div>
            <input
              id="cert-issuer"
              name="issuer"
              list="cert-issuer-suggestions"
              value={certIssuer}
              onChange={(e) => handleFieldManualChange('issuer', e.target.value)}
              className={studentFieldClass}
              placeholder="Amazon Web Services (free text allowed)"
            />
            <datalist id="cert-issuer-suggestions">
              {CERTIFICATE_ISSUER_SUGGESTIONS.map((issuer) => (
                <option key={issuer} value={issuer} />
              ))}
            </datalist>
            <InlineFieldSuggestion
              autoFillDirect
              candidate={ocrOutput?.fields.issuer}
              displayValue={ocrOutput?.fields.issuer?.value ?? ''}
              dismissed={Boolean(dismissedSuggestions.issuer || fieldOrigins.issuer === 'manual' || fieldOrigins.issuer === 'manual-corrected' || fieldOrigins.issuer === 'accepted-suggestion')}
              onAccept={(v) => handleAcceptSuggestion('issuer', v)}
              onDismiss={() => setDismissedSuggestions((p) => ({ ...p, issuer: true }))}
            />
          </div>
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
              <label htmlFor="cert-cred-id" className={studentLabelClass + ' mb-0'}>Credential ID</label>
              <FieldOriginPill
                origin={fieldOrigins.credentialId}
                needsReview={Boolean(ocrOutput?.fields.credentialId?.state === 'needs-review' && !dismissedSuggestions.credentialId && (fieldOrigins.credentialId === 'empty' || fieldOrigins.credentialId === 'auto-extracted'))}
              />
            </div>
            <input
              id="cert-cred-id"
              name="credentialId"
              value={certCredentialId}
              onChange={(e) => handleFieldManualChange('credentialId', e.target.value)}
              className={studentFieldClass}
              placeholder="AWS-CP-12345"
            />
            <InlineFieldSuggestion
              autoFillDirect
              candidate={ocrOutput?.fields.credentialId}
              displayValue={ocrOutput?.fields.credentialId?.value ?? ''}
              dismissed={Boolean(dismissedSuggestions.credentialId || fieldOrigins.credentialId === 'manual' || fieldOrigins.credentialId === 'manual-corrected' || fieldOrigins.credentialId === 'accepted-suggestion')}
              sourcePreviewUrl={previewUrl}
              sourceIsImage={activeDocMime.startsWith('image/')}
              showRegionPreview
              onAccept={(v) => handleAcceptSuggestion('credentialId', v)}
              onDismiss={() => setDismissedSuggestions((p) => ({ ...p, credentialId: true }))}
            />
          </div>
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
              <label htmlFor="cert-cred-url" className={studentLabelClass + ' mb-0'}>Verification URL</label>
              <FieldOriginPill
                origin={fieldOrigins.credentialUrl}
                needsReview={Boolean(ocrOutput?.fields.credentialUrl?.state === 'needs-review' && !dismissedSuggestions.credentialUrl && (fieldOrigins.credentialUrl === 'empty' || fieldOrigins.credentialUrl === 'auto-extracted'))}
              />
            </div>
            <input
              id="cert-cred-url"
              name="credentialUrl"
              type="url"
              value={certCredentialUrl}
              onChange={(e) => handleFieldManualChange('credentialUrl', e.target.value)}
              className={studentFieldClass}
              placeholder="https://..."
            />
            <InlineFieldSuggestion
              autoFillDirect
              candidate={ocrOutput?.fields.credentialUrl}
              displayValue={ocrOutput?.fields.credentialUrl?.value ?? ''}
              dismissed={Boolean(dismissedSuggestions.credentialUrl || fieldOrigins.credentialUrl === 'manual' || fieldOrigins.credentialUrl === 'manual-corrected' || fieldOrigins.credentialUrl === 'accepted-suggestion')}
              onAccept={(v) => handleAcceptSuggestion('credentialUrl', v)}
              onDismiss={() => setDismissedSuggestions((p) => ({ ...p, credentialUrl: true }))}
            />
          </div>
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
              <label htmlFor="cert-duration" className={studentLabelClass + ' mb-0'}>Duration</label>
              <FieldOriginPill
                origin={fieldOrigins.duration}
                needsReview={Boolean(ocrOutput?.fields.duration?.state === 'needs-review' && !dismissedSuggestions.duration && (fieldOrigins.duration === 'empty' || fieldOrigins.duration === 'auto-extracted'))}
              />
            </div>
            <input
              id="cert-duration"
              name="duration"
              value={certDuration}
              onChange={(e) => handleFieldManualChange('duration', e.target.value)}
              className={studentFieldClass}
              placeholder="e.g. 6 weeks / 40 hours"
            />
            <InlineFieldSuggestion
              autoFillDirect
              candidate={ocrOutput?.fields.duration}
              displayValue={ocrOutput?.fields.duration?.value ?? ''}
              dismissed={Boolean(dismissedSuggestions.duration || fieldOrigins.duration === 'manual' || fieldOrigins.duration === 'manual-corrected' || fieldOrigins.duration === 'accepted-suggestion')}
              onAccept={(v) => handleAcceptSuggestion('duration', v)}
              onDismiss={() => setDismissedSuggestions((p) => ({ ...p, duration: true }))}
            />
          </div>
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
              <label htmlFor="cert-skills" className={studentLabelClass + ' mb-0'}>Skills Earned (comma-separated)</label>
              <FieldOriginPill
                origin={fieldOrigins.skillsEarned}
                needsReview={Boolean(ocrOutput?.fields.skillsEarned?.state === 'needs-review' && !dismissedSuggestions.skillsEarned && (fieldOrigins.skillsEarned === 'empty' || fieldOrigins.skillsEarned === 'auto-extracted'))}
              />
            </div>
            <input
              id="cert-skills"
              name="skillsEarned"
              value={certSkills}
              onChange={(e) => handleFieldManualChange('skillsEarned', e.target.value)}
              className={studentFieldClass}
              placeholder="Cloud, IAM, S3"
            />
            <InlineFieldSuggestion
              autoFillDirect
              candidate={ocrOutput?.fields.skillsEarned}
              displayValue={ocrOutput?.fields.skillsEarned?.value?.join(', ') ?? ''}
              dismissed={Boolean(dismissedSuggestions.skillsEarned || fieldOrigins.skillsEarned === 'manual' || fieldOrigins.skillsEarned === 'manual-corrected' || fieldOrigins.skillsEarned === 'accepted-suggestion')}
              onAccept={(v) => handleAcceptSuggestion('skillsEarned', v)}
              onDismiss={() => setDismissedSuggestions((p) => ({ ...p, skillsEarned: true }))}
            />
          </div>
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
              <label htmlFor="cert-issued" className={studentLabelClass + ' mb-0'}>Issue Date</label>
              <FieldOriginPill
                origin={fieldOrigins.issuedAt}
                needsReview={Boolean(ocrOutput?.fields.issuedAt?.state === 'needs-review' && !dismissedSuggestions.issuedAt && (fieldOrigins.issuedAt === 'empty' || fieldOrigins.issuedAt === 'auto-extracted'))}
              />
            </div>
            <input
              id="cert-issued"
              name="issuedAt"
              type="date"
              value={certIssuedAt}
              onChange={(e) => handleFieldManualChange('issuedAt', e.target.value)}
              className={studentFieldClass}
            />
            <InlineFieldSuggestion
              autoFillDirect
              candidate={ocrOutput?.fields.issuedAt}
              displayValue={ocrOutput?.fields.issuedAt?.value ?? ''}
              dismissed={Boolean(dismissedSuggestions.issuedAt || fieldOrigins.issuedAt === 'manual' || fieldOrigins.issuedAt === 'manual-corrected' || fieldOrigins.issuedAt === 'accepted-suggestion')}
              onAccept={(v) => handleAcceptSuggestion('issuedAt', v)}
              onDismiss={() => setDismissedSuggestions((p) => ({ ...p, issuedAt: true }))}
            />
          </div>
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
              <label htmlFor="cert-expires" className={studentLabelClass + ' mb-0'}>Expiry Date (Optional)</label>
              <FieldOriginPill
                origin={fieldOrigins.expiresAt}
                needsReview={Boolean(ocrOutput?.fields.expiresAt?.state === 'needs-review' && !dismissedSuggestions.expiresAt && (fieldOrigins.expiresAt === 'empty' || fieldOrigins.expiresAt === 'auto-extracted'))}
              />
            </div>
            <input
              id="cert-expires"
              name="expiresAt"
              type="date"
              value={certExpiresAt}
              onChange={(e) => handleFieldManualChange('expiresAt', e.target.value)}
              className={studentFieldClass}
            />
            <InlineFieldSuggestion
              autoFillDirect
              candidate={ocrOutput?.fields.expiresAt}
              displayValue={ocrOutput?.fields.expiresAt?.value ?? ''}
              dismissed={Boolean(dismissedSuggestions.expiresAt || fieldOrigins.expiresAt === 'manual' || fieldOrigins.expiresAt === 'manual-corrected' || fieldOrigins.expiresAt === 'accepted-suggestion')}
              onAccept={(v) => handleAcceptSuggestion('expiresAt', v)}
              onDismiss={() => setDismissedSuggestions((p) => ({ ...p, expiresAt: true }))}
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
          <div className="sm:col-span-3 flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={certAddPending || submitBlockedByUpload}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Plus size={14} />{' '}
              {certAddPending
                ? 'Saving…'
                : uploadSnapshot.status === 'UPLOADING'
                  ? 'Waiting for upload…'
                  : uploadSnapshot.status === 'DUPLICATE_REVIEW'
                    ? 'Confirm duplicate document above'
                    : 'Add Certification'}
            </button>
            {submitBlockedByUpload && !certAddPending && (
              <span className="text-xs text-amber-800 dark:text-amber-300">
                {uploadSnapshot.status === 'UPLOADING'
                  ? 'Certificate upload is still in progress.'
                  : uploadSnapshot.status === 'DUPLICATE_REVIEW'
                    ? 'Choose whether to reuse or replace the matching document above.'
                    : 'Upload did not finish — retry above or confirm continuing without evidence.'}
              </span>
            )}
            <ActionMessage state={certAddState} />
            <ActionMessage state={certDelState} />
          </div>
        </form>

        {inspectOpen && previewUrl && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Inspect original certificate"
            className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/40 p-4 backdrop-blur-[1px]"
          >
            <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-2xl border border-border bg-card shadow-2xl">
              <div className="flex items-center justify-between border-b border-border px-5 py-3">
                <p className="truncate text-sm font-semibold text-foreground">{activeDocName}</p>
                <button
                  type="button"
                  onClick={() => setInspectOpen(false)}
                  aria-label="Close certificate preview"
                  className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"
                >
                  <X size={16} />
                </button>
              </div>
              <div className="flex-1 overflow-auto p-4 bg-muted/20">
                {activeDocMime.startsWith('image/') ? (
                  <img src={previewUrl} alt={`Original ${activeDocName}`} className="mx-auto max-h-[72vh] w-auto rounded-lg object-contain" />
                ) : (
                  <iframe src={previewUrl} title={`Original ${activeDocName}`} className="h-[72vh] w-full rounded-lg border border-border bg-white" />
                )}
              </div>
            </div>
          </div>
        )}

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
