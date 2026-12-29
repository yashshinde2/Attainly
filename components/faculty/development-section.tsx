'use client'

import { useActionState, useCallback, useEffect, useRef, useState } from 'react'
import { Edit3, Plus, Share2 } from 'lucide-react'
import { RecordShareDialog } from '@/components/shared/record-share-dialog'
import { ExtractionProgress } from '@/components/document-extraction/extraction-progress'
import {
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
import type { FacultyDevelopmentExtractionOutput } from '@/lib/document-extraction/extractors/faculty'
import { ocrWorkerManager } from '@/lib/document-extraction/worker-manager'
import type { PublicVerificationRecordType } from '@/lib/public-verification/contracts'
import {
  addFacultyCertification,
  addFacultyFdpAction,
  deleteFacultyCertification,
  deleteFacultyFdpAction,
  updateFacultyCertification,
  updateFacultyFdpAction,
  type FacultyActionState,
} from '@/app/actions/faculty'
import type { FacultyCertification, FacultyDevelopmentProgram } from '@/generated/prisma/client'
import {
  FACULTY_FDP_MODE_OPTIONS,
  FACULTY_FDP_PROGRAM_TYPE_OPTIONS,
} from '@/lib/classifications/catalog'
import { SmartSelect } from '@/components/ui/smart-select'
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
} from '@/components/student/shared-ui'

const initialState: FacultyActionState = { status: 'idle', message: '' }

export function FacultyDevelopmentSection({
  fdps,
  certifications,
}: {
  fdps: FacultyDevelopmentProgram[]
  certifications: FacultyCertification[]
}) {
  const [fdpAddState, fdpAddAction, fdpAddPending] = useActionState(addFacultyFdpAction, initialState)
  const [fdpEditState, fdpEditAction, fdpEditPending] = useActionState(updateFacultyFdpAction, initialState)
  const [fdpDelState, fdpDelAction] = useActionState(deleteFacultyFdpAction, initialState)
  const [editingFdpId, setEditingFdpId] = useState<string | null>(null)

  const [certAddState, certAddAction, certAddPending] = useActionState(addFacultyCertification, initialState)
  const [certEditState, certEditAction, certEditPending] = useActionState(updateFacultyCertification, initialState)
  const [certDelState, certDelAction] = useActionState(deleteFacultyCertification, initialState)
  const [editingCertId, setEditingCertId] = useState<string | null>(null)
  const [sharing, setSharing] = useState<{
    recordType: PublicVerificationRecordType
    recordId: string
    recordTitle: string
    verificationStatus: string
  } | null>(null)
  const [selectedProgramType, setSelectedProgramType] = useState<string>('FDP')
  const [fdpTitle, setFdpTitle] = useState('')
  const [fdpOrganizer, setFdpOrganizer] = useState('')
  const [fdpMode, setFdpMode] = useState('ONLINE')
  const [fdpDays, setFdpDays] = useState('')
  const [fdpStart, setFdpStart] = useState('')
  const [fdpEnd, setFdpEnd] = useState('')

  const [fdpFile, setFdpFile] = useState<File | null>(null)
  const [fdpLang, setFdpLang] = useState<ExtractionLanguageMode>('eng')
  const [fdpStage, setFdpStage] = useState<ExtractionStage>('idle')
  const [fdpProgress, setFdpProgress] = useState<ExtractionProgressEvent | null>(null)
  const [fdpOcrErr, setFdpOcrErr] = useState<string | null>(null)
  const [fdpOcrOut, setFdpOcrOut] = useState<FacultyDevelopmentExtractionOutput | null>(null)
  const [fdpOrigins, setFdpOrigins] = useState<Record<string, FieldOrigin>>({})
  const [fdpDismissed, setFdpDismissed] = useState<Record<string, boolean>>({})
  const fdpRunIdRef = useRef(0)

  const [fcName, setFcName] = useState('')
  const [fcIssuer, setFcIssuer] = useState('')
  const [fcIssuedAt, setFcIssuedAt] = useState('')
  const [fcFile, setFcFile] = useState<File | null>(null)
  const [fcLang, setFcLang] = useState<ExtractionLanguageMode>('eng')
  const [fcStage, setFcStage] = useState<ExtractionStage>('idle')
  const [fcProgress, setFcProgress] = useState<ExtractionProgressEvent | null>(null)
  const [fcOcrErr, setFcOcrErr] = useState<string | null>(null)
  const [fcOcrOut, setFcOcrOut] = useState<CertificationExtractionOutput | null>(null)
  const [fcOrigins, setFcOrigins] = useState<Record<string, FieldOrigin>>({})
  const [fcDismissed, setFcDismissed] = useState<Record<string, boolean>>({})
  const fcRunIdRef = useRef(0)

  useEffect(() => {
    return () => {
      fdpRunIdRef.current += 1
      fcRunIdRef.current += 1
      ocrWorkerManager.cancelActive()
    }
  }, [])

  useEffect(() => {
    if (fdpAddState.status === 'success') {
      setFdpTitle('')
      setFdpOrganizer('')
      setFdpDays('')
      setFdpStart('')
      setFdpEnd('')
      setFdpFile(null)
      setFdpOcrOut(null)
      setFdpStage('idle')
      setFdpProgress(null)
      setFdpOcrErr(null)
      setFdpOrigins({})
      setFdpDismissed({})
    }
  }, [fdpAddState])

  useEffect(() => {
    if (certAddState.status === 'success') {
      setFcName('')
      setFcIssuer('')
      setFcIssuedAt('')
      setFcFile(null)
      setFcOcrOut(null)
      setFcStage('idle')
      setFcProgress(null)
      setFcOcrErr(null)
      setFcOrigins({})
      setFcDismissed({})
    }
  }, [certAddState])

  const runFdpOcr = useCallback(async (file: File, lang: ExtractionLanguageMode, enhanceScan = false) => {
    const runId = ++fdpRunIdRef.current
    setFdpOcrErr(null)
    setFdpOcrOut(null)
    setFdpDismissed({})
    setFdpStage('preparing')
    setFdpProgress({ stage: 'preparing', message: enhanceScan ? 'Enhancing scan contrast…' : 'Preparing certificate…' })
    try {
      const { extractFacultyDevelopmentFromFile } = await import('@/lib/document-extraction/document-processor')
      const out = await extractFacultyDevelopmentFromFile({
        file,
        language: lang,
        enhanceScan,
        onProgress: (ev) => {
          if (fdpRunIdRef.current !== runId) return
          setFdpStage(ev.stage)
          setFdpProgress(ev)
        },
      })
      if (fdpRunIdRef.current !== runId) return
      setFdpOcrOut(out)
      const f = out.fields
      let filled = 0
      const nextOrigins: Record<string, FieldOrigin> = { ...fdpOrigins }
      if (f.programType?.value && !nextOrigins.programType) {
        setSelectedProgramType(f.programType.value)
        nextOrigins.programType = 'auto-extracted'
        filled += 1
      }
      if (f.title?.value && !fdpTitle.trim()) {
        setFdpTitle(f.title.value)
        nextOrigins.title = 'auto-extracted'
        filled += 1
      }
      if (f.organizer?.value && !fdpOrganizer.trim()) {
        setFdpOrganizer(f.organizer.value)
        nextOrigins.organizer = 'auto-extracted'
        filled += 1
      }
      if (f.mode?.value && !nextOrigins.mode) {
        setFdpMode(f.mode.value)
        nextOrigins.mode = 'auto-extracted'
        filled += 1
      }
      if (f.durationDays?.value && !fdpDays.trim()) {
        setFdpDays(String(f.durationDays.value))
        nextOrigins.durationDays = 'auto-extracted'
        filled += 1
      }
      if (f.startDate?.value && !fdpStart) {
        setFdpStart(f.startDate.value)
        nextOrigins.startDate = 'auto-extracted'
        filled += 1
      }
      if (f.endDate?.value && !fdpEnd) {
        setFdpEnd(f.endDate.value)
        nextOrigins.endDate = 'auto-extracted'
        filled += 1
      }
      setFdpOrigins(nextOrigins)
      setFdpStage('ready')
      setFdpProgress({
        stage: 'ready',
        ratio: 1,
        message: filled > 0
          ? `${filled} field${filled === 1 ? '' : 's'} filled automatically — review suggestions below`
          : 'Ready for review — confirm suggestions or enter manually',
      })
    } catch (err) {
      if (fdpRunIdRef.current !== runId) return
      if (err instanceof ExtractionCancelledError) {
        setFdpStage('cancelled')
        setFdpProgress({ stage: 'cancelled', message: 'Reading cancelled' })
        return
      }
      setFdpStage('error')
      setFdpProgress({ stage: 'error', message: 'Unable to read certificate' })
      setFdpOcrErr(err instanceof Error ? err.message : 'Unable to read certificate.')
    }
  }, [fdpEnd, fdpOrganizer, fdpOrigins, fdpStart, fdpTitle])

  const runFcOcr = useCallback(async (file: File, lang: ExtractionLanguageMode, enhanceScan = false) => {
    const runId = ++fcRunIdRef.current
    setFcOcrErr(null)
    setFcOcrOut(null)
    setFcDismissed({})
    setFcStage('preparing')
    setFcProgress({ stage: 'preparing', message: enhanceScan ? 'Enhancing scan contrast…' : 'Preparing certificate…' })
    try {
      const { extractCertificationFromFile } = await import('@/lib/document-extraction/document-processor')
      const out = await extractCertificationFromFile({
        file,
        language: lang,
        enhanceScan,
        onProgress: (ev) => {
          if (fcRunIdRef.current !== runId) return
          setFcStage(ev.stage)
          setFcProgress(ev)
        },
      })
      if (fcRunIdRef.current !== runId) return
      setFcOcrOut(out)
      const f = out.fields
      let filled = 0
      const nextOrigins: Record<string, FieldOrigin> = { ...fcOrigins }
      if (f.name?.value && !fcName.trim()) {
        setFcName(f.name.value)
        nextOrigins.name = 'auto-extracted'
        filled += 1
      }
      if (f.issuer?.value && !fcIssuer.trim()) {
        setFcIssuer(f.issuer.value)
        nextOrigins.issuer = 'auto-extracted'
        filled += 1
      }
      if (f.issuedAt?.value && !fcIssuedAt) {
        setFcIssuedAt(f.issuedAt.value)
        nextOrigins.issuedAt = 'auto-extracted'
        filled += 1
      }
      setFcOrigins(nextOrigins)
      setFcStage('ready')
      setFcProgress({
        stage: 'ready',
        ratio: 1,
        message: filled > 0
          ? `${filled} field${filled === 1 ? '' : 's'} filled automatically — review suggestions below`
          : 'Ready for review — confirm suggestions or enter manually',
      })
    } catch (err) {
      if (fcRunIdRef.current !== runId) return
      if (err instanceof ExtractionCancelledError) {
        setFcStage('cancelled')
        setFcProgress({ stage: 'cancelled', message: 'Reading cancelled' })
        return
      }
      setFcStage('error')
      setFcProgress({ stage: 'error', message: 'Unable to read certificate' })
      setFcOcrErr(err instanceof Error ? err.message : 'Unable to read certificate.')
    }
  }, [fcIssuedAt, fcIssuer, fcName, fcOrigins])

  return (
    <div className="mt-6 flex flex-col gap-6">
      {/* FDPs / STTPs / Workshops / Seminars / Conferences */}
      <section className="rounded-[20px] border border-[var(--stroke)] bg-[var(--surface)] p-5 shadow-[0_3px_6px_rgba(19,34,73,0.03)] sm:p-7">
        <StudentSectionHeader
          title="FDPs, STTPs, Workshops &amp; Conferences"
          description="Log faculty development programs, short-term training, workshops, seminars, and conferences."
          badge={`${fdps.length} Programs`}
        />

        <form action={fdpAddAction} className="mb-6 grid gap-4 rounded-xl border border-border bg-muted/20 p-4 sm:grid-cols-3">
          <div className="sm:col-span-3 space-y-2">
            <SingleDocumentUploadField
              id="fdp-doc"
              name="documentUrl"
              label="Completion Certificate"
              onFileSelected={(file) => { setFdpFile(file); void runFdpOcr(file, fdpLang) }}
              onFileCleared={() => {
                fdpRunIdRef.current += 1
                ocrWorkerManager.cancelActive()
                setFdpFile(null)
                setFdpOcrOut(null)
                setFdpStage('idle')
                setFdpProgress(null)
                setFdpOcrErr(null)
              }}
            />
            <ExtractionProgress
              stage={fdpStage}
              progress={fdpProgress}
              language={fdpLang}
              errorMessage={fdpOcrErr}
              fileName={fdpFile?.name}
              durationMs={fdpOcrOut?.processingMs}
              canImproveScan={Boolean(fdpFile)}
              onLanguageChange={(next) => { setFdpLang(next); if (fdpFile) void runFdpOcr(fdpFile, next) }}
              onCancel={() => { fdpRunIdRef.current += 1; ocrWorkerManager.cancelActive(); setFdpStage('cancelled') }}
              onRetry={() => { if (fdpFile) void runFdpOcr(fdpFile, fdpLang) }}
              onImproveScan={() => { if (fdpFile) void runFdpOcr(fdpFile, fdpLang, true) }}
              onEnterManually={() => setFdpStage('idle')}
            />
          </div>
          <div>
            <div className="mb-1 flex items-center justify-between gap-1">
              <label htmlFor="fdp-type" className={studentLabelClass + ' mb-0'}>Program Type</label>
              <FieldOriginPill origin={fdpOrigins.programType ?? 'empty'} needsReview={Boolean(fdpOcrOut?.fields.programType?.state === 'needs-review' && !fdpDismissed.programType)} />
            </div>
            <SmartSelect
              id="fdp-type"
              name="programType"
              ariaLabel="Program Type"
              value={selectedProgramType}
              onChange={(next) => {
                if (next) {
                  setSelectedProgramType(next)
                  setFdpOrigins((p) => ({ ...p, programType: 'manual-corrected' }))
                }
              }}
              options={FACULTY_FDP_PROGRAM_TYPE_OPTIONS}
              placeholder="Select program type…"
              searchPlaceholder="Search program type (e.g. FDP, STTP)…"
              recentScopeKey="faculty:fdp-program-type"
            />
            <InlineFieldSuggestion
              autoFillDirect
              candidate={fdpOcrOut?.fields.programType}
              displayValue={fdpOcrOut?.fields.programType?.value ?? ''}
              dismissed={Boolean(fdpDismissed.programType)}
              onAccept={(v) => { setSelectedProgramType(v); setFdpOrigins((p) => ({ ...p, programType: 'accepted-suggestion' })); setFdpDismissed((p) => ({ ...p, programType: true })) }}
              onDismiss={() => setFdpDismissed((p) => ({ ...p, programType: true }))}
            />
          </div>
          <div className="sm:col-span-2">
            <div className="mb-1 flex items-center justify-between gap-1">
              <label htmlFor="fdp-title" className={studentLabelClass + ' mb-0'}>Title</label>
              <FieldOriginPill origin={fdpOrigins.title ?? 'empty'} needsReview={Boolean(fdpOcrOut?.fields.title?.state === 'needs-review' && !fdpDismissed.title)} />
            </div>
            <input id="fdp-title" name="title" required value={fdpTitle} onChange={(e) => { setFdpTitle(e.target.value); setFdpOrigins((p) => ({ ...p, title: e.target.value.trim() ? 'manual-corrected' : 'empty' })) }} className={studentFieldClass} placeholder="AI & Pedagogy in Higher Education" />
            <InlineFieldSuggestion
              autoFillDirect
              candidate={fdpOcrOut?.fields.title}
              displayValue={fdpOcrOut?.fields.title?.value ?? ''}
              dismissed={Boolean(fdpDismissed.title)}
              onAccept={(v) => { setFdpTitle(v); setFdpOrigins((p) => ({ ...p, title: 'accepted-suggestion' })); setFdpDismissed((p) => ({ ...p, title: true })) }}
              onDismiss={() => setFdpDismissed((p) => ({ ...p, title: true }))}
            />
          </div>
          <div>
            <div className="mb-1 flex items-center justify-between gap-1">
              <label htmlFor="fdp-org" className={studentLabelClass + ' mb-0'}>Organizer</label>
              <FieldOriginPill origin={fdpOrigins.organizer ?? 'empty'} needsReview={Boolean(fdpOcrOut?.fields.organizer?.state === 'needs-review' && !fdpDismissed.organizer)} />
            </div>
            <input id="fdp-org" name="organizer" required value={fdpOrganizer} onChange={(e) => { setFdpOrganizer(e.target.value); setFdpOrigins((p) => ({ ...p, organizer: e.target.value.trim() ? 'manual-corrected' : 'empty' })) }} className={studentFieldClass} placeholder="AICTE / IIT Bombay" />
            <InlineFieldSuggestion
              autoFillDirect
              candidate={fdpOcrOut?.fields.organizer}
              displayValue={fdpOcrOut?.fields.organizer?.value ?? ''}
              dismissed={Boolean(fdpDismissed.organizer)}
              onAccept={(v) => { setFdpOrganizer(v); setFdpOrigins((p) => ({ ...p, organizer: 'accepted-suggestion' })); setFdpDismissed((p) => ({ ...p, organizer: true })) }}
              onDismiss={() => setFdpDismissed((p) => ({ ...p, organizer: true }))}
            />
            {fdpOcrOut?.fields.sponsor?.value && (
              <p className="mt-1 text-[10px] text-muted-foreground">
                Detected sponsor/approving body: <strong>{fdpOcrOut.fields.sponsor.value}</strong>
              </p>
            )}
          </div>
          <div>
            <div className="mb-1 flex items-center justify-between gap-1">
              <label htmlFor="fdp-mode" className={studentLabelClass + ' mb-0'}>Mode</label>
              <FieldOriginPill origin={fdpOrigins.mode ?? 'empty'} needsReview={Boolean(fdpOcrOut?.fields.mode?.state === 'needs-review' && !fdpDismissed.mode)} />
            </div>
            <select id="fdp-mode" name="mode" value={fdpMode} onChange={(e) => { setFdpMode(e.target.value); setFdpOrigins((p) => ({ ...p, mode: 'manual-corrected' })) }} className={studentFieldClass}>
              {FACULTY_FDP_MODE_OPTIONS.map((opt) => (
                <option key={opt.code} value={opt.businessValue}>{opt.label}</option>
              ))}
            </select>
            <InlineFieldSuggestion
              autoFillDirect
              candidate={fdpOcrOut?.fields.mode}
              displayValue={fdpOcrOut?.fields.mode?.value ?? ''}
              dismissed={Boolean(fdpDismissed.mode)}
              onAccept={(v) => { setFdpMode(v); setFdpOrigins((p) => ({ ...p, mode: 'accepted-suggestion' })); setFdpDismissed((p) => ({ ...p, mode: true })) }}
              onDismiss={() => setFdpDismissed((p) => ({ ...p, mode: true }))}
            />
          </div>
          <div>
            <div className="mb-1 flex items-center justify-between gap-1">
              <label htmlFor="fdp-days" className={studentLabelClass + ' mb-0'}>Duration (Days)</label>
              <FieldOriginPill origin={fdpOrigins.durationDays ?? 'empty'} needsReview={Boolean(fdpOcrOut?.fields.durationDays?.state === 'needs-review' && !fdpDismissed.durationDays)} />
            </div>
            <input id="fdp-days" name="durationDays" type="number" min={1} max={365} value={fdpDays} onChange={(e) => { setFdpDays(e.target.value); setFdpOrigins((p) => ({ ...p, durationDays: e.target.value ? 'manual-corrected' : 'empty' })) }} className={studentFieldClass} placeholder="5" />
            <InlineFieldSuggestion
              autoFillDirect
              candidate={fdpOcrOut?.fields.durationDays ? { ...fdpOcrOut.fields.durationDays, value: String(fdpOcrOut.fields.durationDays.value) } : undefined}
              displayValue={fdpOcrOut?.fields.durationDays ? String(fdpOcrOut.fields.durationDays.value) : ''}
              dismissed={Boolean(fdpDismissed.durationDays)}
              onAccept={(v) => { setFdpDays(v); setFdpOrigins((p) => ({ ...p, durationDays: 'accepted-suggestion' })); setFdpDismissed((p) => ({ ...p, durationDays: true })) }}
              onDismiss={() => setFdpDismissed((p) => ({ ...p, durationDays: true }))}
            />
          </div>
          <div>
            <div className="mb-1 flex items-center justify-between gap-1">
              <label htmlFor="fdp-start" className={studentLabelClass + ' mb-0'}>Start Date</label>
              <FieldOriginPill origin={fdpOrigins.startDate ?? 'empty'} needsReview={Boolean(fdpOcrOut?.fields.startDate?.state === 'needs-review' && !fdpDismissed.startDate)} />
            </div>
            <input id="fdp-start" name="startDate" type="date" required value={fdpStart} onChange={(e) => { setFdpStart(e.target.value); setFdpOrigins((p) => ({ ...p, startDate: e.target.value ? 'manual-corrected' : 'empty' })) }} className={studentFieldClass} />
            <InlineFieldSuggestion
              autoFillDirect
              candidate={fdpOcrOut?.fields.startDate}
              displayValue={fdpOcrOut?.fields.startDate?.value ?? ''}
              dismissed={Boolean(fdpDismissed.startDate)}
              onAccept={(v) => { setFdpStart(v); setFdpOrigins((p) => ({ ...p, startDate: 'accepted-suggestion' })); setFdpDismissed((p) => ({ ...p, startDate: true })) }}
              onDismiss={() => setFdpDismissed((p) => ({ ...p, startDate: true }))}
            />
          </div>
          <div>
            <div className="mb-1 flex items-center justify-between gap-1">
              <label htmlFor="fdp-end" className={studentLabelClass + ' mb-0'}>End Date</label>
              <FieldOriginPill origin={fdpOrigins.endDate ?? 'empty'} needsReview={Boolean(fdpOcrOut?.fields.endDate?.state === 'needs-review' && !fdpDismissed.endDate)} />
            </div>
            <input id="fdp-end" name="endDate" type="date" required value={fdpEnd} onChange={(e) => { setFdpEnd(e.target.value); setFdpOrigins((p) => ({ ...p, endDate: e.target.value ? 'manual-corrected' : 'empty' })) }} className={studentFieldClass} />
            <InlineFieldSuggestion
              autoFillDirect
              candidate={fdpOcrOut?.fields.endDate}
              displayValue={fdpOcrOut?.fields.endDate?.value ?? ''}
              dismissed={Boolean(fdpDismissed.endDate)}
              onAccept={(v) => { setFdpEnd(v); setFdpOrigins((p) => ({ ...p, endDate: 'accepted-suggestion' })); setFdpDismissed((p) => ({ ...p, endDate: true })) }}
              onDismiss={() => setFdpDismissed((p) => ({ ...p, endDate: true }))}
            />
          </div>
          <div>
            <label htmlFor="fdp-crit" className={studentLabelClass}>Accreditation Criterion</label>
            <select id="fdp-crit" name="criterionCode" className={studentFieldClass}>
              <option value="">None</option>
              {ACCREDITATION_CRITERIA.map((c) => (
                <option key={c.code} value={c.code}>{c.label}</option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-3 flex items-center gap-3">
            <button type="submit" disabled={fdpAddPending} className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-60">
              <Plus size={14} /> {fdpAddPending ? 'Saving…' : 'Add Program'}
            </button>
            <ActionMessage state={fdpAddState} />
            <ActionMessage state={fdpDelState} />
          </div>
        </form>

        <div className="divide-y divide-border">
          {fdps.map((f) =>
            editingFdpId === f.id ? (
              <form key={f.id} action={fdpEditAction} className="grid gap-3 py-4 sm:grid-cols-3">
                <input type="hidden" name="id" value={f.id} />
                <select name="programType" defaultValue={f.programType} className={studentFieldClass}>
                  <option value="FDP">FDP</option>
                  <option value="STTP">STTP</option>
                  <option value="WORKSHOP">Workshop</option>
                  <option value="SEMINAR">Seminar</option>
                  <option value="CONFERENCE">Conference</option>
                  <option value="TRAINING">Training</option>
                </select>
                <input name="title" defaultValue={f.title} required className={studentFieldClass} />
                <input name="organizer" defaultValue={f.organizer} required className={studentFieldClass} />
                <select name="mode" defaultValue={f.mode} className={studentFieldClass}>
                  <option value="ONLINE">Online</option>
                  <option value="OFFLINE">Offline</option>
                  <option value="HYBRID">Hybrid</option>
                </select>
                <input name="startDate" type="date" defaultValue={new Date(f.startDate).toISOString().slice(0, 10)} required className={studentFieldClass} />
                <input name="endDate" type="date" defaultValue={new Date(f.endDate).toISOString().slice(0, 10)} required className={studentFieldClass} />
                <div className="sm:col-span-3">
                  <SingleDocumentUploadField id={`edit-fdp-${f.id}`} name="documentUrl" defaultValue={f.documentUrl ?? ''} />
                </div>
                <div className="sm:col-span-3 flex gap-2">
                  <button type="submit" disabled={fdpEditPending} className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white">Save</button>
                  <button type="button" onClick={() => setEditingFdpId(null)} className="rounded-lg border border-border px-3 py-1.5 text-xs">Cancel</button>
                  <ActionMessage state={fdpEditState} />
                </div>
              </form>
            ) : (
              <div key={f.id} className="flex flex-wrap items-start justify-between gap-3 py-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-semibold">{f.programType}</span>
                    <h3 className="text-sm font-semibold text-foreground">{f.title}</h3>
                    <VerificationBadge status={f.verificationStatus} verifiedAt={f.verifiedAt} rejectionReason={f.rejectionReason} />
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {f.organizer} &bull; {f.mode} &bull; {new Date(f.startDate).toLocaleDateString('en-GB', { timeZone: 'UTC' })} – {new Date(f.endDate).toLocaleDateString('en-GB', { timeZone: 'UTC' })}
                  </p>
                  <div className="mt-2">
                    <DocumentPreviewLink fileUrl={f.documentUrl} />
                  </div>
                  <ReviewerFeedbackBanner status={f.verificationStatus} rejectionReason={f.rejectionReason} />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={f.verificationStatus !== 'VERIFIED'}
                    title={f.verificationStatus !== 'VERIFIED' ? 'Only verified FDPs can be shared publicly.' : 'Share verified FDP'}
                    onClick={() => {
                      if (f.verificationStatus === 'VERIFIED') {
                        setSharing({ recordType: 'FACULTY_FDP', recordId: f.id, recordTitle: f.title, verificationStatus: f.verificationStatus })
                      }
                    }}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium ${
                      f.verificationStatus === 'VERIFIED'
                        ? 'bg-[#132249]/10 text-[#132249] hover:bg-[#132249]/15 dark:bg-slate-800 dark:text-slate-100'
                        : 'cursor-not-allowed border border-border text-muted-foreground opacity-50'
                    }`}
                  >
                    <Share2 size={12} aria-hidden="true" /> Share
                  </button>
                  <button type="button" onClick={() => setEditingFdpId(f.id)} className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-500/10">
                    <Edit3 size={12} /> Edit
                  </button>
                  <ConfirmDeleteForm id={f.id} action={fdpDelAction} itemLabel={f.title} />
                </div>
              </div>
            ),
          )}
        </div>
      </section>

      {/* Certifications */}
      <section className="rounded-[20px] border border-[var(--stroke)] bg-[var(--surface)] p-5 shadow-[0_3px_6px_rgba(19,34,73,0.03)] sm:p-7">
        <StudentSectionHeader
          title="Professional Certifications"
          description="Log MOOCs, industry credentials, and specialized teaching certifications."
          badge={`${certifications.length} Certifications`}
        />

        <form action={certAddAction} className="mb-6 grid gap-4 rounded-xl border border-border bg-muted/20 p-4 sm:grid-cols-2">
          <div className="sm:col-span-2 space-y-2">
            <SingleDocumentUploadField
              id="fc-file"
              name="fileUrl"
              onFileSelected={(file) => { setFcFile(file); void runFcOcr(file, fcLang) }}
              onFileCleared={() => {
                fcRunIdRef.current += 1
                ocrWorkerManager.cancelActive()
                setFcFile(null)
                setFcOcrOut(null)
                setFcStage('idle')
                setFcProgress(null)
                setFcOcrErr(null)
              }}
            />
            <ExtractionProgress
              stage={fcStage}
              progress={fcProgress}
              language={fcLang}
              errorMessage={fcOcrErr}
              fileName={fcFile?.name}
              durationMs={fcOcrOut?.processingMs}
              canImproveScan={Boolean(fcFile)}
              onLanguageChange={(next) => { setFcLang(next); if (fcFile) void runFcOcr(fcFile, next) }}
              onCancel={() => { fcRunIdRef.current += 1; ocrWorkerManager.cancelActive(); setFcStage('cancelled') }}
              onRetry={() => { if (fcFile) void runFcOcr(fcFile, fcLang) }}
              onImproveScan={() => { if (fcFile) void runFcOcr(fcFile, fcLang, true) }}
              onEnterManually={() => setFcStage('idle')}
            />
          </div>
          <div>
            <div className="mb-1 flex items-center justify-between gap-1">
              <label htmlFor="fc-name" className={studentLabelClass + ' mb-0'}>Certificate Name</label>
              <FieldOriginPill origin={fcOrigins.name ?? 'empty'} needsReview={Boolean(fcOcrOut?.fields.name?.state === 'needs-review' && !fcDismissed.name)} />
            </div>
            <input id="fc-name" name="name" required value={fcName} onChange={(e) => { setFcName(e.target.value); setFcOrigins((p) => ({ ...p, name: e.target.value.trim() ? 'manual-corrected' : 'empty' })) }} className={studentFieldClass} />
            <InlineFieldSuggestion
              autoFillDirect
              candidate={fcOcrOut?.fields.name}
              displayValue={fcOcrOut?.fields.name?.value ?? ''}
              dismissed={Boolean(fcDismissed.name)}
              onAccept={(v) => { setFcName(v); setFcOrigins((p) => ({ ...p, name: 'accepted-suggestion' })); setFcDismissed((p) => ({ ...p, name: true })) }}
              onDismiss={() => setFcDismissed((p) => ({ ...p, name: true }))}
            />
          </div>
          <div>
            <div className="mb-1 flex items-center justify-between gap-1">
              <label htmlFor="fc-issuer" className={studentLabelClass + ' mb-0'}>Issuing Body</label>
              <FieldOriginPill origin={fcOrigins.issuer ?? 'empty'} needsReview={Boolean(fcOcrOut?.fields.issuer?.state === 'needs-review' && !fcDismissed.issuer)} />
            </div>
            <input id="fc-issuer" name="issuer" value={fcIssuer} onChange={(e) => { setFcIssuer(e.target.value); setFcOrigins((p) => ({ ...p, issuer: e.target.value.trim() ? 'manual-corrected' : 'empty' })) }} className={studentFieldClass} />
            <InlineFieldSuggestion
              autoFillDirect
              candidate={fcOcrOut?.fields.issuer}
              displayValue={fcOcrOut?.fields.issuer?.value ?? ''}
              dismissed={Boolean(fcDismissed.issuer)}
              onAccept={(v) => { setFcIssuer(v); setFcOrigins((p) => ({ ...p, issuer: 'accepted-suggestion' })); setFcDismissed((p) => ({ ...p, issuer: true })) }}
              onDismiss={() => setFcDismissed((p) => ({ ...p, issuer: true }))}
            />
          </div>
          <div>
            <div className="mb-1 flex items-center justify-between gap-1">
              <label htmlFor="fc-date" className={studentLabelClass + ' mb-0'}>Issue Date</label>
              <FieldOriginPill origin={fcOrigins.issuedAt ?? 'empty'} needsReview={Boolean(fcOcrOut?.fields.issuedAt?.state === 'needs-review' && !fcDismissed.issuedAt)} />
            </div>
            <input id="fc-date" name="issuedAt" type="date" value={fcIssuedAt} onChange={(e) => { setFcIssuedAt(e.target.value); setFcOrigins((p) => ({ ...p, issuedAt: e.target.value ? 'manual-corrected' : 'empty' })) }} className={studentFieldClass} />
            <InlineFieldSuggestion
              autoFillDirect
              candidate={fcOcrOut?.fields.issuedAt}
              displayValue={fcOcrOut?.fields.issuedAt?.value ?? ''}
              dismissed={Boolean(fcDismissed.issuedAt)}
              onAccept={(v) => { setFcIssuedAt(v); setFcOrigins((p) => ({ ...p, issuedAt: 'accepted-suggestion' })); setFcDismissed((p) => ({ ...p, issuedAt: true })) }}
              onDismiss={() => setFcDismissed((p) => ({ ...p, issuedAt: true }))}
            />
          </div>
          <div>
            <label htmlFor="fc-crit" className={studentLabelClass}>Accreditation Criterion</label>
            <select id="fc-crit" name="criterionCode" className={studentFieldClass}>
              <option value="">None</option>
              {ACCREDITATION_CRITERIA.map((c) => (
                <option key={c.code} value={c.code}>{c.label}</option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2 flex items-center gap-3">
            <button type="submit" disabled={certAddPending} className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-60">
              <Plus size={14} /> {certAddPending ? 'Saving…' : 'Add Certification'}
            </button>
            <ActionMessage state={certAddState} />
            <ActionMessage state={certDelState} />
          </div>
        </form>

        <div className="divide-y divide-border">
          {certifications.map((c) =>
            editingCertId === c.id ? (
              <form key={c.id} action={certEditAction} className="grid gap-3 py-4 sm:grid-cols-2">
                <input type="hidden" name="id" value={c.id} />
                <input name="name" defaultValue={c.name} required className={studentFieldClass} />
                <input name="issuer" defaultValue={c.issuer ?? ''} placeholder="Issuer" className={studentFieldClass} />
                <input name="issuedAt" type="date" defaultValue={c.issuedAt ? new Date(c.issuedAt).toISOString().slice(0, 10) : ''} className={studentFieldClass} />
                <div className="sm:col-span-2">
                  <SingleDocumentUploadField id={`edit-fc-${c.id}`} name="fileUrl" defaultValue={c.fileUrl ?? ''} />
                </div>
                <div className="sm:col-span-2 flex gap-2">
                  <button type="submit" disabled={certEditPending} className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white">Save</button>
                  <button type="button" onClick={() => setEditingCertId(null)} className="rounded-lg border border-border px-3 py-1.5 text-xs">Cancel</button>
                  <ActionMessage state={certEditState} />
                </div>
              </form>
            ) : (
              <div key={c.id} className="flex flex-wrap items-start justify-between gap-3 py-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-foreground">{c.name}</h3>
                    <VerificationBadge status={c.verificationStatus} verifiedAt={c.verifiedAt} rejectionReason={c.rejectionReason} />
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {[c.issuer, c.issuedAt && new Date(c.issuedAt).toLocaleDateString('en-GB', { timeZone: 'UTC' })].filter(Boolean).join(' • ')}
                  </p>
                  <div className="mt-2">
                    <DocumentPreviewLink fileUrl={c.fileUrl} />
                  </div>
                  <ReviewerFeedbackBanner status={c.verificationStatus} rejectionReason={c.rejectionReason} />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={c.verificationStatus !== 'VERIFIED'}
                    title={c.verificationStatus !== 'VERIFIED' ? 'Only verified certifications can be shared publicly.' : 'Share verified certification'}
                    onClick={() => {
                      if (c.verificationStatus === 'VERIFIED') {
                        setSharing({ recordType: 'FACULTY_CERTIFICATION', recordId: c.id, recordTitle: c.name, verificationStatus: c.verificationStatus })
                      }
                    }}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium ${
                      c.verificationStatus === 'VERIFIED'
                        ? 'bg-[#132249]/10 text-[#132249] hover:bg-[#132249]/15 dark:bg-slate-800 dark:text-slate-100'
                        : 'cursor-not-allowed border border-border text-muted-foreground opacity-50'
                    }`}
                  >
                    <Share2 size={12} aria-hidden="true" /> Share
                  </button>
                  <button type="button" onClick={() => setEditingCertId(c.id)} className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-500/10">
                    <Edit3 size={12} /> Edit
                  </button>
                  <ConfirmDeleteForm id={c.id} action={certDelAction} itemLabel={c.name} />
                </div>
              </div>
            ),
          )}
        </div>
      </section>
      {sharing && (
        <RecordShareDialog
          recordType={sharing.recordType}
          recordId={sharing.recordId}
          recordTitle={sharing.recordTitle}
          verificationStatus={sharing.verificationStatus}
          onClose={() => setSharing(null)}
        />
      )}
    </div>
  )
}
