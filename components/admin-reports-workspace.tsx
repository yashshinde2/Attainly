'use client'

import { useMemo, useRef, useState, useTransition } from 'react'
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  Play,
  Save,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react'
import {
  createReportSnapshotAction,
  deleteSavedReportAction,
  listMoreReportSnapshotsAction,
  loadReportSnapshotAction,
  runReportAction,
  saveReportAction,
} from '@/app/actions/reports'
import {
  buildCsvContent,
  type ReportEntityType,
  type ReportFilterValues,
  type ReportTableResult,
} from '@/lib/report-types'
import { REPORT_PRESETS_LIST, REPORT_REGISTRY } from '@/lib/reporting-registry'
import { REPORT_DISCOVERY_GROUPS, REPORT_DISCOVERY_OPTIONS } from '@/lib/classifications/catalog'
import { SmartSelect } from '@/components/ui/smart-select'
import { SmartMultiSelect } from '@/components/ui/smart-multi-select'
import { REPORT_PURPOSE_QUESTIONS } from '@/lib/classifications/purpose-discovery'
import type { ReportSnapshot, SavedReport } from '@/generated/prisma/client'
import type { DepartmentWithCourseCount } from '@/lib/server/repositories/department-repository'

type ReportSnapshotSummary = Omit<ReportSnapshot, 'payload' | 'savedReportId' | 'metricDefinition'> & {
  savedReportId?: string | null
  metricDefinition?: string
  payload?: unknown
}

export function AdminReportsWorkspace({
  departments,
  academicYears,
  initialSavedReports,
  initialSnapshots,
  initialReport,
}: {
  departments: DepartmentWithCourseCount[]
  academicYears: Array<{ id: string; label: string }>
  initialSavedReports: SavedReport[]
  initialSnapshots: ReportSnapshotSummary[]
  initialReport: ReportTableResult | null
}) {
  const [selectedType, setSelectedType] = useState<ReportEntityType>(
    initialReport?.entityType ?? 'ACHIEVEMENTS',
  )
  const [filters, setFilters] = useState<ReportFilterValues>({
    includeUnverified: false,
    verificationStatus: 'VERIFIED',
    page: 1,
    pageSize: 25,
  })
  const [result, setResult] = useState<ReportTableResult | null>(initialReport)
  const [previewFilters, setPreviewFilters] = useState<ReportFilterValues>({})
  const [savedReports, setSavedReports] = useState<SavedReport[]>(initialSavedReports)
  const [snapshots, setSnapshots] = useState<ReportSnapshotSummary[]>(initialSnapshots)
  const [hasMoreSnapshots, setHasMoreSnapshots] = useState(initialSnapshots.length >= 20)
  const [loadingSnapshotId, setLoadingSnapshotId] = useState<string | null>(null)
  const [activeSnapshotId, setActiveSnapshotId] = useState<string | null>(null)
  const snapshotSeqRef = useRef(0)
  const snapshotCacheRef = useRef<Map<string, { filters: ReportFilterValues; payload: ReportTableResult }>>(new Map())
  const [saveName, setSaveName] = useState('')
  const [snapshotName, setSnapshotName] = useState('')
  const [errorMsg, setErrorMsg] = useState('')
  const [statusMsg, setStatusMsg] = useState('')
  const [isPending, startTransition] = useTransition()
  const [isPdfGenerating, setIsPdfGenerating] = useState(false)
  const requestSeqRef = useRef(0)

  const registry = useMemo(() => REPORT_REGISTRY[selectedType], [selectedType])

  const executeReport = (
    entityType: ReportEntityType = selectedType,
    overrideFilters: ReportFilterValues = filters,
  ) => {
    setErrorMsg('')
    setStatusMsg('')
    const seq = ++requestSeqRef.current
    startTransition(async () => {
      const res = await runReportAction({ entityType, filters: overrideFilters })
      // Stale-response guard: ignore responses from superseded report runs.
      if (seq !== requestSeqRef.current) return
      if (res.status === 'success') {
        setActiveSnapshotId(null)
        setPreviewFilters(overrideFilters)
        setResult(res.result)
      } else {
        setErrorMsg(res.message)
      }
    })
  }

  const filtersAreDirty = useMemo(() => {
    if (!result || activeSnapshotId) return false
    const norm = (f: ReportFilterValues) =>
      JSON.stringify({
        academicYearId: f.academicYearId ?? '',
        departmentId: f.departmentId ?? '',
        courseId: f.courseId ?? '',
        batchYear: f.batchYear ?? '',
        semester: f.semester ?? '',
        dateFrom: f.dateFrom ?? '',
        dateTo: f.dateTo ?? '',
        categoryCode: f.categoryCode ?? '',
        eventType: f.eventType ?? '',
        participationLevel: f.participationLevel ?? '',
        result: f.result ?? '',
        verificationStatus: f.verificationStatus ?? '',
        includeUnverified: Boolean(f.includeUnverified),
        threshold: f.threshold ?? '',
      })
    return norm(filters) !== norm(previewFilters)
  }, [result, activeSnapshotId, filters, previewFilters])

  const activeFilterChips = useMemo(() => {
    const source = activeSnapshotId ? previewFilters : filters
    const chips: Array<{ key: string; label: string; remove?: () => void }> = []
    if (source.academicYearIds && source.academicYearIds.length > 0) {
      const labels = source.academicYearIds.map((id) => academicYears.find((a) => a.id === id)?.label ?? 'AY')
      chips.push({
        key: 'academicYearIds',
        label: labels.length === 1 ? labels[0] : `${labels.length} Academic Years`,
        remove: activeSnapshotId ? undefined : () => setFilters((p) => ({ ...p, academicYearIds: undefined, academicYearId: undefined, page: 1 })),
      })
    } else if (source.academicYearId) {
      const ayLabel = academicYears.find((a) => a.id === source.academicYearId)?.label ?? 'Selected AY'
      chips.push({
        key: 'academicYearId',
        label: ayLabel,
        remove: activeSnapshotId ? undefined : () => setFilters((p) => ({ ...p, academicYearId: undefined, academicYearIds: undefined, page: 1 })),
      })
    }
    if (source.departmentIds && source.departmentIds.length > 0) {
      const labels = source.departmentIds.map((id) => departments.find((d) => d.id === id)?.code ?? 'Dept')
      chips.push({
        key: 'departmentIds',
        label: labels.length <= 2 ? labels.join(', ') : `${labels.length} Departments`,
        remove: activeSnapshotId ? undefined : () => setFilters((p) => ({ ...p, departmentIds: undefined, departmentId: undefined, courseId: undefined, page: 1 })),
      })
    } else if (source.departmentId) {
      const deptLabel = departments.find((d) => d.id === source.departmentId)?.code ?? departments.find((d) => d.id === source.departmentId)?.name ?? 'Selected Dept'
      chips.push({
        key: 'departmentId',
        label: deptLabel,
        remove: activeSnapshotId ? undefined : () => setFilters((p) => ({ ...p, departmentId: undefined, departmentIds: undefined, courseId: undefined, page: 1 })),
      })
    }
    if (source.batchYear !== undefined && source.batchYear !== null) {
      chips.push({
        key: 'batchYear',
        label: `${source.batchYear} Batch`,
        remove: activeSnapshotId ? undefined : () => setFilters((p) => ({ ...p, batchYear: undefined, page: 1 })),
      })
    }
    if (source.semester !== undefined && source.semester !== null) {
      chips.push({
        key: 'semester',
        label: `Semester ${source.semester}`,
        remove: activeSnapshotId ? undefined : () => setFilters((p) => ({ ...p, semester: undefined, page: 1 })),
      })
    }
    if (source.dateFrom || source.dateTo) {
      chips.push({
        key: 'dateRange',
        label: `${source.dateFrom || 'Start'} to ${source.dateTo || 'Present'}`,
        remove: activeSnapshotId ? undefined : () => setFilters((p) => ({ ...p, dateFrom: undefined, dateTo: undefined, page: 1 })),
      })
    }
    if (source.categoryCode) {
      chips.push({
        key: 'categoryCode',
        label: `Category: ${source.categoryCode}`,
        remove: activeSnapshotId ? undefined : () => setFilters((p) => ({ ...p, categoryCode: undefined, page: 1 })),
      })
    }
    if (source.participationLevel) {
      chips.push({
        key: 'participationLevel',
        label: `Level: ${source.participationLevel}`,
        remove: activeSnapshotId ? undefined : () => setFilters((p) => ({ ...p, participationLevel: undefined, page: 1 })),
      })
    }
    if (source.result) {
      chips.push({
        key: 'result',
        label: `Result: ${source.result}`,
        remove: activeSnapshotId ? undefined : () => setFilters((p) => ({ ...p, result: undefined, page: 1 })),
      })
    }
    if (source.verificationStatus) {
      chips.push({
        key: 'verificationStatus',
        label: `Status: ${source.verificationStatus}`,
        remove: activeSnapshotId ? undefined : () => setFilters((p) => ({ ...p, verificationStatus: undefined, page: 1 })),
      })
    } else if (source.includeUnverified) {
      chips.push({
        key: 'includeUnverified',
        label: 'Includes unverified',
        remove: activeSnapshotId ? undefined : () => setFilters((p) => ({ ...p, includeUnverified: undefined, page: 1 })),
      })
    } else if (registry.allowedFilters.includes('verificationStatus') || registry.allowedFilters.includes('includeUnverified')) {
      chips.push({
        key: 'verifiedOnly',
        label: 'Verified only',
      })
    }
    if (source.threshold !== undefined && source.threshold !== null) {
      chips.push({
        key: 'threshold',
        label: `< ${source.threshold}% complete`,
        remove: activeSnapshotId ? undefined : () => setFilters((p) => ({ ...p, threshold: undefined, page: 1 })),
      })
    }
    return chips
  }, [activeSnapshotId, previewFilters, filters, academicYears, departments, registry])

  const handleSaveReport = () => {
    if (!saveName.trim()) return setErrorMsg('Enter a report name to save.')
    setErrorMsg('')
    startTransition(async () => {
      const res = await saveReportAction({
        name: saveName.trim(),
        entityType: selectedType,
        filters,
      })
      if (res.status === 'success') {
        setSavedReports((prev) => [res.savedReport, ...prev])
        setSaveName('')
        setStatusMsg('Saved report definition.')
      } else {
        setErrorMsg(res.message)
      }
    })
  }

  const handleCreateSnapshot = () => {
    if (!result) return
    const name = snapshotName.trim() || `${result.title} (${new Date().toLocaleDateString('en-GB', { timeZone: 'UTC' })})`
    startTransition(async () => {
      const res = await createReportSnapshotAction({
        name,
        result,
        filters: previewFilters,
      })
      if (res.status === 'success') {
        setSnapshotName('')
        setStatusMsg('Immutable report snapshot created.')
      } else {
        setErrorMsg(res.message)
      }
    })
  }

  const handleDownloadCsv = () => {
    if (!result) return
    const csv = buildCsvContent(result)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `attainly-${result.entityType.toLowerCase()}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleDownloadExcel = async () => {
    if (!result) return
    // A04: Saved snapshots MUST export by snapshotId so the server reads stored rows immutably.
    const payload = JSON.stringify(
      activeSnapshotId
        ? { snapshotId: activeSnapshotId }
        : { entityType: result.entityType, filters: previewFilters },
    )
    const downloadName = activeSnapshotId
      ? `attainly-snapshot-${result.entityType.toLowerCase()}.xlsx`
      : `attainly-${result.entityType.toLowerCase()}.xlsx`
    if (!activeSnapshotId && (result.totalRows ?? result.rows.length) >= 5000) {
      const form = document.createElement('form')
      form.method = 'POST'
      form.action = '/api/reports/export'
      form.target = '_blank'
      form.rel = 'noopener'
      const input = document.createElement('input')
      input.type = 'hidden'
      input.name = 'report'
      input.value = payload
      form.append(input)
      document.body.append(form)
      form.submit()
      form.remove()
      return
    }
    setErrorMsg('')
    try {
      const res = await fetch('/api/reports/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      })
      if (!res.ok) throw new Error('XLSX export failed.')
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = downloadName
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      setErrorMsg('Excel export failed. Please retry the download.')
    }
  }

  const handleDownloadPdf = async () => {
    if (!result) return
    setIsPdfGenerating(true)
    try {
      const [{ pdf }, { ReportPdfDocument }] = await Promise.all([
        import('@react-pdf/renderer'),
        import('@/components/report-pdf-document'),
      ])
      const blob = await pdf(<ReportPdfDocument result={result} />).toBlob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `attainly-${result.entityType.toLowerCase()}.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'PDF export failed.')
    } finally {
      setIsPdfGenerating(false)
    }
  }

  const allowedSet = new Set(registry.allowedFilters)
  const canFilter = (key: string) => allowedSet.has(key as never)

  const totalPages = result?.totalRows && result?.pageSize ? Math.max(1, Math.ceil(result.totalRows / result.pageSize)) : 1

  const isPackageSnapshot = Boolean(
    result &&
      !Array.isArray((result as unknown as { rows?: unknown }).rows) &&
      Array.isArray((result as unknown as { sections?: unknown }).sections),
  )

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Report Studio</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Deterministic, scope-enforced institutional reports with explicit counting units, activity-date filters, and immutable snapshots.
          </p>
        </div>
      </div>

      {/* Preset Selector & Filters */}
      <section className="rounded-[20px] border border-border bg-card p-5 shadow-[0_3px_6px_rgba(19,34,73,0.03)] sm:p-6 space-y-4">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          <span className="shrink-0 text-[11px] font-medium text-muted-foreground">Quick questions:</span>
          {REPORT_PURPOSE_QUESTIONS.map((q) => {
            const active = selectedType === q.entityType
            return (
              <button
                key={q.id}
                type="button"
                title={q.question}
                onClick={() => {
                  requestSeqRef.current++
                  setSelectedType(q.entityType)
                  setFilters({ page: 1 })
                  setResult(null)
                  setActiveSnapshotId(null)
                  setErrorMsg('')
                }}
                className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                  active
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-background text-foreground hover:bg-muted'
                }`}
              >
                {q.shortLabel}
              </button>
            )
          })}
        </div>

        <div className="grid gap-4 sm:grid-cols-4">
          <div className="sm:col-span-2">
            <label htmlFor="report-preset" className="text-xs font-medium text-foreground">
              Report Preset ({REPORT_PRESETS_LIST.length} available)
            </label>
            <div className="mt-1.5">
              <SmartSelect
                id="report-preset"
                ariaLabel="Report preset"
                value={selectedType}
                onChange={(nextVal) => {
                  if (!nextVal) return
                  const next = nextVal as ReportEntityType
                  requestSeqRef.current++
                  setSelectedType(next)
                  // Reset ALL filters and stale preview when switching presets
                  setFilters({ page: 1 })
                  setResult(null)
                  setActiveSnapshotId(null)
                  setErrorMsg('')
                }}
                options={REPORT_DISCOVERY_OPTIONS}
                groups={REPORT_DISCOVERY_GROUPS}
                placeholder="Select report preset…"
                searchPlaceholder="Search reports (e.g. hackathon, placement, FDP)…"
                recentScopeKey="admin:report-preset"
              />
            </div>
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              <strong className="text-foreground">Unit:</strong> {registry.countingUnit} &middot;{' '}
              <strong className="text-foreground">Date:</strong> {registry.dateFieldSemantics}
            </p>
          </div>

          {canFilter('academicYearId') && (
            <div className="min-w-0">
              <label htmlFor="rep-ay-multi" className="text-xs font-medium text-foreground">Academic Year(s)</label>
              <div className="mt-1.5">
                <SmartMultiSelect
                  id="rep-ay-multi"
                  ariaLabel="Select academic years"
                  values={filters.academicYearIds ?? (filters.academicYearId ? [filters.academicYearId] : [])}
                  onChange={(nextIds) =>
                    setFilters((f) => ({
                      ...f,
                      academicYearId: nextIds.length === 1 ? nextIds[0] : undefined,
                      academicYearIds: nextIds.length > 1 ? nextIds : undefined,
                      page: 1,
                    }))
                  }
                  options={academicYears.map((ay) => ({
                    id: ay.id,
                    code: ay.id,
                    label: ay.label,
                    domain: 'DIRECTORY' as const,
                    aliases: [ay.label],
                    sortOrder: 0,
                    isActive: true,
                    isSystemManaged: false,
                    businessValue: ay.id,
                  }))}
                  placeholder="All Academic Years"
                  searchPlaceholder="Search academic years…"
                />
              </div>
            </div>
          )}

          {canFilter('departmentId') && (selectedType === 'ACHIEVEMENTS' || selectedType === 'SPORTS_CULTURAL' ? (
            <div className="min-w-0">
              <label htmlFor="rep-depts-multi" className="text-xs font-medium text-foreground">
                Departments
              </label>
              <div className="mt-1.5">
                <SmartMultiSelect
                  id="rep-depts-multi"
                  ariaLabel="Select departments"
                  values={filters.departmentIds ?? (filters.departmentId ? [filters.departmentId] : [])}
                  onChange={(nextIds) =>
                    setFilters((f) => ({
                      ...f,
                      departmentId: undefined,
                      departmentIds: nextIds.length > 0 ? nextIds : undefined,
                      page: 1,
                    }))
                  }
                  options={departments.map((d) => ({
                    id: d.id,
                    code: d.id,
                    label: `${d.code} — ${d.name}`,
                    domain: 'DIRECTORY' as const,
                    aliases: [d.code, d.name],
                    sortOrder: 0,
                    isActive: true,
                    isSystemManaged: false,
                    businessValue: d.id,
                  }))}
                  placeholder="All permitted departments"
                  searchPlaceholder="Search departments…"
                />
              </div>
            </div>
          ) : (
            <div>
              <label htmlFor="rep-dept" className="text-xs font-medium text-foreground">Department</label>
              <select
                id="rep-dept"
                value={filters.departmentId ?? ''}
                onChange={(e) => setFilters((f) => ({ ...f, departmentId: e.target.value || undefined, page: 1 }))}
                className="mt-1.5 min-h-[40px] w-full rounded-xl border border-input bg-background px-3 py-2 text-sm text-foreground"
              >
                <option value="">All Departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.name} ({d.code})</option>
                ))}
              </select>
            </div>
          ))}
        </div>

        <div className="grid gap-4 sm:grid-cols-5">
          {canFilter('dateRange') && (
            <>
              <div>
                <label htmlFor="rep-from" className="text-xs font-medium text-foreground">From Date</label>
                <input
                  id="rep-from"
                  type="date"
                  value={filters.dateFrom ?? ''}
                  onChange={(e) => setFilters((f) => ({ ...f, dateFrom: e.target.value || undefined, page: 1 }))}
                  className="mt-1.5 min-h-[40px] w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="rep-to" className="text-xs font-medium text-foreground">To Date</label>
                <input
                  id="rep-to"
                  type="date"
                  value={filters.dateTo ?? ''}
                  onChange={(e) => setFilters((f) => ({ ...f, dateTo: e.target.value || undefined, page: 1 }))}
                  className="mt-1.5 min-h-[40px] w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
                />
              </div>
            </>
          )}
          {canFilter('batchYear') && (
            <div>
              <label htmlFor="rep-batch" className="text-xs font-medium text-foreground">Batch Year (Students)</label>
              <input
                id="rep-batch"
                type="number"
                placeholder="e.g. 2023"
                value={filters.batchYear ?? ''}
                onChange={(e) => setFilters((f) => ({ ...f, batchYear: e.target.value ? Number(e.target.value) : null, page: 1 }))}
                className="mt-1.5 min-h-[40px] w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
              />
            </div>
          )}
          {canFilter('semester') && (
            <div>
              <label htmlFor="rep-semester" className="text-xs font-medium text-foreground">Semester</label>
              <select
                id="rep-semester"
                value={filters.semester ?? ''}
                onChange={(e) => setFilters((f) => ({ ...f, semester: e.target.value ? Number(e.target.value) : null, page: 1 }))}
                className="mt-1.5 min-h-[40px] w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
              >
                <option value="">All Semesters</option>
                {[1, 2, 3, 4, 5, 6, 7, 8].map((sem) => (
                  <option key={sem} value={sem}>Semester {sem}</option>
                ))}
              </select>
            </div>
          )}
          {canFilter('threshold') && (
            <div>
              <label htmlFor="rep-threshold" className="text-xs font-medium text-foreground">Completeness &lt; (%)</label>
              <input
                id="rep-threshold"
                type="number"
                min={1}
                max={100}
                placeholder="50"
                value={filters.threshold ?? ''}
                onChange={(e) => setFilters((f) => ({ ...f, threshold: e.target.value ? Number(e.target.value) : undefined, page: 1 }))}
                className="mt-1.5 min-h-[40px] w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
              />
            </div>
          )}
          {canFilter('includeUnverified') && (
            <div>
              <label htmlFor="rep-verif" className="text-xs font-medium text-foreground">Verification Scope</label>
              <select
                id="rep-verif"
                value={filters.verificationStatus ?? 'VERIFIED'}
                onChange={(e) => {
                  const v = e.target.value as ReportFilterValues['verificationStatus']
                  setFilters((f) => ({ ...f, verificationStatus: v, includeUnverified: v === 'ALL', page: 1 }))
                }}
                className="mt-1.5 min-h-[40px] w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
              >
                <option value="VERIFIED">Verified Only (Official)</option>
                <option value="ALL">All (Include Provisional/Pending)</option>
                <option value="PENDING">Pending Only</option>
                <option value="REJECTED">Rejected Only</option>
              </select>
            </div>
          )}
          {registry.groupingDimensions.length > 0 && (
            <div>
              <label htmlFor="rep-group" className="text-xs font-medium text-foreground">Group By</label>
              <select
                id="rep-group"
                value={filters.groupBy ?? ''}
                onChange={(e) => setFilters((f) => ({ ...f, groupBy: e.target.value || undefined, drillDownValue: undefined, page: 1 }))}
                className="mt-1.5 min-h-[40px] w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
              >
                <option value="">Detailed Rows (No Grouping)</option>
                {registry.groupingDimensions.map((g) => (
                  <option key={g.key} value={g.key}>{g.label}</option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          {canFilter('academicYearId') || canFilter('dateRange') ? (
            <label className="inline-flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={Boolean(filters.includeMissingActivityDates)}
                onChange={(e) => setFilters((f) => ({ ...f, includeMissingActivityDates: e.target.checked, page: 1 }))}
              />
              Include records with missing actual activity dates (Provisional mode)
            </label>
          ) : <span />}
          <button
            type="button"
            onClick={() => {
              setFilters({ page: 1 })
              setErrorMsg('')
            }}
            className="min-h-[36px] rounded-xl border border-border bg-background px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            Clear Filters
          </button>
        </div>

        {/* Selectable Output Columns */}
        {!filters.groupBy && registry.columns.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <span className="text-xs font-medium text-muted-foreground">Columns:</span>
            {registry.columns.map((c) => {
              const active = !filters.selectedColumns?.length || filters.selectedColumns.includes(c.key)
              return (
                <label key={c.key} className="inline-flex items-center gap-1 rounded-lg bg-secondary px-2 py-1 text-[11px]">
                  <input
                    type="checkbox"
                    checked={active}
                    onChange={(e) => {
                      const current = filters.selectedColumns?.length
                        ? filters.selectedColumns
                        : registry.columns.map((col) => col.key)
                      const next = e.target.checked
                        ? [...new Set([...current, c.key])]
                        : current.filter((k) => k !== c.key)
                      setFilters((f) => ({ ...f, selectedColumns: next.length ? next : undefined }))
                    }}
                  />
                  {c.label}
                </label>
              )
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => executeReport(selectedType, { ...filters, page: 1 })}
              disabled={isPending}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-5 py-2 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-60"
            >
              {isPending ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
              Run Report
            </button>
            <input
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
              placeholder="Save report name…"
              className="rounded-xl border border-input bg-background px-3 py-2 text-xs"
            />
            <button
              type="button"
              onClick={handleSaveReport}
              disabled={isPending}
              className="inline-flex items-center gap-1 rounded-xl bg-secondary px-3 py-2 text-xs font-semibold text-secondary-foreground"
            >
              <Save size={13} />
              Save Definition
            </button>
          </div>
          {errorMsg && <span role="alert" className="text-xs font-medium text-destructive">{errorMsg}</span>}
          {statusMsg && <span role="status" className="text-xs font-medium text-primary">{statusMsg}</span>}
        </div>

        {/* Active Filter Chips & Stale Result Notice */}
        {(activeFilterChips.length > 0 || filtersAreDirty) && (
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <span className="text-[11px] font-medium text-muted-foreground">
              {activeSnapshotId ? 'Snapshot filters (read-only):' : 'Active filters:'}
            </span>
            {activeFilterChips.map((chip) => (
              <span
                key={chip.key}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/60 px-2.5 py-0.5 text-[11px] font-medium text-foreground"
              >
                <span>{chip.label}</span>
                {chip.remove && (
                  <button
                    type="button"
                    onClick={chip.remove}
                    aria-label={`Remove filter ${chip.label}`}
                    className="rounded-full p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                  >
                    <X size={11} />
                  </button>
                )}
              </span>
            ))}
            {!activeSnapshotId && activeFilterChips.some((c) => c.remove) && (
              <button
                type="button"
                onClick={() => setFilters({ page: 1 })}
                className="text-[11px] font-medium text-primary hover:underline"
              >
                Clear filters
              </button>
            )}
            {filtersAreDirty && (
              <span role="status" className="ml-auto text-[11px] font-medium text-amber-700 dark:text-amber-400">
                Filters changed — click Run Report to refresh results.
              </span>
            )}
          </div>
        )}
      </section>

      {/* Report Results — A02: Discriminate Package Snapshots BEFORE touching any table fields */}
      {result && isPackageSnapshot ? (() => {
        const pkg = result as unknown as {
          title?: string
          institutionName?: string
          generatedAt?: string
          verificationScope?: string
          metadata?: {
            reportingPeriod?: string
            generatedAt?: string
            verificationScope?: string
            appliedFilters?: Record<string, unknown>
            countingUnits?: string
            excludedMissingDateCount?: number
            truncationWarnings?: string[]
          }
          sections?: Array<{
            key?: string
            title?: string
            subtitle?: string
            summaryMetrics?: Array<{ label: string; value: string | number }>
            columns?: Array<{ key: string; label: string }>
            rows?: Array<Record<string, unknown>>
          }>
        }
        const meta = pkg.metadata ?? {}
        const genAt = meta.generatedAt ?? pkg.generatedAt
        const scope = meta.verificationScope ?? pkg.verificationScope
        const warnings = meta.truncationWarnings ?? []
        return (
        <section className="rounded-[20px] border border-border bg-card p-5 shadow-[0_3px_6px_rgba(19,34,73,0.03)] sm:p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-foreground">
                {pkg.title ?? 'Report Package Snapshot'}
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">
                {pkg.institutionName ?? ''}
                {meta.reportingPeriod ? ` · Period: ${meta.reportingPeriod}` : ''}
                {scope ? ` · ${scope}` : ''}
                {genAt ? ` · Generated ${new Date(genAt).toLocaleString('en-GB', { timeZone: 'UTC' })}` : ''}
              </p>
              {meta.countingUnits && (
                <p className="mt-0.5 text-[11px] text-muted-foreground">Counting unit: {meta.countingUnits}</p>
              )}
              {(meta.excludedMissingDateCount ?? 0) > 0 && (
                <p className="mt-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                  Excluded (missing activity date): {meta.excludedMissingDateCount}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                Immutable Package Snapshot (read-only)
              </span>
              {(pkg.sections ?? []).some((s) => Array.isArray(s.rows) && s.rows.length > 0 && Array.isArray(s.columns) && s.columns.length > 0) && (
                <button
                  type="button"
                  onClick={() => {
                    const combinedColumns: Array<{ key: string; label: string }> = [{ key: '__section', label: 'Section' }]
                    const seenKeys = new Set<string>()
                    for (const s of pkg.sections ?? []) {
                      for (const c of s.columns ?? []) {
                        if (!seenKeys.has(c.key)) {
                          seenKeys.add(c.key)
                          combinedColumns.push({ key: c.key, label: c.label })
                        }
                      }
                    }
                    const orderedKeys = Array.from(seenKeys)
                    const allRows: Array<Record<string, string | number>> = []
                    for (const s of pkg.sections ?? []) {
                      if (!Array.isArray(s.rows) || s.rows.length === 0) continue
                      const sLabel = s.title ?? s.key ?? 'Section'
                      for (const row of s.rows) {
                        const out: Record<string, string | number> = { __section: sLabel }
                        for (const k of orderedKeys) {
                          const v = row[k]
                          out[k] = v === undefined || v === null ? '' : typeof v === 'number' ? v : String(v)
                        }
                        allRows.push(out)
                      }
                    }
                    const csv = buildCsvContent({ columns: combinedColumns, rows: allRows } as ReportTableResult)
                    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
                    const url = URL.createObjectURL(blob)
                    const a = document.createElement('a')
                    a.href = url
                    a.download = `${(pkg.title ?? 'package-snapshot').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)}.csv`
                    a.click()
                    URL.revokeObjectURL(url)
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted"
                >
                  <Download size={13} aria-hidden="true" /> Export Snapshot CSV
                </button>
              )}
            </div>
          </div>
          {warnings.length > 0 && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              {warnings.join(' · ')}
            </div>
          )}
          {(pkg.sections ?? []).map((sec, idx) => (
            <div key={sec.key ?? idx} className="rounded-xl border border-border bg-background p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-foreground">
                  {sec.title ?? sec.key ?? `Section ${idx + 1}`}
                </h3>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">
                    {Array.isArray(sec.rows) ? `${sec.rows.length} stored row(s)` : 'Summary section'}
                  </span>
                  {Array.isArray(sec.rows) && sec.rows.length > 0 && Array.isArray(sec.columns) && sec.columns.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const columns = sec.columns!.map((c) => ({ key: c.key, label: c.label }))
                        const rows = sec.rows!.map((row) => {
                          const out: Record<string, string | number> = {}
                          for (const c of columns) {
                            const v = row[c.key]
                            out[c.key] = v === undefined || v === null ? '' : typeof v === 'number' ? v : String(v)
                          }
                          return out
                        })
                        const csv = buildCsvContent({ columns, rows } as ReportTableResult)
                        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
                        const url = URL.createObjectURL(blob)
                        const a = document.createElement('a')
                        a.href = url
                        a.download = `${(sec.key ?? sec.title ?? `section-${idx + 1}`).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)}.csv`
                        a.click()
                        URL.revokeObjectURL(url)
                      }}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-[11px] font-semibold text-foreground hover:bg-muted"
                    >
                      <Download size={11} aria-hidden="true" /> CSV
                    </button>
                  )}
                </div>
              </div>
              {sec.subtitle && <p className="text-xs text-muted-foreground">{sec.subtitle}</p>}
              {Array.isArray(sec.summaryMetrics) && sec.summaryMetrics.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {sec.summaryMetrics.map((m) => (
                    <span key={m.label} className="rounded-lg bg-secondary px-2.5 py-1 text-[11px] font-medium text-secondary-foreground">
                      {m.label}: <span className="font-bold">{m.value}</span>
                    </span>
                  ))}
                </div>
              )}
              {Array.isArray(sec.rows) && sec.rows.length > 0 && Array.isArray(sec.columns) && sec.columns.length > 0 && (
                <div className="overflow-x-auto pt-1">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-border font-semibold uppercase tracking-wider text-muted-foreground">
                        {sec.columns.map((c) => (
                          <th key={c.key} className="pb-2 pr-4">{c.label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {sec.rows.slice(0, 50).map((row, rIdx) => (
                        <tr key={rIdx}>
                          {sec.columns!.map((c) => (
                            <td key={c.key} className="py-1.5 pr-4 text-foreground">
                              {row[c.key] !== undefined && row[c.key] !== null ? String(row[c.key]) : '—'}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {sec.rows.length > 50 && (
                    <p className="mt-2 text-[11px] text-muted-foreground">
                      Showing first 50 of {sec.rows.length} stored rows in snapshot viewer.
                    </p>
                  )}
                </div>
              )}
            </div>
          ))}
        </section>
        )
      })() : result && (
        <section className="rounded-[20px] border border-border bg-card p-5 shadow-[0_3px_6px_rgba(19,34,73,0.03)] sm:p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                {result.drillDownValue && (
                  <button
                    type="button"
                    onClick={() => {
                      const next = { ...filters, drillDownValue: undefined, page: 1 }
                      setFilters(next)
                      executeReport(selectedType, next)
                    }}
                    className="rounded-lg bg-secondary px-2.5 py-1 text-xs font-semibold text-secondary-foreground hover:bg-muted"
                  >
                    &larr; Back to Grouped View
                  </button>
                )}
                <h2 className="text-lg font-semibold text-foreground">{result.title}</h2>
                {(result.verificationScope?.includes('provisional') || result.verificationScope?.includes('Provisional')) && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                    <ShieldAlert size={12} />
                    Includes Provisional / Unverified
                  </span>
                )}
                {(result.excludedMissingDateCount ?? 0) > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                    {result.excludedMissingDateCount} excluded (missing activity date)
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {result.institutionName} &middot; {result.countingUnit} &middot; {result.verificationScope} &middot; Generated {new Date(result.generatedAt).toLocaleString('en-GB', { timeZone: 'UTC' })}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <p className="w-full text-xs text-muted-foreground">
                {result.appliedFilters?.departments ?? departments.find((d) => d.id === result.appliedFilters?.departmentId)?.name ?? result.appliedFilters?.departmentId ?? 'All permitted departments'} · {result.appliedFilters?.academicYear ?? 'All academic years'} · {result.rows.length} preview rows of {result.totalRows ?? result.rows.length}
              </p>
              <button
                type="button"
                onClick={handleDownloadCsv}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-3 py-1.5 text-xs font-medium hover:bg-muted"
              >
                <Download size={13} />
                CSV (preview)
              </button>
              <button
                type="button"
                onClick={handleDownloadExcel}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-3 py-1.5 text-xs font-medium hover:bg-muted"
              >
                <FileSpreadsheet size={13} />
                Excel (.xlsx)
              </button>
              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={isPdfGenerating}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-3 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
              >
                <FileText size={13} />
                {isPdfGenerating ? 'PDF…' : 'PDF'}
              </button>
              {activeSnapshotId ? (
                <span className="rounded-full bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                  Read-only Saved Snapshot
                </span>
              ) : (
                <div className="flex items-center gap-1">
                  <input
                    value={snapshotName}
                    onChange={(e) => setSnapshotName(e.target.value)}
                    placeholder="Snapshot name…"
                    aria-label="Snapshot name"
                    className="w-36 rounded-xl border border-input bg-background px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={handleCreateSnapshot}
                    disabled={isPending}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground"
                  >
                    <Camera size={13} />
                    Snapshot
                  </button>
                </div>
              )}
            </div>
          </div>

          {result.summaryMetrics && result.summaryMetrics.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-4">
              {result.summaryMetrics.map((m) => (
                <div key={m.label} className="rounded-xl border border-border bg-background p-3.5">
                  <p className="text-[11px] font-medium text-muted-foreground">{m.label}</p>
                  <p className="mt-1 text-xl font-bold text-foreground">{m.value}</p>
                </div>
              ))}
            </div>
          )}

          {isPackageSnapshot ? (
            <div className="space-y-4">
              <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                Immutable Report Package snapshot (read-only). Stored sections are displayed directly without regenerating live data.
              </p>
              {((result as unknown as { sections?: Array<{ key?: string; title?: string; rows?: Array<unknown> }> }).sections ?? []).map((sec, idx) => (
                <div key={sec.key ?? idx} className="rounded-xl border border-border bg-background p-4">
                  <h3 className="text-sm font-semibold text-foreground">{sec.title ?? sec.key ?? `Section ${idx + 1}`}</h3>
                  <p className="mt-1 text-xs text-muted-foreground">{Array.isArray(sec.rows) ? `${sec.rows.length} stored row(s)` : 'Summary section'}</p>
                </div>
              ))}
            </div>
          ) : result.rows && result.rows.length ? (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border font-semibold uppercase tracking-wider text-muted-foreground">
                      {result.columns.map((c) => (
                        <th key={c.key} className="pb-2.5 pr-4">{c.label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {result.rows.map((row, idx) => (
                      <tr
                        key={idx}
                        onClick={() => {
                          if (result.groupedBy) {
                            const val = String(row.groupValue ?? '')
                            const next = { ...filters, groupBy: result.groupedBy, drillDownValue: val, page: 1 }
                            setFilters(next)
                            executeReport(selectedType, next)
                          }
                        }}
                        className={result.groupedBy ? 'cursor-pointer hover:bg-primary/5' : 'hover:bg-muted/40'}
                      >
                        {result.columns.map((c) => (
                          <td key={c.key} className="py-2.5 pr-4 text-foreground">
                            {String(row[c.key] ?? '—')}
                          </td>
                        ))}
                        {result.groupedBy && (
                          <td className="py-2.5 text-right text-[11px] font-semibold text-primary">
                            Drill down &rarr;
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between border-t border-border pt-3 text-xs text-muted-foreground">
                <span>
                  Showing page {result.page ?? 1} of {totalPages} ({result.totalRows ?? result.rows.length} total rows)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={(result.page ?? 1) <= 1 || isPending}
                    onClick={() => {
                      const next = Math.max(1, (result.page ?? 1) - 1)
                      setFilters((f) => ({ ...f, page: next }))
                      executeReport(selectedType, { ...filters, page: next })
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 disabled:opacity-40"
                  >
                    <ChevronLeft size={13} /> Prev
                  </button>
                  <button
                    type="button"
                    disabled={(result.page ?? 1) >= totalPages || isPending}
                    onClick={() => {
                      const next = Math.min(totalPages, (result.page ?? 1) + 1)
                      setFilters((f) => ({ ...f, page: next }))
                      executeReport(selectedType, { ...filters, page: next })
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 disabled:opacity-40"
                  >
                    Next <ChevronRight size={13} />
                  </button>
                </div>
              </div>
            </>
          ) : (
            <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-xs text-muted-foreground">
              No records match the selected filters.
            </p>
          )}
        </section>
      )}

      {/* Saved Reports & Immutable Snapshots */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-[20px] border border-border bg-card p-5 shadow-[0_3px_6px_rgba(19,34,73,0.03)] sm:p-6">
          <h3 className="text-sm font-semibold text-foreground">Saved Report Definitions ({savedReports.length})</h3>
          <div className="mt-3 space-y-2">
            {savedReports.length === 0 ? (
              <p className="text-xs text-muted-foreground">No saved definitions yet.</p>
            ) : (
              savedReports.map((sr) => (
                <div key={sr.id} className="flex items-center justify-between rounded-xl border border-border bg-background px-3.5 py-2.5 text-xs">
                  <div>
                    <p className="font-semibold text-foreground">{sr.name}</p>
                    <p className="text-[11px] text-muted-foreground">{sr.entityType}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const et = sr.entityType as ReportEntityType
                        const f = (sr.filters ?? {}) as ReportFilterValues
                        setSelectedType(et)
                        setFilters(f)
                        executeReport(et, f)
                      }}
                      className="rounded-lg bg-primary/10 px-2.5 py-1 font-semibold text-primary"
                    >
                      Run
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        startTransition(async () => {
                          await deleteSavedReportAction(sr.id)
                          setSavedReports((prev) => prev.filter((x) => x.id !== sr.id))
                        })
                      }
                      className="rounded-lg p-1 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="rounded-[20px] border border-border bg-card p-5 shadow-[0_3px_6px_rgba(19,34,73,0.03)] sm:p-6">
          <h3 className="text-sm font-semibold text-foreground">Immutable Report Snapshots ({snapshots.length})</h3>
          <div className="mt-3 space-y-2">
            {snapshots.length === 0 ? (
              <p className="text-xs text-muted-foreground">No snapshots captured yet.</p>
            ) : (
              snapshots.map((snap) => (
                <div key={snap.id} className="flex items-center justify-between rounded-xl border border-border bg-background px-3.5 py-2.5 text-xs">
                  <div>
                    <p className="font-semibold text-foreground">{snap.name}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {snap.rowCount} rows &middot; {snap.verificationScope} &middot; {new Date(snap.createdAt).toLocaleDateString('en-GB', { timeZone: 'UTC' })}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={loadingSnapshotId === snap.id}
                    onClick={async () => {
                      const seq = ++snapshotSeqRef.current
                      // B04: Always revalidate current authorization server-side when opening a snapshot.
                      setLoadingSnapshotId(snap.id)
                      setErrorMsg('')
                      try {
                        const res = await loadReportSnapshotAction(snap.id)
                        if (seq !== snapshotSeqRef.current) return
                        if (res.status === 'success') {
                          const filters = (res.filters as ReportFilterValues) ?? {}
                          setActiveSnapshotId(snap.id)
                          setPreviewFilters(filters)
                          setResult(res.payload)
                        } else {
                          setErrorMsg(res.message)
                        }
                      } catch {
                        if (seq === snapshotSeqRef.current) {
                          setErrorMsg('Network error loading snapshot. Please try again.')
                        }
                      } finally {
                        if (seq === snapshotSeqRef.current) {
                          setLoadingSnapshotId(null)
                        }
                      }
                    }}
                    className="rounded-lg bg-secondary px-2.5 py-1 font-semibold text-secondary-foreground disabled:opacity-50"
                  >
                    {loadingSnapshotId === snap.id ? 'Loading…' : 'View Snapshot'}
                  </button>
                </div>
              ))
            )}
            {hasMoreSnapshots && (
              <button
                type="button"
                onClick={async () => {
                  const res = await listMoreReportSnapshotsAction(snapshots.length)
                  if (res.status === 'success') {
                    setSnapshots((prev) => {
                      const seen = new Set(prev.map((p) => p.id))
                      return [...prev, ...res.items.filter((x) => !seen.has(x.id))]
                    })
                    if (res.items.length < 20) setHasMoreSnapshots(false)
                  } else {
                    setErrorMsg(res.message)
                  }
                }}
                className="mt-2 w-full rounded-xl border border-border px-3 py-2 text-xs font-medium text-foreground hover:bg-muted"
              >
                Load older snapshots
              </button>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}
