'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Maximize2,
  RotateCw,
  Save,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { ExtractionProgress } from '@/components/document-extraction/extraction-progress'
import {
  FieldOriginPill,
  InlineFieldSuggestion,
} from '@/components/document-extraction/inline-field-assist'
import {
  ExtractionCancelledError,
  type ExtractionLanguageMode,
  type ExtractionProgressEvent,
  type ExtractionStage,
  type FieldOrigin,
} from '@/lib/document-extraction/types'
import type { AchievementExtractionOutput } from '@/lib/document-extraction/extractors/achievement'
import { ocrWorkerManager } from '@/lib/document-extraction/worker-manager'
import { mapConfigToLegacyCategory } from '@/lib/classification'
import {
  ACHIEVEMENT_DISCOVERY_GROUPS,
  buildAchievementCategoryOptions,
  PARTICIPATION_LEVEL_OPTIONS,
} from '@/lib/classifications/catalog'
import {
  buildHierarchicalCategoryPathOptions,
  resolveChildSubcategoryOptions,
} from '@/lib/classifications/selection'
import { SmartSelect } from '@/components/ui/smart-select'
import type { AchievementCategoryConfig } from '@/generated/prisma/client'

export interface OwnedDocItem {
  id: string
  originalFilename: string
  mimeType: string
  sizeBytes: number
  pathname: string
  scanStatus?: string
}

export interface DraftPhotoItem {
  documentId: string
  originalFilename: string
  pathname: string
  mimeType?: string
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

export interface HydratedAchievementDraft {
  id: string
  title: string
  category: string
  categoryCode: string | null
  subcategory: string | null
  status: string
  participationLevel: string | null
  teamType: string | null
  teamName: string | null
  result: string | null
  organizer: string | null
  role: string | null
  description: string | null
  awardedAt: string
  version: number
  lastSavedAt: string
  primaryCertificate: OwnedDocItem | null
  eventPhotos: Array<{
    documentId: string
    pathname: string
    originalFilename: string
    mimeType: string
    sizeBytes: number
    displayOrder: number
    isCover: boolean
    caption: string
  }>
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatSavedTimeUtc(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${d.toISOString().slice(11, 16)} UTC`
}

function inlineDocUrl(pathname: string): string {
  return `/api/documents?pathname=${encodeURIComponent(pathname)}&disposition=inline`
}

function isImageMime(mime: string | undefined, filename: string): boolean {
  if (mime?.toLowerCase().startsWith('image/')) return true
  return /\.(png|jpe?g|webp)$/i.test(filename)
}

function isPdfMime(mime: string | undefined, filename: string): boolean {
  if (mime?.toLowerCase() === 'application/pdf') return true
  return /\.pdf$/i.test(filename)
}

/**
 * Shared client adapter matching the exact POST /api/documents contract:
 * - 201 Created: { fileUrl, documentId, originalFilename, mimeType, sizeBytes, scanStatus }
 * - 200 Duplicate: { duplicateDetected: true, existingDocument: { id, fileUrl, originalFilename, mimeType, sizeBytes } }
 */
async function uploadDocumentFile(file: File): Promise<{ doc: OwnedDocItem; reusedDuplicate: boolean }> {
  const fd = new FormData()
  fd.append('file', file)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 45_000)
  let res: Response
  let json: {
    error?: string
    duplicateDetected?: boolean
    existingDocument?: {
      id: string
      fileUrl: string
      originalFilename: string
      mimeType: string
      sizeBytes: number
    }
    fileUrl?: string
    documentId?: string
    originalFilename?: string
    mimeType?: string
    sizeBytes?: number
    scanStatus?: string
  }
  try {
    res = await fetch('/api/documents', { method: 'POST', body: fd, signal: controller.signal })
    // Keep the 45-second timeout active until response-body parsing completes
    json = (await res.json()) as typeof json
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Upload timed out while waiting for the server response. Please check your connection and try again.')
    }
    if (err instanceof SyntaxError) {
      throw new Error('Upload response was incomplete or invalid. Please check your uploaded documents before retrying.')
    }
    throw new Error(
      err instanceof Error && err.message
        ? `Upload failed: ${err.message}. Please check your connection and try again.`
        : 'Upload failed due to a network error. Please check your connection and try again.',
    )
  } finally {
    clearTimeout(timer)
  }
  if (!res.ok) {
    throw new Error(json.error || 'Upload failed.')
  }
  if (json.duplicateDetected && json.existingDocument) {
    const ex = json.existingDocument
    return {
      reusedDuplicate: true,
      doc: {
        id: ex.id,
        pathname: ex.fileUrl,
        originalFilename: ex.originalFilename,
        mimeType: ex.mimeType,
        sizeBytes: ex.sizeBytes,
      },
    }
  }
  if (json.documentId && json.fileUrl) {
    return {
      reusedDuplicate: false,
      doc: {
        id: json.documentId,
        pathname: json.fileUrl,
        originalFilename: json.originalFilename || file.name,
        mimeType: json.mimeType || file.type,
        sizeBytes: json.sizeBytes ?? file.size,
        scanStatus: json.scanStatus,
      },
    }
  }
  throw new Error('Server did not return document metadata.')
}

export function AchievementEvidenceWizard({
  categories,
  initialDrafts = [],
  initialHydratedDraft = null,
  onClose,
  onRequestClose,
  onBusyChange,
  onDirtyChange,
}: {
  categories: AchievementCategoryConfig[]
  initialDrafts?: AchievementDraftSummary[]
  initialHydratedDraft?: HydratedAchievementDraft | null
  onClose: () => void
  onRequestClose?: () => void
  onBusyChange?: (busy: boolean) => void
  onDirtyChange?: (dirty: boolean) => void
}) {
  const router = useRouter()
  const { data: session } = useSession()
  const clientDraftIdRef = useRef<string>(
    initialHydratedDraft?.id ??
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `draft_${crypto.randomUUID().replace(/-/g, '')}`
        : `draft_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`),
  )
  const [step, setStep] = useState<1 | 2 | 3 | 4>(
    initialHydratedDraft?.primaryCertificate ? 2 : 1,
  )
  const [draftId, setDraftId] = useState<string | null>(initialHydratedDraft?.id ?? null)
  const [draftVersion, setDraftVersion] = useState<number | undefined>(initialHydratedDraft?.version)
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(initialHydratedDraft?.lastSavedAt ?? null)

  // Step 1: Certificate
  const [certDoc, setCertDoc] = useState<OwnedDocItem | null>(
    initialHydratedDraft?.primaryCertificate ?? null,
  )
  const [previousSnapshot, setPreviousSnapshot] = useState<{
    certDoc: OwnedDocItem
    ocrFile: File | null
    ocrOutput: AchievementExtractionOutput | null
    values: Record<string, string>
    origins: Record<string, FieldOrigin>
    confidences: Partial<Record<string, number>>
    dismissed: Partial<Record<string, boolean>>
  } | null>(null)
  const [pendingUploadFile, setPendingUploadFile] = useState<File | null>(null)
  const [replacementUploadFailed, setReplacementUploadFailed] = useState(false)
  const uploadRunIdRef = useRef(0)
  const existingDocAbortRef = useRef<AbortController | null>(null)
  const existingDocFetchIdRef = useRef(0)
  const [existingDocs, setExistingDocs] = useState<OwnedDocItem[]>([])
  const [showDocPicker, setShowDocPicker] = useState(false)
  const [uploadingCert, setUploadingCert] = useState(false)
  const [fullscreenUrl, setFullscreenUrl] = useState<{ url: string; title: string; isPdf: boolean } | null>(null)

  // Step 2: Details
  const categoryOptions = buildAchievementCategoryOptions(categories, { forNewRecord: true })
  const pathOptions = buildHierarchicalCategoryPathOptions(categoryOptions)
  const rawInitCat = initialHydratedDraft?.categoryCode ?? ''
  const rawInitSub = initialHydratedDraft?.subcategory?.trim() ?? ''
  const isRecognizedHackathonPair =
    rawInitCat.toUpperCase() === 'TECHNICAL' &&
    /^hackathons?$/i.test(rawInitSub) &&
    categoryOptions.some((c) => c.code.toUpperCase() === 'HACKATHON')
  const isRedundantHackathonSub =
    rawInitCat.toUpperCase() === 'HACKATHON' && /^hackathons?$/i.test(rawInitSub)
  const [title, setTitle] = useState(initialHydratedDraft?.title ?? '')
  const [categoryCode, setCategoryCode] = useState(
    isRecognizedHackathonPair ? 'HACKATHON' : rawInitCat,
  )
  const [subcategory, setSubcategory] = useState(
    isRecognizedHackathonPair || isRedundantHackathonSub ? '' : rawInitSub,
  )
  const activeCategoryOpt = categoryOptions.find((c) => c.code === categoryCode)
  const subcategoryOptions = resolveChildSubcategoryOptions(
    activeCategoryOpt,
    !isRecognizedHackathonPair &&
      !isRedundantHackathonSub &&
      initialHydratedDraft?.categoryCode === categoryCode
      ? initialHydratedDraft?.subcategory
      : undefined,
  )
  const [organizer, setOrganizer] = useState(initialHydratedDraft?.organizer ?? '')
  const [awardedAt, setAwardedAt] = useState(initialHydratedDraft?.awardedAt ?? '')
  const [status, setStatus] = useState<'PARTICIPATION' | 'WINNER'>(
    initialHydratedDraft?.status === 'WINNER' ? 'WINNER' : 'PARTICIPATION',
  )
  const [participationLevel, setParticipationLevel] = useState(
    initialHydratedDraft?.participationLevel ?? '',
  )
  const [teamType, setTeamType] = useState(initialHydratedDraft?.teamType ?? 'INDIVIDUAL')
  const [teamName, setTeamName] = useState(initialHydratedDraft?.teamName ?? '')
  const [result, setResult] = useState(initialHydratedDraft?.result ?? '')
  const [description, setDescription] = useState(initialHydratedDraft?.description ?? '')

  // Step 3: Event Photographs (0–5)
  const [photos, setPhotos] = useState<DraftPhotoItem[]>(
    (initialHydratedDraft?.eventPhotos ?? []).map((p, idx) => ({
      documentId: p.documentId,
      originalFilename: p.originalFilename,
      pathname: p.pathname,
      mimeType: p.mimeType,
      displayOrder: idx,
      isCover: p.isCover,
      caption: p.caption,
    })),
  )
  const [uploadingPhoto, setUploadingPhoto] = useState(false)
  const [previewRotation, setPreviewRotation] = useState(0)
  const [previewZoom, setPreviewZoom] = useState(1)
  const [previewFit, setPreviewFit] = useState<'contain' | 'width'>('contain')
  const [previewImgError, setPreviewImgError] = useState(false)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>(
    initialHydratedDraft ? 'saved' : 'idle',
  )

  // Feedback & synchronous shared operation lock (prevents rapid double-click & cross-action races)
  const operationLockRef = useRef(false)
  const [saving, setSaving] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(
    initialHydratedDraft ? `Resumed draft: ${initialHydratedDraft.title || 'Untitled draft'}` : null,
  )

  // Lazy Achievement OCR state (independent from upload & draft locks)
  type AchFieldKey =
    | 'title'
    | 'categoryCode'
    | 'subcategory'
    | 'organizer'
    | 'awardedAt'
    | 'status'
    | 'participationLevel'
    | 'teamType'
    | 'teamName'
    | 'result'
    | 'description'
  const emptyOrigins: Record<AchFieldKey, FieldOrigin> = {
    title: initialHydratedDraft?.title ? 'manual' : 'empty',
    categoryCode: initialHydratedDraft?.categoryCode ? 'manual' : 'empty',
    subcategory: initialHydratedDraft?.subcategory ? 'manual' : 'empty',
    organizer: initialHydratedDraft?.organizer ? 'manual' : 'empty',
    awardedAt: initialHydratedDraft?.awardedAt ? 'manual' : 'empty',
    status: initialHydratedDraft?.status ? 'manual' : 'empty',
    participationLevel: initialHydratedDraft?.participationLevel ? 'manual' : 'empty',
    teamType: initialHydratedDraft?.teamType ? 'manual' : 'empty',
    teamName: initialHydratedDraft?.teamName ? 'manual' : 'empty',
    result: initialHydratedDraft?.result ? 'manual' : 'empty',
    description: initialHydratedDraft?.description ? 'manual' : 'empty',
  }
  const [ocrFile, setOcrFile] = useState<File | null>(null)
  const [ocrLanguage, setOcrLanguage] = useState<ExtractionLanguageMode>('eng')
  const [ocrStage, setOcrStage] = useState<ExtractionStage>('idle')
  const [ocrProgress, setOcrProgress] = useState<ExtractionProgressEvent | null>(null)
  const [ocrError, setOcrError] = useState<string | null>(null)
  const [ocrOutput, setOcrOutput] = useState<AchievementExtractionOutput | null>(null)
  const [ocrTone, setOcrTone] = useState<'success' | 'warning' | 'neutral'>('neutral')
  const [fieldOrigins, setFieldOrigins] = useState<Record<AchFieldKey, FieldOrigin>>(emptyOrigins)
  const [fieldConfidences, setFieldConfidences] = useState<Partial<Record<AchFieldKey, number>>>({})
  const [dismissedSug, setDismissedSug] = useState<Partial<Record<AchFieldKey, boolean>>>({})
  const ocrRunIdRef = useRef(0)
  const originsRef = useRef(fieldOrigins)
  const confsRef = useRef(fieldConfidences)
  const valuesRef = useRef({
    title,
    categoryCode,
    subcategory,
    organizer,
    awardedAt,
    status,
    participationLevel,
    teamType,
    teamName,
    result,
    description,
  })
  useEffect(() => { originsRef.current = fieldOrigins }, [fieldOrigins])
  useEffect(() => { confsRef.current = fieldConfidences }, [fieldConfidences])
  useEffect(() => {
    valuesRef.current = {
      title,
      categoryCode,
      subcategory,
      organizer,
      awardedAt,
      status,
      participationLevel,
      teamType,
      teamName,
      result,
      description,
    }
  }, [title, categoryCode, subcategory, organizer, awardedAt, status, participationLevel, teamType, teamName, result, description])

  useEffect(() => {
    return () => {
      ocrRunIdRef.current += 1
      uploadRunIdRef.current += 1
      existingDocFetchIdRef.current += 1
      existingDocAbortRef.current?.abort()
      ocrWorkerManager.cancelActive()
    }
  }, [])

  const applyFieldValue = useCallback((key: AchFieldKey, value: string) => {
    switch (key) {
      case 'title': setTitle(value); break
      case 'categoryCode': setCategoryCode(value); break
      case 'subcategory': setSubcategory(value); break
      case 'organizer': setOrganizer(value); break
      case 'awardedAt': setAwardedAt(value); break
      case 'status': setStatus(value === 'WINNER' ? 'WINNER' : 'PARTICIPATION'); break
      case 'participationLevel': setParticipationLevel(value); break
      case 'teamType': setTeamType(value === 'TEAM' ? 'TEAM' : 'INDIVIDUAL'); break
      case 'teamName': setTeamName(value); break
      case 'result': setResult(value); break
      case 'description': setDescription(value); break
    }
  }, [])

  const markManual = useCallback((key: AchFieldKey, val: string) => {
    setFieldOrigins((prev) => {
      const cur = prev[key]
      if (!val.trim()) return { ...prev, [key]: 'empty' }
      if (cur === 'auto-extracted' || cur === 'accepted-suggestion') return { ...prev, [key]: 'manual-corrected' }
      if (cur === 'empty') return { ...prev, [key]: 'manual' }
      return prev
    })
  }, [])

  const acceptSuggestion = useCallback((key: AchFieldKey, value: string) => {
    if (key === 'categoryCode') {
      const nextCat = categoryOptions.find((c) => c.code === value)
      setCategoryCode(value)
      if (subcategory && !(nextCat?.subcategories ?? []).some((s) => s.toLowerCase() === subcategory.toLowerCase())) {
        setSubcategory('')
      }
    } else if (key === 'subcategory' && ocrOutput?.fields.categoryCode?.value) {
      // Never silently overwrite a manual, manually corrected, OR already-accepted parent category
      const parentCode = ocrOutput.fields.categoryCode.value
      const parentOrigin = originsRef.current.categoryCode
      const parentProtected =
        (parentOrigin === 'manual' || parentOrigin === 'manual-corrected' || parentOrigin === 'accepted-suggestion') &&
        categoryCode !== parentCode
      if (parentProtected) {
        const parentOpt = categoryOptions.find((c) => c.code === categoryCode)
        const compatible = (parentOpt?.subcategories ?? []).some(
          (s) => s.toLowerCase() === value.toLowerCase(),
        )
        if (!compatible) {
          setError(`"${value}" is not a subcategory of your selected category "${parentOpt?.label ?? categoryCode}". Change the category first if needed.`)
          return
        }
      } else {
        setCategoryCode(parentCode)
        setFieldOrigins((prev) => ({ ...prev, categoryCode: 'accepted-suggestion' }))
        setDismissedSug((prev) => ({ ...prev, categoryCode: true }))
      }
      setSubcategory(value)
    } else {
      applyFieldValue(key, value)
    }
    setFieldOrigins((prev) => ({ ...prev, [key]: 'accepted-suggestion' }))
    setDismissedSug((prev) => ({ ...prev, [key]: true }))
  }, [applyFieldValue, categoryCode, categoryOptions, ocrOutput, subcategory])

  const clearMachineFields = useCallback(() => {
    const origins = originsRef.current
    const nextOrigins: Record<AchFieldKey, FieldOrigin> = { ...origins }
    const nextConfs: Partial<Record<AchFieldKey, number>> = { ...confsRef.current }

    for (const k of Object.keys(origins) as AchFieldKey[]) {
      if (origins[k] === 'auto-extracted' || origins[k] === 'accepted-suggestion') {
        if (k === 'categoryCode') {
          setCategoryCode('')
        } else if (k === 'status') {
          setStatus('PARTICIPATION')
        } else if (k === 'teamType') {
          setTeamType('INDIVIDUAL')
        } else {
          applyFieldValue(k, '')
        }
        nextOrigins[k] = 'empty'
        delete nextConfs[k]
      }
    }
    setFieldOrigins(nextOrigins)
    setFieldConfidences(nextConfs)
    setDismissedSug({})
    setOcrOutput(null)
  }, [applyFieldValue])

  const runAchievementOcr = useCallback(async (file: File, lang: ExtractionLanguageMode, opts?: { enhanceScan?: boolean }) => {
    const runId = ++ocrRunIdRef.current
    setOcrError(null)
    setOcrOutput(null)
    setDismissedSug({})
    setOcrStage('preparing')
    setOcrProgress({ stage: 'preparing', message: opts?.enhanceScan ? 'Enhancing scan contrast…' : 'Preparing certificate…' })

    try {
      const { extractAchievementFromFile } = await import('@/lib/document-extraction/document-processor')
      const out = await extractAchievementFromFile({
        file,
        language: lang,
        enhanceScan: opts?.enhanceScan,
        categories,
        onProgress: (ev) => {
          if (ocrRunIdRef.current !== runId) return
          setOcrStage(ev.stage)
          setOcrProgress(ev)
        },
      })
      if (ocrRunIdRef.current !== runId) return
      setOcrOutput(out)

      const f = out.fields
      const curOrigins = originsRef.current
      const curConfs = confsRef.current
      const curVals = valuesRef.current
      const nextOrigins = { ...curOrigins }
      const nextConfs = { ...curConfs }

      const entries: Array<{ key: AchFieldKey; val: string; state: 'extracted' | 'needs-review' | 'manual'; conf: number }> = [
        { key: 'title', val: f.title?.value ?? '', state: f.title?.state ?? 'manual', conf: f.title?.confidence ?? out.document.confidence ?? 0 },
        { key: 'organizer', val: f.organizer?.value ?? '', state: f.organizer?.state ?? 'manual', conf: f.organizer?.confidence ?? out.document.confidence ?? 0 },
        { key: 'awardedAt', val: f.awardedAt?.value ?? '', state: f.awardedAt?.state ?? 'manual', conf: f.awardedAt?.confidence ?? out.document.confidence ?? 0 },
        { key: 'status', val: f.status?.value ?? '', state: f.status?.state ?? 'manual', conf: f.status?.confidence ?? out.document.confidence ?? 0 },
        { key: 'categoryCode', val: f.categoryCode?.value ?? '', state: f.categoryCode?.state ?? 'manual', conf: f.categoryCode?.confidence ?? 0 },
        { key: 'subcategory', val: f.subcategory?.value ?? '', state: f.subcategory?.state ?? 'manual', conf: f.subcategory?.confidence ?? 0 },
        { key: 'participationLevel', val: f.participationLevel?.value ?? '', state: f.participationLevel?.state ?? 'manual', conf: f.participationLevel?.confidence ?? 0 },
        { key: 'teamType', val: f.teamType?.value ?? '', state: f.teamType?.state ?? 'manual', conf: f.teamType?.confidence ?? 0 },
        { key: 'teamName', val: f.teamName?.value ?? '', state: f.teamName?.state ?? 'manual', conf: f.teamName?.confidence ?? 0 },
        { key: 'result', val: f.result?.value ?? '', state: f.result?.state ?? 'manual', conf: f.result?.confidence ?? 0 },
        { key: 'description', val: f.description?.value ?? '', state: f.description?.state ?? 'manual', conf: f.description?.confidence ?? 0 },
      ]

      let filled = 0
      let review = 0
      for (const e of entries) {
        if (!e.val.trim()) continue
        const origin = curOrigins[e.key]
        const isProtected = origin === 'manual' || origin === 'manual-corrected' || origin === 'accepted-suggestion'
        if (e.state === 'extracted') {
          const isEmptyOrDefault = !curVals[e.key].trim() || (origin === 'empty' && (e.key === 'status' || e.key === 'teamType'))
          const canUpgrade = origin === 'auto-extracted' && e.conf > (curConfs[e.key] ?? 0)
          if (!isProtected && (isEmptyOrDefault || canUpgrade)) {
            applyFieldValue(e.key, e.val)
            nextOrigins[e.key] = 'auto-extracted'
            nextConfs[e.key] = e.conf
            filled += 1
          }
        } else if (e.state === 'needs-review' && !isProtected) {
          review += 1
        }
      }
      setFieldOrigins(nextOrigins)
      setFieldConfidences(nextConfs)

      const tone = filled === 0 && review === 0 ? 'warning' : review > 0 ? 'warning' : 'success'
      setOcrTone(tone)
      setOcrStage('ready')
      setOcrProgress({
        stage: 'ready',
        ratio: 1,
        message:
          filled === 0 && review === 0
            ? 'Could not confidently extract achievement details — enter manually in Step 2'
            : filled > 0 && review > 0
              ? `${filled} field${filled === 1 ? '' : 's'} filled automatically · ${review} suggestion${review === 1 ? '' : 's'} ${review === 1 ? 'needs' : 'need'} review`
              : filled > 0
                ? `${filled} field${filled === 1 ? '' : 's'} filled automatically — review details before submitting`
                : `${review} suggestion${review === 1 ? '' : 's'} ${review === 1 ? 'needs' : 'need'} review in Step 2`,
      })
    } catch (err) {
      if (ocrRunIdRef.current !== runId) return
      if (err instanceof ExtractionCancelledError) {
        setOcrStage('cancelled')
        setOcrProgress({ stage: 'cancelled', message: 'Reading cancelled' })
        setOcrError('You can retry reading or enter achievement details manually.')
        return
      }
      setOcrStage('error')
      setOcrProgress({ stage: 'error', message: 'Unable to read certificate' })
      setOcrError(err instanceof Error ? err.message : 'Unable to read certificate.')
    }
  }, [applyFieldValue, categories])
  const isBusy = uploadingCert || uploadingPhoto || saving || submitting
  const isDirty =
    saveState !== 'saved' &&
    Boolean(
      title.trim() ||
        organizer.trim() ||
        awardedAt ||
        certDoc ||
        photos.length > 0 ||
        description.trim() ||
        result.trim() ||
        teamName.trim() ||
        subcategory.trim(),
    )

  useEffect(() => {
    onBusyChange?.(isBusy)
    return () => onBusyChange?.(false)
  }, [isBusy, onBusyChange])

  useEffect(() => {
    onDirtyChange?.(isDirty)
    return () => onDirtyChange?.(false)
  }, [isDirty, onDirtyChange])

  async function performCertUpload(file: File) {
    const uploadRunId = ++uploadRunIdRef.current
    operationLockRef.current = true
    setUploadingCert(true)
    setError(null)
    setNotice(null)
    try {
      const { doc, reusedDuplicate } = await uploadDocumentFile(file)
      if (uploadRunIdRef.current !== uploadRunId) return
      setCertDoc(doc)
      setPreviousSnapshot(null)
      setPendingUploadFile(null)
      setReplacementUploadFailed(false)
      setPreviewRotation(0)
      setPreviewZoom(1)
      setPreviewFit('contain')
      setPreviewImgError(false)
      setNotice(
        reusedDuplicate
          ? `Reused existing uploaded document: ${doc.originalFilename}`
          : `Certificate uploaded: ${doc.originalFilename}`,
      )
    } catch (e) {
      if (uploadRunIdRef.current !== uploadRunId) return
      setPendingUploadFile(file)
      setReplacementUploadFailed(true)
      setError(
        `${e instanceof Error ? e.message : 'Unable to upload certificate.'} Resolve this upload before saving or submitting.`,
      )
    } finally {
      if (uploadRunIdRef.current === uploadRunId) {
        operationLockRef.current = false
        setUploadingCert(false)
      }
    }
  }

  async function handleCertFile(file: File | undefined) {
    if (!file || operationLockRef.current) return
    existingDocFetchIdRef.current += 1
    existingDocAbortRef.current?.abort()
    if (certDoc && !replacementUploadFailed) {
      setPreviousSnapshot({
        certDoc,
        ocrFile,
        ocrOutput,
        values: { ...valuesRef.current },
        origins: { ...originsRef.current },
        confidences: { ...confsRef.current },
        dismissed: { ...dismissedSug },
      })
    }
    // Start local OCR independently of upload so evidence upload never blocks reading
    ocrRunIdRef.current += 1
    ocrWorkerManager.cancelActive()
    clearMachineFields()
    setOcrFile(file)
    void runAchievementOcr(file, ocrLanguage)
    await performCertUpload(file)
  }

  function restorePreviousCertificate() {
    uploadRunIdRef.current += 1
    existingDocFetchIdRef.current += 1
    existingDocAbortRef.current?.abort()
    ocrRunIdRef.current += 1
    ocrWorkerManager.cancelActive()
    if (previousSnapshot) {
      // Atomically restore previous evidence + form state while preserving deliberate manual edits
      const currentOrigins = originsRef.current
      const restoredOrigins = { ...previousSnapshot.origins } as Record<AchFieldKey, FieldOrigin>
      for (const k of Object.keys(previousSnapshot.values) as AchFieldKey[]) {
        const curOrigin = currentOrigins[k]
        if (curOrigin === 'manual' || curOrigin === 'manual-corrected') {
          restoredOrigins[k] = curOrigin
          continue
        }
        applyFieldValue(k, previousSnapshot.values[k] ?? '')
      }
      setCertDoc(previousSnapshot.certDoc)
      setOcrFile(previousSnapshot.ocrFile)
      setOcrOutput(previousSnapshot.ocrOutput)
      setFieldOrigins(restoredOrigins)
      setFieldConfidences(previousSnapshot.confidences)
      setDismissedSug(previousSnapshot.dismissed)
      setNotice(`Restored previous certificate: ${previousSnapshot.certDoc.originalFilename}`)
    } else {
      clearMachineFields()
      setOcrFile(null)
      setNotice('Replacement cancelled.')
    }
    setPreviousSnapshot(null)
    setPendingUploadFile(null)
    setReplacementUploadFailed(false)
    setOcrStage('idle')
    setOcrProgress(null)
    setOcrError(null)
    setError(null)
  }

  async function openExistingDocs() {
    setShowDocPicker(true)
    setError(null)
    try {
      const res = await fetch('/api/documents/mine?limit=20')
      const json = (await res.json()) as {
        items?: Array<{
          id: string
          originalFilename: string
          mimeType: string
          sizeBytes: number
          pathname?: string
          fileUrl?: string
        }>
        error?: string
      }
      if (!res.ok) throw new Error(json.error || 'Unable to load documents.')
      setExistingDocs(
        (json.items ?? [])
          .map((d) => ({
            id: d.id,
            originalFilename: d.originalFilename,
            mimeType: d.mimeType,
            sizeBytes: d.sizeBytes,
            pathname: d.pathname ?? d.fileUrl ?? '',
          }))
          .filter((d) => Boolean(d.pathname)),
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load existing documents.')
    }
  }

  async function handlePhotoFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0 || operationLockRef.current) return
    const remaining = 5 - photos.length
    if (remaining <= 0) {
      setError('Maximum of 5 event photographs allowed per achievement.')
      return
    }
    const toUpload = Array.from(fileList)
    if (toUpload.length > remaining) {
      setError(
        `You can add ${remaining} more photograph${remaining === 1 ? '' : 's'} (maximum 5 total). Only the first ${remaining} will be uploaded.`,
      )
    } else {
      setError(null)
    }
    operationLockRef.current = true
    setUploadingPhoto(true)
    try {
      const next: DraftPhotoItem[] = []
      const seenIds = new Set(photos.map((p) => p.documentId))
      for (const f of toUpload.slice(0, remaining)) {
        const { doc } = await uploadDocumentFile(f)
        if (seenIds.has(doc.id)) {
          continue
        }
        seenIds.add(doc.id)
        next.push({
          documentId: doc.id,
          originalFilename: doc.originalFilename,
          pathname: doc.pathname,
          mimeType: doc.mimeType,
          displayOrder: photos.length + next.length,
          isCover: photos.length === 0 && next.length === 0,
          caption: '',
        })
      }
      setPhotos((prev) => [...prev, ...next])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to upload photograph.')
    } finally {
      operationLockRef.current = false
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

  async function saveDraft(options: { refresh?: boolean; skipLock?: boolean } = {}): Promise<{ id: string; version: number } | null> {
    if (replacementUploadFailed) {
      setError('Certificate replacement upload failed. Retry the upload or restore the previous certificate before saving.')
      setStep(1)
      return null
    }
    if (!options.skipLock) {
      if (operationLockRef.current) return null
      operationLockRef.current = true
    }
    const shouldRefresh = options.refresh !== false
    setSaving(true)
    setError(null)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 30_000)
    try {
      const res = await fetch('/api/achievements/drafts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          ...(draftId
            ? { draftId, expectedVersion: draftVersion }
            : { clientDraftId: clientDraftIdRef.current }),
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
      setSaveState('saved')
      setNotice('Draft saved.')
      if (shouldRefresh) {
        router.refresh()
      }
      return { id: json.draft.id, version: json.draft.version }
    } catch (e) {
      setSaveState('error')
      const msg =
        e instanceof Error && e.name === 'AbortError'
          ? 'Save request timed out. Please reload Saved Drafts before saving again to avoid duplicates.'
          : e instanceof Error
            ? e.message
            : 'Unable to save draft.'
      setError(msg)
      return null
    } finally {
      clearTimeout(timer)
      if (!options.skipLock) operationLockRef.current = false
      setSaving(false)
    }
  }

  async function handleSubmit() {
    if (operationLockRef.current) return
    setError(null)
    if (replacementUploadFailed) { setError('Certificate replacement upload failed. Retry upload or restore the previous certificate before submitting.'); setStep(1); return }
    if (!title.trim()) { setError('Achievement title is required.'); setStep(2); return }
    if (!categoryCode.trim()) { setError('Achievement category is required.'); setStep(2); return }
    if (!organizer.trim()) { setError('Organizer is required.'); setStep(2); return }
    if (!awardedAt) { setError('Achievement date is required.'); setStep(2); return }
    if (!certDoc) { setError('A valid primary certificate is required before submitting.'); setStep(1); return }

    operationLockRef.current = true
    setSubmitting(true)
    let timer: ReturnType<typeof setTimeout> | null = null
    try {
      const saved = await saveDraft({ refresh: false, skipLock: true })
      if (!saved) return
      // Start submission timeout ONLY AFTER prerequisite draft save completes
      const controller = new AbortController()
      timer = setTimeout(() => controller.abort(), 30_000)
      const res = await fetch(`/api/achievements/drafts/${saved.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ expectedVersion: saved.version }),
      })
      const json = (await res.json()) as { error?: string; achievementId?: string }
      if (!res.ok) {
        if (json.error && /subcategory|category/i.test(json.error)) {
          setStep(2)
        }
        throw new Error(json.error || 'Unable to submit achievement.')
      }
      setNotice('Achievement submitted for verification.')
      router.refresh()
      onClose()
    } catch (e) {
      const msg =
        e instanceof Error && e.name === 'AbortError'
          ? 'Submission timed out. Please reload Achievements before retrying to avoid duplicates.'
          : e instanceof Error
            ? e.message
            : 'Submission failed.'
      setError(msg)
    } finally {
      if (timer) clearTimeout(timer)
      operationLockRef.current = false
      setSubmitting(false)
    }
  }

  const stepLabels = ['1. Certificate', '2. Details', '3. Photos', '4. Review'] as const
  const certUrl = certDoc ? inlineDocUrl(certDoc.pathname) : null
  const certIsImg = certDoc ? isImageMime(certDoc.mimeType, certDoc.originalFilename) : false
  const certIsPdf = certDoc ? isPdfMime(certDoc.mimeType, certDoc.originalFilename) : false

  return (
    <div className="mb-6 rounded-2xl border border-border bg-muted/15 p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">
            {draftId ? 'Continue Achievement Draft' : 'Submit Achievement'}
          </h3>
          <p className="text-[11px] text-muted-foreground">
            {saveState === 'saving'
              ? 'Saving…'
              : saveState === 'error'
                ? 'Save failed — your entries are preserved'
                : lastSavedAt
                  ? `Saved at ${formatSavedTimeUtc(lastSavedAt)}`
                  : 'Not saved yet — stored securely on server'}
          </p>
        </div>
        <button
          type="button"
          disabled={isBusy}
          onClick={() => {
            if (isBusy) return
            if (onRequestClose) onRequestClose()
            else onClose()
          }}
          aria-label="Close achievement wizard"
          className="rounded-lg p-1.5 hover:bg-muted disabled:opacity-40"
        >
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
              disabled={isBusy}
              onClick={() => setStep(s)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition disabled:opacity-50 ${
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
          You have {initialDrafts.length} saved draft{initialDrafts.length === 1 ? '' : 's'} listed below.
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive space-y-2">
          <p>{error}</p>
          {replacementUploadFailed && pendingUploadFile && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void performCertUpload(pendingUploadFile)}
                className="rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
              >
                Retry Upload
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={restorePreviousCertificate}
                className="rounded-lg border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted disabled:opacity-50"
              >
                {previousSnapshot ? 'Restore Previous Certificate' : 'Cancel Replacement'}
              </button>
            </div>
          )}
        </div>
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
                disabled={isBusy}
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  void handleCertFile(f)
                }}
              />
            </label>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void openExistingDocs()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-border bg-background px-3 text-xs font-medium hover:bg-muted disabled:opacity-50"
            >
              <FileText size={13} /> Choose Existing Document
            </button>
            <button
              type="button"
              onClick={() => setStep(2)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-border bg-background px-3 text-xs font-medium hover:bg-muted"
            >
              Enter details now
            </button>
          </div>

          <ExtractionProgress
            stage={ocrStage}
            progress={ocrProgress}
            language={ocrLanguage}
            errorMessage={ocrError}
            fileName={ocrFile?.name ?? certDoc?.originalFilename}
            durationMs={ocrOutput?.processingMs}
            resultTone={ocrTone}
            canImproveScan={Boolean(ocrFile || certDoc)}
            onLanguageChange={(nextLang) => {
              setOcrLanguage(nextLang)
              if (ocrFile) void runAchievementOcr(ocrFile, nextLang)
            }}
            onCancel={() => {
              ocrRunIdRef.current += 1
              ocrWorkerManager.cancelActive()
              setOcrStage('cancelled')
              setOcrProgress({ stage: 'cancelled', message: 'Reading cancelled' })
              setOcrError('You can retry or enter achievement details manually.')
            }}
            onRetry={() => {
              if (ocrFile) {
                void runAchievementOcr(ocrFile, ocrLanguage)
              } else if (certDoc) {
                const fetchId = ++existingDocFetchIdRef.current
                existingDocAbortRef.current?.abort()
                const controller = new AbortController()
                existingDocAbortRef.current = controller
                setOcrStage('preparing')
                setOcrProgress({ stage: 'preparing', message: 'Reloading certificate…' })
                void (async () => {
                  try {
                    const res = await fetch(inlineDocUrl(certDoc.pathname), {
                      credentials: 'same-origin',
                      cache: 'no-store',
                      signal: controller.signal,
                    })
                    if (existingDocFetchIdRef.current !== fetchId) return
                    if (!res.ok) throw new Error('Could not reload document.')
                    const blob = await res.blob()
                    if (existingDocFetchIdRef.current !== fetchId) return
                    const file = new File([blob], certDoc.originalFilename, { type: certDoc.mimeType || blob.type })
                    setOcrFile(file)
                    void runAchievementOcr(file, ocrLanguage)
                  } catch (err) {
                    if (err instanceof Error && err.name === 'AbortError') return
                    if (existingDocFetchIdRef.current !== fetchId) return
                    setOcrStage('error')
                    setOcrError('Could not reload document bytes for reading. Enter details manually.')
                  }
                })()
              }
            }}
            onImproveScan={() => {
              if (ocrFile) void runAchievementOcr(ocrFile, ocrLanguage, { enhanceScan: true })
            }}
            onEnterManually={() => setStep(2)}
          />

          {certDoc && certUrl && (
            <div className="rounded-xl border border-border bg-background p-3 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <CheckCircle2 size={15} className="shrink-0 text-emerald-600" />
                  <div className="min-w-0">
                    <p className="font-medium truncate">{certDoc.originalFilename}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {formatFileSize(certDoc.sizeBytes)} · {certDoc.mimeType}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {certIsImg && (
                    <>
                      <button
                        type="button"
                        onClick={() => setPreviewFit((f) => (f === 'contain' ? 'width' : 'contain'))}
                        className="rounded-lg border border-border px-2 py-1 text-[11px] hover:bg-muted"
                      >
                        {previewFit === 'contain' ? 'Fit Width' : 'Fit Page'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
                        className="rounded-lg border border-border px-2 py-1 text-[11px] hover:bg-muted"
                      >
                        Zoom +
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewRotation((r) => (r + 90) % 360)}
                        className="rounded-lg border border-border px-2 py-1 text-[11px] hover:bg-muted inline-flex items-center gap-1"
                      >
                        <RotateCw size={11} /> Rotate Preview
                      </button>
                      <button
                        type="button"
                        onClick={() => { setPreviewRotation(0); setPreviewZoom(1); setPreviewFit('contain') }}
                        className="rounded-lg border border-border px-2 py-1 text-[11px] hover:bg-muted"
                      >
                        Reset
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setFullscreenUrl({ url: certUrl, title: certDoc.originalFilename, isPdf: certIsPdf })}
                    className="rounded-lg border border-border px-2 py-1 text-[11px] hover:bg-muted inline-flex items-center gap-1"
                  >
                    <Maximize2 size={11} /> Expand
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      uploadRunIdRef.current += 1
                      existingDocFetchIdRef.current += 1
                      existingDocAbortRef.current?.abort()
                      ocrRunIdRef.current += 1
                      ocrWorkerManager.cancelActive()
                      clearMachineFields()
                      setPreviousSnapshot(null)
                      setPendingUploadFile(null)
                      setReplacementUploadFailed(false)
                      setOcrFile(null)
                      setOcrOutput(null)
                      setOcrStage('idle')
                      setOcrProgress(null)
                      setOcrError(null)
                      setCertDoc(null)
                    }}
                    className="rounded-lg border border-destructive/30 px-2 py-1 text-[11px] text-destructive hover:bg-destructive/10"
                  >
                    Remove
                  </button>
                </div>
              </div>

              {/* Real visual preview */}
              <div className="overflow-hidden rounded-lg border border-border bg-muted/20 p-2 flex items-center justify-center min-h-[160px]">
                {certDoc.scanStatus && ['INFECTED', 'QUARANTINED', 'REJECTED', 'MALICIOUS'].includes(certDoc.scanStatus.toUpperCase()) ? (
                  <p className="text-xs text-destructive">This file was quarantined and cannot be previewed.</p>
                ) : certDoc.scanStatus && ['PENDING', 'SCANNING'].includes(certDoc.scanStatus.toUpperCase()) ? (
                  <p className="text-xs text-muted-foreground">Pending security scan. Inline preview is disabled until clean.</p>
                ) : certIsImg ? (
                  previewImgError ? (
                    <p className="text-xs text-destructive">Preview could not be loaded. Try replacing or downloading the file.</p>
                  ) : (
                    <img
                      src={certUrl}
                      alt={`Preview of ${certDoc.originalFilename}`}
                      onError={() => setPreviewImgError(true)}
                      style={{ transform: `scale(${previewZoom}) rotate(${previewRotation}deg)` }}
                      className={`${previewFit === 'width' ? 'w-full h-auto' : 'max-h-[460px] w-auto'} object-contain rounded transition-transform duration-150`}
                    />
                  )
                ) : certIsPdf ? (
                  <iframe
                    src={certUrl}
                    title={`PDF preview of ${certDoc.originalFilename}`}
                    className="h-72 w-full rounded bg-background"
                  />
                ) : (
                  <a href={certUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                    Open document <ExternalLink size={12} />
                  </a>
                )}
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
                        uploadRunIdRef.current += 1
                        existingDocAbortRef.current?.abort()
                        const fetchId = ++existingDocFetchIdRef.current
                        const controller = new AbortController()
                        existingDocAbortRef.current = controller
                        ocrRunIdRef.current += 1
                        ocrWorkerManager.cancelActive()
                        clearMachineFields()
                        // Immediately clear previous OCR file so failed retrieval can NEVER rerun stale file!
                        setOcrFile(null)
                        setPreviousSnapshot(null)
                        setPendingUploadFile(null)
                        setReplacementUploadFailed(false)
                        setCertDoc(d)
                        setPreviewRotation(0)
                        setShowDocPicker(false)
                        setError(null)
                        void (async () => {
                          try {
                            const res = await fetch(inlineDocUrl(d.pathname), {
                              credentials: 'same-origin',
                              cache: 'no-store',
                              signal: controller.signal,
                            })
                            if (existingDocFetchIdRef.current !== fetchId) return
                            if (!res.ok) {
                              setOcrStage('error')
                              setOcrError('Could not load document bytes for reading. Evidence is attached — enter details manually.')
                              return
                            }
                            const blob = await res.blob()
                            if (existingDocFetchIdRef.current !== fetchId) return
                            const file = new File([blob], d.originalFilename, { type: d.mimeType || blob.type })
                            setOcrFile(file)
                            void runAchievementOcr(file, ocrLanguage)
                          } catch (err) {
                            if (err instanceof Error && err.name === 'AbortError') return
                            if (existingDocFetchIdRef.current !== fetchId) return
                            setOcrStage('error')
                            setOcrError('Could not read the selected document. Evidence is attached — enter details manually.')
                          }
                        })()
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
          {ocrOutput?.fields.recipientName?.value &&
            session?.user?.name &&
            !ocrOutput.fields.recipientName.value
              .toLowerCase()
              .split(/\s+/)
              .filter((t) => t.length > 2)
              .some((tok) => session.user!.name!.toLowerCase().includes(tok)) && (
              <div
                role="alert"
                className="sm:col-span-2 flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
              >
                <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  Certificate recipient appears to be <strong>{ocrOutput.fields.recipientName.value}</strong>, which differs from your account name ({session.user.name}). Verify this achievement belongs to you or your team.
                </span>
              </div>
            )}
          <div className="sm:col-span-2">
            <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
              <label htmlFor="wiz-title" className="block text-[11px] font-medium text-muted-foreground">Achievement Title *</label>
              <FieldOriginPill
                origin={fieldOrigins.title}
                needsReview={Boolean(ocrOutput?.fields.title?.state === 'needs-review' && !dismissedSug.title && (fieldOrigins.title === 'empty' || fieldOrigins.title === 'auto-extracted'))}
              />
            </div>
            <input
              id="wiz-title"
              value={title}
              onChange={(e) => { setTitle(e.target.value); markManual('title', e.target.value) }}
              className="w-full min-h-[38px] rounded-xl border border-input bg-background px-3 text-xs"
              placeholder="Smart India Hackathon Finalist"
            />
            <InlineFieldSuggestion
              candidate={ocrOutput?.fields.title}
              displayValue={ocrOutput?.fields.title?.value ?? ''}
              dismissed={Boolean(dismissedSug.title || fieldOrigins.title === 'manual' || fieldOrigins.title === 'manual-corrected' || fieldOrigins.title === 'accepted-suggestion')}
              onAccept={(v) => acceptSuggestion('title', v)}
              onDismiss={() => setDismissedSug((p) => ({ ...p, title: true }))}
            />
          </div>
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
              <label htmlFor="wiz-cat-code" className="block text-[11px] font-medium text-muted-foreground">Category *</label>
              <FieldOriginPill
                origin={fieldOrigins.categoryCode}
                needsReview={Boolean(ocrOutput?.fields.categoryCode?.state === 'needs-review' && !dismissedSug.categoryCode && fieldOrigins.categoryCode === 'empty')}
              />
            </div>
            <SmartSelect
              id="wiz-cat-code"
              name="categoryCode"
              ariaLabel="Achievement category"
              value={categoryCode}
              onChange={(nextCode, opt) => {
                if (!nextCode) return
                const pathMatch = opt as { targetCategoryCode?: string; targetSubcategory?: string } | undefined
                if (pathMatch?.targetCategoryCode && pathMatch?.targetSubcategory) {
                  setCategoryCode(pathMatch.targetCategoryCode)
                  setSubcategory(pathMatch.targetSubcategory)
                  markManual('categoryCode', pathMatch.targetCategoryCode)
                  markManual('subcategory', pathMatch.targetSubcategory)
                  setError(null)
                  return
                }
                const nextCat = categoryOptions.find((c) => c.code === nextCode)
                setCategoryCode(nextCode)
                markManual('categoryCode', nextCode)
                setError(null)
                if (
                  subcategory &&
                  !(nextCat?.subcategories ?? []).some((s) => s.toLowerCase() === subcategory.toLowerCase())
                ) {
                  setSubcategory('')
                }
              }}
              options={[...categoryOptions, ...pathOptions]}
              groups={ACHIEVEMENT_DISCOVERY_GROUPS}
              placeholder="Select category…"
              searchPlaceholder="Search category or subcategory…"
            />
            <InlineFieldSuggestion
              candidate={ocrOutput?.fields.categoryCode}
              displayValue={
                categoryOptions.find((c) => c.code === ocrOutput?.fields.categoryCode?.value)?.label ??
                ocrOutput?.fields.categoryCode?.value ??
                ''
              }
              dismissed={Boolean(dismissedSug.categoryCode || fieldOrigins.categoryCode === 'manual' || fieldOrigins.categoryCode === 'manual-corrected' || fieldOrigins.categoryCode === 'accepted-suggestion')}
              onAccept={(v) => {
                const matched = categoryOptions.find((c) => c.label === v || c.code === v)
                acceptSuggestion('categoryCode', matched?.code ?? v)
              }}
              onDismiss={() => setDismissedSug((p) => ({ ...p, categoryCode: true }))}
            />
          </div>
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
              <label htmlFor="wiz-subcat" className="block text-[11px] font-medium text-muted-foreground">
                Subcategory (optional)
              </label>
              <FieldOriginPill
                origin={fieldOrigins.subcategory}
                needsReview={Boolean(ocrOutput?.fields.subcategory?.state === 'needs-review' && !dismissedSug.subcategory && fieldOrigins.subcategory === 'empty')}
              />
            </div>
            {subcategoryOptions.length > 0 ? (
              <SmartSelect
                id="wiz-subcat"
                name="subcategory"
                ariaLabel="Achievement subcategory"
                value={subcategory}
                onChange={(val) => {
                  setSubcategory(val)
                  markManual('subcategory', val)
                  setError(null)
                }}
                options={subcategoryOptions}
                allowClear
                placeholder="Select specific type…"
                searchPlaceholder="Search subcategory…"
              />
            ) : (
              <input
                id="wiz-subcat"
                value={subcategory}
                onChange={(e) => { setSubcategory(e.target.value); markManual('subcategory', e.target.value) }}
                className="w-full min-h-[38px] rounded-xl border border-input bg-background px-3 text-xs"
                placeholder="Optional specific type"
              />
            )}
            <InlineFieldSuggestion
              candidate={ocrOutput?.fields.subcategory}
              displayValue={ocrOutput?.fields.subcategory?.value ?? ''}
              dismissed={Boolean(dismissedSug.subcategory || fieldOrigins.subcategory === 'manual' || fieldOrigins.subcategory === 'manual-corrected' || fieldOrigins.subcategory === 'accepted-suggestion')}
              onAccept={(v) => acceptSuggestion('subcategory', v)}
              onDismiss={() => setDismissedSug((p) => ({ ...p, subcategory: true }))}
            />
          </div>
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
              <label htmlFor="wiz-org" className="block text-[11px] font-medium text-muted-foreground">Organizer *</label>
              <FieldOriginPill
                origin={fieldOrigins.organizer}
                needsReview={Boolean(ocrOutput?.fields.organizer?.state === 'needs-review' && !dismissedSug.organizer && (fieldOrigins.organizer === 'empty' || fieldOrigins.organizer === 'auto-extracted'))}
              />
            </div>
            <input id="wiz-org" value={organizer} onChange={(e) => { setOrganizer(e.target.value); markManual('organizer', e.target.value) }} className="w-full min-h-[38px] rounded-xl border border-input bg-background px-3 text-xs" placeholder="Ministry of Education / IEEE" />
            <InlineFieldSuggestion
              candidate={ocrOutput?.fields.organizer}
              displayValue={ocrOutput?.fields.organizer?.value ?? ''}
              dismissed={Boolean(dismissedSug.organizer || fieldOrigins.organizer === 'manual' || fieldOrigins.organizer === 'manual-corrected' || fieldOrigins.organizer === 'accepted-suggestion')}
              onAccept={(v) => acceptSuggestion('organizer', v)}
              onDismiss={() => setDismissedSug((p) => ({ ...p, organizer: true }))}
            />
          </div>
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
              <label htmlFor="wiz-date" className="block text-[11px] font-medium text-muted-foreground">Achievement Date *</label>
              <FieldOriginPill
                origin={fieldOrigins.awardedAt}
                needsReview={Boolean(ocrOutput?.fields.awardedAt?.state === 'needs-review' && !dismissedSug.awardedAt && (fieldOrigins.awardedAt === 'empty' || fieldOrigins.awardedAt === 'auto-extracted'))}
              />
            </div>
            <input id="wiz-date" type="date" value={awardedAt} onChange={(e) => { setAwardedAt(e.target.value); markManual('awardedAt', e.target.value) }} className="w-full min-h-[38px] rounded-xl border border-input bg-background px-3 text-xs" />
            <InlineFieldSuggestion
              candidate={ocrOutput?.fields.awardedAt}
              displayValue={ocrOutput?.fields.awardedAt?.value ?? ''}
              dismissed={Boolean(dismissedSug.awardedAt || fieldOrigins.awardedAt === 'manual' || fieldOrigins.awardedAt === 'manual-corrected' || fieldOrigins.awardedAt === 'accepted-suggestion')}
              onAccept={(v) => acceptSuggestion('awardedAt', v)}
              onDismiss={() => setDismissedSug((p) => ({ ...p, awardedAt: true }))}
            />
          </div>
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
              <label htmlFor="wiz-status" className="block text-[11px] font-medium text-muted-foreground">Status *</label>
              <FieldOriginPill
                origin={fieldOrigins.status}
                needsReview={Boolean(ocrOutput?.fields.status?.state === 'needs-review' && !dismissedSug.status && (fieldOrigins.status === 'empty' || fieldOrigins.status === 'auto-extracted'))}
              />
            </div>
            <select
              id="wiz-status"
              value={status}
              onChange={(e) => {
                const v = e.target.value === 'WINNER' ? 'WINNER' : 'PARTICIPATION'
                setStatus(v)
                markManual('status', v)
                if (v === 'PARTICIPATION') {
                  const resOrigin = originsRef.current.result
                  if (resOrigin === 'auto-extracted' || resOrigin === 'accepted-suggestion') {
                    setResult('')
                    setFieldOrigins((prev) => ({ ...prev, result: 'empty' }))
                  }
                  if (ocrOutput?.fields.description?.value?.startsWith('Secured ')) {
                    setDismissedSug((prev) => ({ ...prev, description: true, result: true }))
                  }
                }
              }}
              className="w-full min-h-[38px] rounded-xl border border-input bg-background px-3 text-xs"
            >
              <option value="PARTICIPATION">Participation</option>
              <option value="WINNER">Winner</option>
            </select>
            <InlineFieldSuggestion
              candidate={ocrOutput?.fields.status}
              displayValue={ocrOutput?.fields.status?.value ?? ''}
              dismissed={Boolean(dismissedSug.status || fieldOrigins.status === 'manual' || fieldOrigins.status === 'manual-corrected' || fieldOrigins.status === 'accepted-suggestion')}
              onAccept={(v) => acceptSuggestion('status', v)}
              onDismiss={() => setDismissedSug((p) => ({
                ...p,
                status: true,
                result: true,
                ...(ocrOutput?.fields.description?.value?.startsWith('Secured ') ? { description: true } : {}),
              }))}
            />
          </div>
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
              <label htmlFor="wiz-level" className="block text-[11px] font-medium text-muted-foreground">Participation Level</label>
              <FieldOriginPill
                origin={fieldOrigins.participationLevel}
                needsReview={Boolean(ocrOutput?.fields.participationLevel?.state === 'needs-review' && !dismissedSug.participationLevel && fieldOrigins.participationLevel === 'empty')}
              />
            </div>
            <select id="wiz-level" value={participationLevel} onChange={(e) => { setParticipationLevel(e.target.value); markManual('participationLevel', e.target.value) }} className="w-full min-h-[38px] rounded-xl border border-input bg-background px-3 text-xs">
              <option value="">Select level</option>
              {PARTICIPATION_LEVEL_OPTIONS.map((o) => (
                <option key={o.code} value={o.code}>{o.label}</option>
              ))}
            </select>
            <InlineFieldSuggestion
              candidate={ocrOutput?.fields.participationLevel}
              displayValue={ocrOutput?.fields.participationLevel?.value ?? ''}
              dismissed={Boolean(dismissedSug.participationLevel || fieldOrigins.participationLevel === 'manual' || fieldOrigins.participationLevel === 'manual-corrected' || fieldOrigins.participationLevel === 'accepted-suggestion')}
              onAccept={(v) => acceptSuggestion('participationLevel', v)}
              onDismiss={() => setDismissedSug((p) => ({ ...p, participationLevel: true }))}
            />
          </div>
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
              <label htmlFor="wiz-team-type" className="block text-[11px] font-medium text-muted-foreground">Participation Type</label>
              <FieldOriginPill
                origin={fieldOrigins.teamType}
                needsReview={Boolean(ocrOutput?.fields.teamType?.state === 'needs-review' && !dismissedSug.teamType && fieldOrigins.teamType === 'empty')}
              />
            </div>
            <select
              id="wiz-team-type"
              value={teamType}
              onChange={(e) => {
                const v = e.target.value === 'TEAM' ? 'TEAM' : 'INDIVIDUAL'
                setTeamType(v)
                markManual('teamType', v)
                if (v === 'INDIVIDUAL') {
                  const tnOrigin = originsRef.current.teamName
                  if (tnOrigin === 'auto-extracted' || tnOrigin === 'accepted-suggestion') {
                    setTeamName('')
                    setFieldOrigins((prev) => ({ ...prev, teamName: 'empty' }))
                  }
                  setDismissedSug((prev) => ({ ...prev, teamName: true }))
                }
              }}
              className="w-full min-h-[38px] rounded-xl border border-input bg-background px-3 text-xs"
            >
              <option value="INDIVIDUAL">Individual</option>
              <option value="TEAM">Team</option>
            </select>
            <InlineFieldSuggestion
              candidate={ocrOutput?.fields.teamType}
              displayValue={ocrOutput?.fields.teamType?.value ?? ''}
              dismissed={Boolean(dismissedSug.teamType || fieldOrigins.teamType === 'manual' || fieldOrigins.teamType === 'manual-corrected' || fieldOrigins.teamType === 'accepted-suggestion')}
              onAccept={(v) => acceptSuggestion('teamType', v)}
              onDismiss={() => setDismissedSug((p) => ({ ...p, teamType: true }))}
            />
          </div>
          {teamType === 'TEAM' && (
            <div>
              <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
                <label htmlFor="wiz-team-name" className="block text-[11px] font-medium text-muted-foreground">Team Name</label>
                <FieldOriginPill
                  origin={fieldOrigins.teamName}
                  needsReview={Boolean(ocrOutput?.fields.teamName?.state === 'needs-review' && !dismissedSug.teamName && fieldOrigins.teamName === 'empty')}
                />
              </div>
              <input id="wiz-team-name" value={teamName} onChange={(e) => { setTeamName(e.target.value); markManual('teamName', e.target.value) }} className="w-full min-h-[38px] rounded-xl border border-input bg-background px-3 text-xs" />
              <InlineFieldSuggestion
                candidate={ocrOutput?.fields.teamName}
                displayValue={ocrOutput?.fields.teamName?.value ?? ''}
                dismissed={Boolean(dismissedSug.teamName || fieldOrigins.teamName === 'manual' || fieldOrigins.teamName === 'manual-corrected' || fieldOrigins.teamName === 'accepted-suggestion')}
                onAccept={(v) => acceptSuggestion('teamName', v)}
                onDismiss={() => setDismissedSug((p) => ({ ...p, teamName: true }))}
              />
            </div>
          )}
          {status === 'WINNER' && (
            <div>
              <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
                <label htmlFor="wiz-result" className="block text-[11px] font-medium text-muted-foreground">Position / Result</label>
                <FieldOriginPill
                  origin={fieldOrigins.result}
                  needsReview={Boolean(ocrOutput?.fields.result?.state === 'needs-review' && !dismissedSug.result && fieldOrigins.result === 'empty')}
                />
              </div>
              <input id="wiz-result" value={result} onChange={(e) => { setResult(e.target.value); markManual('result', e.target.value) }} className="w-full min-h-[38px] rounded-xl border border-input bg-background px-3 text-xs" placeholder="First Place / Gold Medal" />
              <InlineFieldSuggestion
                candidate={ocrOutput?.fields.result}
                displayValue={ocrOutput?.fields.result?.value ?? ''}
                dismissed={Boolean(dismissedSug.result || fieldOrigins.result === 'manual' || fieldOrigins.result === 'manual-corrected' || fieldOrigins.result === 'accepted-suggestion')}
                onAccept={(v) => acceptSuggestion('result', v)}
                onDismiss={() => setDismissedSug((p) => ({ ...p, result: true }))}
              />
            </div>
          )}
          <div className="sm:col-span-2">
            <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
              <label htmlFor="wiz-desc" className="block text-[11px] font-medium text-muted-foreground">Description</label>
              <FieldOriginPill
                origin={fieldOrigins.description}
                needsReview={Boolean(ocrOutput?.fields.description?.state === 'needs-review' && !dismissedSug.description && fieldOrigins.description === 'empty')}
              />
            </div>
            <textarea id="wiz-desc" rows={2} value={description} onChange={(e) => { setDescription(e.target.value); markManual('description', e.target.value) }} className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs" />
            <InlineFieldSuggestion
              candidate={ocrOutput?.fields.description}
              displayValue={ocrOutput?.fields.description?.value ?? ''}
              dismissed={Boolean(dismissedSug.description || fieldOrigins.description === 'manual' || fieldOrigins.description === 'manual-corrected' || fieldOrigins.description === 'accepted-suggestion')}
              onAccept={(v) => acceptSuggestion('description', v)}
              onDismiss={() => setDismissedSug((p) => ({ ...p, description: true }))}
            />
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
              onChange={(e) => {
                const fl = e.target.files
                void handlePhotoFiles(fl)
                e.target.value = ''
              }}
            />
          </label>
          <div className="space-y-2">
            {photos.map((p, idx) => {
              const pUrl = inlineDocUrl(p.pathname)
              return (
                <div key={p.documentId} className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-background p-2.5">
                  <button
                    type="button"
                    onClick={() => setFullscreenUrl({ url: pUrl, title: p.originalFilename, isPdf: false })}
                    className="size-14 shrink-0 overflow-hidden rounded-lg border border-border bg-muted/30"
                    aria-label={`Preview ${p.originalFilename}`}
                  >
                    <img src={pUrl} alt={p.originalFilename} className="size-full object-cover" loading="lazy" />
                  </button>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate font-medium">{p.originalFilename}</span>
                      {p.isCover && (
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                          Cover
                        </span>
                      )}
                    </div>
                    <input
                      value={p.caption}
                      onChange={(e) =>
                        setPhotos((prev) =>
                          prev.map((x) => (x.documentId === p.documentId ? { ...x, caption: e.target.value } : x)),
                        )
                      }
                      placeholder="Optional caption"
                      className="w-full rounded-lg border border-input bg-background px-2 py-1 text-[11px]"
                    />
                  </div>
                  <div className="flex items-center gap-1">
                    <button type="button" onClick={() => movePhoto(idx, -1)} disabled={idx === 0} aria-label="Move photograph up" className="rounded border border-border p-1 disabled:opacity-40"><ChevronUp size={12} /></button>
                    <button type="button" onClick={() => movePhoto(idx, 1)} disabled={idx === photos.length - 1} aria-label="Move photograph down" className="rounded border border-border p-1 disabled:opacity-40"><ChevronDown size={12} /></button>
                    <button type="button" onClick={() => setCoverPhoto(p.documentId)} aria-label="Set as cover photograph" className={`rounded border border-border p-1 hover:bg-muted ${p.isCover ? 'text-amber-600' : 'text-muted-foreground'}`}><Star size={12} /></button>
                    <button type="button" onClick={() => setPhotos((prev) => prev.filter((x) => x.documentId !== p.documentId))} aria-label="Remove photograph" className="rounded border border-destructive/30 p-1 text-destructive hover:bg-destructive/10"><Trash2 size={12} /></button>
                  </div>
                </div>
              )
            })}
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
          <div className="border-t border-border pt-2 flex flex-wrap items-center gap-3">
            <div>
              <span className="text-muted-foreground">Primary Certificate:</span>{' '}
              <strong className={certDoc ? 'text-emerald-700 dark:text-emerald-300' : 'text-destructive'}>
                {certDoc ? certDoc.originalFilename : 'Required before submitting'}
              </strong>
            </div>
            {certDoc && certUrl && certIsImg && (
              <img src={certUrl} alt="Certificate thumbnail" className="h-12 w-auto rounded border border-border object-contain" />
            )}
          </div>
          {photos.length > 0 && (
            <div className="flex flex-wrap gap-2 border-t border-border pt-2">
              {photos.map((p) => (
                <img
                  key={p.documentId}
                  src={inlineDocUrl(p.pathname)}
                  alt={p.caption || p.originalFilename}
                  className={`size-12 rounded border object-cover ${p.isCover ? 'border-amber-500 ring-1 ring-amber-500' : 'border-border'}`}
                />
              ))}
            </div>
          )}
          <p className="text-[11px] text-muted-foreground">
            Submitting sends this achievement to your institution&apos;s Verification Center. Event photographs remain private by default.
          </p>
        </div>
      )}

      {/* Footer Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <div className="flex gap-2">
          <button type="button" disabled={step === 1 || isBusy} onClick={() => setStep((s) => Math.max(1, s - 1) as 1 | 2 | 3 | 4)} className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-border bg-background px-3 text-xs disabled:opacity-40">
            <ArrowLeft size={13} /> Back
          </button>
          <button type="button" disabled={isBusy} onClick={() => void saveDraft()} className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-border bg-background px-3 text-xs font-medium hover:bg-muted disabled:opacity-50">
            <Save size={13} /> {saving ? 'Saving…' : 'Save Draft'}
          </button>
        </div>
        {step < 4 ? (
          <button type="button" disabled={isBusy} onClick={() => setStep((s) => Math.min(4, s + 1) as 1 | 2 | 3 | 4)} className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:opacity-50">
            Next <ArrowRight size={13} />
          </button>
        ) : (
          <button type="button" disabled={isBusy || !certDoc} onClick={() => void handleSubmit()} className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:opacity-50">
            <CheckCircle2 size={13} /> {submitting ? 'Submitting…' : 'Submit for Verification'}
          </button>
        )}
      </div>

      {/* Fullscreen preview modal */}
      {fullscreenUrl && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4" role="dialog" aria-modal="true" aria-label={fullscreenUrl.title}>
          <div className="relative flex max-h-[92vh] w-full max-w-4xl flex-col rounded-2xl bg-popover p-3 shadow-2xl">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-border">
              <span className="truncate text-xs font-semibold">{fullscreenUrl.title}</span>
              <button type="button" onClick={() => setFullscreenUrl(null)} aria-label="Close fullscreen preview" className="rounded-lg p-1 hover:bg-muted">
                <X size={16} />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-3 flex items-center justify-center">
              {fullscreenUrl.isPdf ? (
                <iframe src={fullscreenUrl.url} title={fullscreenUrl.title} className="h-[75vh] w-full rounded bg-background" />
              ) : (
                <img src={fullscreenUrl.url} alt={fullscreenUrl.title} className="max-h-[75vh] w-auto object-contain rounded" />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
