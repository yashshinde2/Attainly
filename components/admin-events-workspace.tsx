'use client'

import { useActionState, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Share2, Image as ImageIcon } from 'lucide-react'
import { EventShareDialog } from '@/components/shared/event-share-dialog'
import { EventPublicityModal } from '@/components/admin/event-publicity-modal'
import type { PublicEventRecordType } from '@/lib/public-verification/event-sharing'
import {
  archiveEventAction,
  bulkEnterEventResultsAction,
  bulkImportParticipantsAction,
  createEventAction,
  loadEventParticipantsAction,
  saveEventCompletionAction,
  syncEventToProfilesAction,
  updateAttendanceAction,
  updateEventAction,
  upsertEventCategoryAction,
  type EventActionState,
} from '@/app/actions/events'
import type { Department } from '@/generated/prisma/client'
import type { EventWithDetails } from '@/lib/server/repositories/event-repository'
import type { UserWithRole } from '@/lib/server/repositories/institution-user-repository'
import { MultiEventUserPicker, SingleEventResultUserPicker } from '@/components/admin/event-user-picker'
import { escapeCsvCell } from '@/lib/csv'
import {
  buildCanonicalEventCategoryOptions,
  buildEventSubcategoryOptions,
  formatEventClassificationDisplay,
  mapLegacyEventClassification,
} from '@/lib/classifications/event-taxonomy'
import { SmartSelect } from '@/components/ui/smart-select'
import {
  Award,
  BarChart3,
  CalendarDays,
  CheckCircle2,
  Download,
  Edit3,
  FileCheck2,
  Plus,
  RefreshCw,
  Tag,
  Users,
} from 'lucide-react'

const initialState: EventActionState = { status: 'idle', message: '' }
const fieldClass =
  'mt-1.5 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm text-foreground outline-none transition placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring'
const labelClass = 'text-xs font-medium text-foreground'

function ActionMessage({ state }: { state: EventActionState }) {
  if (!state.message) return null
  return (
    <p
      role={state.status === 'error' ? 'alert' : 'status'}
      className={`mt-2 text-xs font-medium ${state.status === 'error' ? 'text-destructive' : 'text-primary'}`}
    >
      {state.message}
    </p>
  )
}

import { formatIstDatetimeInput as toLocalDatetimeInput } from '@/lib/date-time'

export interface EventCategoryOption {
  id: string
  code: string
  label: string
  subcategories: string[]
  isActive: boolean
}

export interface EventReportData {
  kpis: {
    totalEvents: number
    publishedEvents: number
    completedEvents: number
    draftEvents: number
    totalRegistrations: number
    totalConfirmed: number
    totalAttended: number
    totalAbsent: number
    totalPending: number
    totalCancelled: number
    totalWinners: number
    certificatesIssued: number
    syncedRecords: number
  }
  departmentStats: Array<{
    departmentId: string
    code: string
    name: string
    events: number
    completed: number
    registrations: number
    confirmed: number
    attended: number
    absent: number
    pending: number
    cancelled: number
    winners: number
  }>
  categoryStats: Array<{ category: string; events: number; participants: number }>
  eventRows: Array<{
    id: string
    title: string
    departmentName: string
    departmentCode: string
    category: string
    subcategory: string | null
    level: string
    mode: string
    status: string
    startsAt: Date | string
    endsAt: Date | string
    registeredCount: number
    confirmedCount: number
    attendedCount: number
    absentCount: number
    pendingCount: number
    cancelledCount: number
    winnersCount: number
    certificatesIssued: number
    hasCompletionSummary: boolean
  }>
}

function ArchiveEventButton({ eventId }: { eventId: string }) {
  const [state, action, pending] = useActionState(archiveEventAction, initialState)
  return (
    <form action={action} className="inline">
      <input type="hidden" name="eventId" value={eventId} />
      <button
        type="submit"
        disabled={pending}
        className="rounded-lg border border-border px-2.5 py-1 text-xs font-medium text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
      >
        {pending ? '…' : 'Delete'}
      </button>
      {state.status === 'error' && <span className="sr-only">{state.message}</span>}
    </form>
  )
}

function EventEditorForm({
  departments,
  categories,
  coordinators,
  editingEvent,
  onDoneEditing,
}: {
  departments: Department[]
  categories: EventCategoryOption[]
  coordinators: UserWithRole[]
  editingEvent: EventWithDetails | null
  onDoneEditing: () => void
}) {
  const actionFn = editingEvent ? updateEventAction : createEventAction
  const [state, action, pending] = useActionState(actionFn, initialState)
  const initialMapped = useMemo(
    () =>
      editingEvent
        ? mapLegacyEventClassification({
            categoryCode: editingEvent.categoryCode,
            subcategory: editingEvent.subcategory,
            type: editingEvent.type,
          })
        : { categoryCode: '', categoryLabel: '', subcategory: '', isLegacyMapped: false },
    [editingEvent],
  )
  const [selectedCat, setSelectedCat] = useState<string>(initialMapped.categoryCode)
  const [selectedSubcat, setSelectedSubcat] = useState<string>(initialMapped.subcategory)

  const categoryOptions = useMemo(
    () => buildCanonicalEventCategoryOptions(editingEvent?.categoryCode, categories),
    [editingEvent?.categoryCode, categories],
  )
  const matchingInstCat = categories.find(
    (c) => c.code.trim().toUpperCase() === selectedCat.trim().toUpperCase(),
  )
  const subcategoryOptions = useMemo(
    () =>
      buildEventSubcategoryOptions(
        selectedCat,
        matchingInstCat?.subcategories ?? [],
        editingEvent && initialMapped.categoryCode === selectedCat
          ? initialMapped.subcategory
          : undefined,
      ),
    [selectedCat, matchingInstCat, editingEvent, initialMapped],
  )

  return (
    <form key={editingEvent?.id ?? 'new'} action={action} className="space-y-5">
      {editingEvent && <input type="hidden" name="eventId" value={editingEvent.id} />}
      <div className="flex items-center justify-between">
        <h3 className="text-base font-semibold text-foreground">
          {editingEvent ? `Edit Event: ${editingEvent.title}` : 'Create New Institutional Event'}
        </h3>
        {editingEvent && (
          <button
            type="button"
            onClick={onDoneEditing}
            className="rounded-xl bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground"
          >
            Cancel Edit
          </button>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <label htmlFor="evt-title" className={labelClass}>Event Title *</label>
          <input
            id="evt-title"
            name="title"
            required
            maxLength={180}
            defaultValue={editingEvent?.title ?? ''}
            className={fieldClass}
            placeholder="e.g. National Smart Campus Hackathon 2026"
          />
        </div>
        <div>
          <label htmlFor="evt-status" className={labelClass}>Status</label>
          <select id="evt-status" name="status" defaultValue={editingEvent?.status ?? 'PUBLISHED'} className={fieldClass}>
            <option value="DRAFT">Draft</option>
            <option value="PUBLISHED">Published</option>
            <option value="COMPLETED">Completed</option>
            <option value="CANCELLED">Cancelled</option>
          </select>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-4">
        <div>
          <label htmlFor="evt-cat" className={labelClass}>Category *</label>
          <SmartSelect
            id="evt-cat"
            name="categoryCode"
            ariaLabel="Event category"
            required
            value={selectedCat}
            onChange={(nextCode) => {
              if (!nextCode) {
                setSelectedCat('')
                setSelectedSubcat('')
                return
              }
              setSelectedCat(nextCode)
              const nextExtra =
                categories.find((c) => c.code.trim().toUpperCase() === nextCode.trim().toUpperCase())
                  ?.subcategories ?? []
              const nextOpts = buildEventSubcategoryOptions(nextCode, nextExtra)
              if (
                selectedSubcat &&
                !nextOpts.some((o) => o.businessValue.toLowerCase() === selectedSubcat.toLowerCase())
              ) {
                setSelectedSubcat('')
              }
            }}
            options={categoryOptions}
            placeholder="Select category"
            searchPlaceholder="Search event categories…"
            recentScopeKey="admin:event-category"
          />
        </div>
        <div>
          <label htmlFor="evt-subcat" className={labelClass}>Subcategory</label>
          <SmartSelect
            id="evt-subcat"
            name="subcategory"
            ariaLabel="Event subcategory"
            value={selectedSubcat}
            onChange={(nextSub) => setSelectedSubcat(nextSub)}
            options={subcategoryOptions}
            disabled={!selectedCat}
            allowClear
            placeholder={selectedCat ? 'Select subcategory' : 'Select category first'}
            searchPlaceholder="Search subcategories…"
          />
        </div>
        <div>
          <label htmlFor="evt-dept" className={labelClass}>Organizing Department *</label>
          <select
            id="evt-dept"
            name="departmentId"
            required
            defaultValue={editingEvent?.departmentId ?? departments[0]?.id ?? ''}
            className={fieldClass}
          >
            {departments.map((d) => (
              <option key={d.id} value={d.id}>{d.name} ({d.code})</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="evt-coord" className={labelClass}>Event Coordinator</label>
          <select
            id="evt-coord"
            name="coordinatorUserId"
            defaultValue={editingEvent?.coordinatorUserId ?? ''}
            className={fieldClass}
          >
            <option value="">Unassigned</option>
            {coordinators.map((u) => (
              <option key={u.id} value={u.id}>
                {u.firstName} {u.lastName} ({u.role.key})
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-4">
        <div>
          <label htmlFor="evt-mode" className={labelClass}>Mode</label>
          <select id="evt-mode" name="mode" defaultValue={editingEvent?.mode ?? 'OFFLINE'} className={fieldClass}>
            <option value="OFFLINE">Offline</option>
            <option value="ONLINE">Online</option>
            <option value="HYBRID">Hybrid</option>
          </select>
        </div>
        <div>
          <label htmlFor="evt-level" className={labelClass}>Event Level</label>
          <select id="evt-level" name="level" defaultValue={editingEvent?.level ?? 'INSTITUTION'} className={fieldClass}>
            <option value="DEPARTMENT">Department</option>
            <option value="INSTITUTION">Institution</option>
            <option value="INTER_COLLEGIATE">Inter-Collegiate</option>
            <option value="STATE">State</option>
            <option value="NATIONAL">National</option>
            <option value="INTERNATIONAL">International</option>
          </select>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="evt-venue" className={labelClass}>Venue / Meeting Link</label>
          <input
            id="evt-venue"
            name="venue"
            maxLength={240}
            defaultValue={editingEvent?.venue ?? ''}
            placeholder="e.g. Main Auditorium / Zoom Link"
            className={fieldClass}
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-4">
        <div>
          <label htmlFor="evt-start" className={labelClass}>Start Date &amp; Time *</label>
          <input
            id="evt-start"
            name="startsAt"
            type="datetime-local"
            required
            defaultValue={toLocalDatetimeInput(editingEvent?.startsAt)}
            className={fieldClass}
          />
        </div>
        <div>
          <label htmlFor="evt-end" className={labelClass}>End Date &amp; Time *</label>
          <input
            id="evt-end"
            name="endsAt"
            type="datetime-local"
            required
            defaultValue={toLocalDatetimeInput(editingEvent?.endsAt)}
            className={fieldClass}
          />
        </div>
        <div>
          <label htmlFor="evt-deadline" className={labelClass}>Registration Deadline</label>
          <input
            id="evt-deadline"
            name="registrationDeadline"
            type="datetime-local"
            defaultValue={toLocalDatetimeInput(editingEvent?.registrationDeadline)}
            className={fieldClass}
          />
        </div>
        <div>
          <label htmlFor="evt-cap" className={labelClass}>Max Capacity</label>
          <input
            id="evt-cap"
            name="capacity"
            type="number"
            min={1}
            defaultValue={editingEvent?.capacity ?? ''}
            placeholder="Unlimited"
            className={fieldClass}
          />
        </div>
      </div>

      <div className="grid gap-4 rounded-xl border border-border bg-background p-4 sm:grid-cols-3">
        <div>
          <span className={labelClass}>Eligible Roles</span>
          <div className="mt-2 flex gap-4">
            <label className="inline-flex items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                name="eligibilityRoles"
                value="STUDENT"
                defaultChecked={editingEvent ? editingEvent.eligibilityRoles.includes('STUDENT') : true}
              />
              Students
            </label>
            <label className="inline-flex items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                name="eligibilityRoles"
                value="FACULTY"
                defaultChecked={editingEvent ? editingEvent.eligibilityRoles.includes('FACULTY') : true}
              />
              Faculty
            </label>
          </div>
        </div>
        <div>
          <label htmlFor="evt-batches" className={labelClass}>Eligible Admission Years (comma-separated)</label>
          <input
            id="evt-batches"
            name="eligibleBatches"
            defaultValue={editingEvent?.eligibleBatches?.join(', ') ?? ''}
            placeholder="e.g. 2023, 2024 (blank = all)"
            className={fieldClass}
          />
        </div>
        <div className="flex flex-col justify-center gap-2">
          <label className="inline-flex items-center gap-2 text-xs font-medium">
            <input
              type="checkbox"
              name="allowTeamRegistration"
              defaultChecked={editingEvent?.allowTeamRegistration ?? false}
            />
            Allow Team Registration
          </label>
          <label className="inline-flex items-center gap-2 text-xs font-medium">
            <input
              type="checkbox"
              name="certificateTemplateEnabled"
              defaultChecked={editingEvent?.certificateTemplateEnabled ?? true}
            />
            Issue Institution Participation Certificates
          </label>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="evt-desc" className={labelClass}>Description &amp; Guidelines</label>
          <textarea
            id="evt-desc"
            name="description"
            rows={3}
            defaultValue={editingEvent?.description ?? ''}
            placeholder="Event objectives, rules, judging criteria…"
            className={fieldClass}
          />
        </div>
        <div>
          <label htmlFor="evt-docs" className={labelClass}>Supporting Document / Brochure URLs (one per line)</label>
          <textarea
            id="evt-docs"
            name="supportingDocUrls"
            rows={3}
            defaultValue={editingEvent?.supportingDocUrls?.join('\n') ?? ''}
            placeholder="https://..."
            className={fieldClass}
          />
        </div>
      </div>

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-60"
        >
          <Plus size={15} />
          {pending ? 'Saving…' : editingEvent ? 'Update Event' : 'Create Event'}
        </button>
        <ActionMessage state={state} />
      </div>
    </form>
  )
}

export function AdminEventsWorkspace({
  departments,
  events,
  users,
  categories,
  academicYears,
  reports,
  activeDepartmentFilter,
  activeAcademicYearFilter,
}: {
  departments: Department[]
  events: EventWithDetails[]
  users: UserWithRole[]
  categories: EventCategoryOption[]
  academicYears: Array<{ id: string; label: string }>
  reports: EventReportData
  activeDepartmentFilter: string
  activeAcademicYearFilter: string
}) {
  const router = useRouter()
  const [activeTab, setActiveTab] = useState<'events' | 'create' | 'manage' | 'completion' | 'categories' | 'reports'>('events')
  const [editingEvent, setEditingEvent] = useState<EventWithDetails | null>(null)
  const [selectedEventId, setSelectedEventId] = useState<string>(events[0]?.id ?? '')
  const [viewMode, setViewMode] = useState<'table' | 'calendar'>('table')
  const [statusFilter, setStatusFilter] = useState<string>('ALL')
  const [sharingEvent, setSharingEvent] = useState<{
    eventId: string
    eventTitle: string
    eventStatus: string
    recordType: PublicEventRecordType
  } | null>(null)
  const [publicityEvent, setPublicityEvent] = useState<{
    eventId: string
    eventTitle: string
    eventStatus: string
  } | null>(null)

  const coordinators = useMemo(
    () => users.filter((u) => u.isActive && u.role.key !== 'STUDENT'),
    [users],
  )
  type ParticipantRow = NonNullable<EventWithDetails['participation']>[number] & {
    user: {
      id: string
      firstName: string
      lastName: string
      email: string
      student?: { enrollmentNumber: string | null; department: { code: string } | null } | null
      faculty?: { employeeId: string | null; department: { code: string } | null } | null
    }
  }
  type PagedParticipantState = {
    eventId: string
    items: ParticipantRow[]
    total: number
    allCount: number
    page: number
    pageSize: number
    totalPages: number
  }
  const PARTICIPANTS_PAGE_SIZE = 25
  const ATTENDANCE_BATCH_SIZE = 250

  const [participantPageState, setParticipantPageState] = useState<PagedParticipantState | null>(null)
  const [participantsLoading, setParticipantsLoading] = useState(false)
  const [participantsError, setParticipantsError] = useState<string>('')
  const participantSeqRef = useRef(0)

  const [attendanceDraft, setAttendanceDraft] = useState<Record<string, { attendanceStatus: string; confirmParticipation: boolean }>>({})
  const [attSaving, setAttSaving] = useState(false)
  const [attSaveProgress, setAttSaveProgress] = useState('')
  const [attCustomState, setAttCustomState] = useState<EventActionState>(initialState)

  const [participantSearch, setParticipantSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [participantStatusFilter, setParticipantStatusFilter] = useState<'ALL' | 'ACTIVE' | 'CONFIRMED' | 'CANCELLED' | 'PENDING' | 'PRESENT' | 'ABSENT'>('ALL')
  const [participantPage, setParticipantPage] = useState(1)

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(participantSearch), 250)
    return () => clearTimeout(timer)
  }, [participantSearch])

  const selectedEvent = useMemo(() => {
    const base = events.find((e) => e.id === selectedEventId) ?? events[0] ?? null
    if (!base) return null
    return base
  }, [events, selectedEventId])

  const currentParticipants =
    participantPageState && selectedEvent && participantPageState.eventId === selectedEvent.id
      ? participantPageState
      : null

  const refreshParticipants = (
    eventId: string,
    opts?: { search?: string; status?: typeof participantStatusFilter; page?: number },
  ) => {
    const seq = ++participantSeqRef.current
    setParticipantsLoading(true)
    setParticipantsError('')
    const search = opts?.search ?? debouncedSearch
    const status = opts?.status ?? participantStatusFilter
    const page = opts?.page ?? participantPage
    void loadEventParticipantsAction(eventId, {
      search,
      status,
      page,
      pageSize: PARTICIPANTS_PAGE_SIZE,
    })
      .then((res) => {
        if (seq !== participantSeqRef.current) return
        if (res.status === 'success') {
          setParticipantPageState({
            eventId,
            items: res.items as unknown as ParticipantRow[],
            total: res.total,
            allCount: res.allCount,
            page: res.page,
            pageSize: res.pageSize,
            totalPages: res.totalPages,
          })
          if (res.page !== page) setParticipantPage(res.page)
        } else {
          setParticipantsError(res.message || 'Could not refresh event participants.')
        }
      })
      .catch(() => {
        if (seq === participantSeqRef.current) {
          setParticipantsError('Network error while loading event participants.')
        }
      })
      .finally(() => {
        if (seq === participantSeqRef.current) setParticipantsLoading(false)
      })
  }

  useEffect(() => {
    if (activeTab !== 'manage' || !selectedEvent?.id) return
    refreshParticipants(selectedEvent.id, {
      search: debouncedSearch,
      status: participantStatusFilter,
      page: participantPage,
    })
  }, [activeTab, selectedEvent?.id, debouncedSearch, participantStatusFilter, participantPage])

  const filteredEvents = useMemo(
    () => events.filter((e) => statusFilter === 'ALL' || e.status === statusFilter),
    [events, statusFilter],
  )

  // Manage tab states
  const [importState, importAction, importPending] = useActionState(bulkImportParticipantsAction, initialState)
  const [resState, resAction, resPending] = useActionState(bulkEnterEventResultsAction, initialState)
  const [syncState, syncAction, syncPending] = useActionState(syncEventToProfilesAction, initialState)
  const [compState, compAction, compPending] = useActionState(saveEventCompletionAction, initialState)
  const [catState, catAction, catPending] = useActionState(upsertEventCategoryAction, initialState)

  // A06: Process each action response EXACTLY ONCE so stale success states never wipe new attendance drafts
  const lastImportRef = useRef<EventActionState>(importState)
  const lastResRef = useRef<EventActionState>(resState)
  const lastSyncRef = useRef<EventActionState>(syncState)

  useEffect(() => {
    if (!selectedEvent?.id) return
    let shouldRefresh = false
    if (importState !== lastImportRef.current) {
      lastImportRef.current = importState
      if (importState.status === 'success') shouldRefresh = true
    }
    if (resState !== lastResRef.current) {
      lastResRef.current = resState
      if (resState.status === 'success') shouldRefresh = true
    }
    if (syncState !== lastSyncRef.current) {
      lastSyncRef.current = syncState
      if (syncState.status === 'success') shouldRefresh = true
    }
    if (shouldRefresh) {
      refreshParticipants(selectedEvent.id)
    }
  }, [importState, resState, syncState, selectedEvent?.id])

  const handleSaveAttendance = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!selectedEvent?.id || attSaving) return
    const targetEventId = selectedEvent.id
    const entries = Object.entries(attendanceDraft).map(([userId, d]) => ({
      userId,
      attendanceStatus: d.attendanceStatus,
      confirmParticipation: d.confirmParticipation,
    }))
    if (entries.length === 0) return

    setAttSaving(true)
    setAttCustomState(initialState)
    const totalBatches = Math.ceil(entries.length / ATTENDANCE_BATCH_SIZE)
    let savedCount = 0

    try {
      for (let i = 0; i < totalBatches; i++) {
        const chunk = entries.slice(i * ATTENDANCE_BATCH_SIZE, (i + 1) * ATTENDANCE_BATCH_SIZE)
        setAttSaveProgress(
          totalBatches > 1
            ? `Saving batch ${i + 1} of ${totalBatches} (${savedCount}/${entries.length})…`
            : 'Saving…',
        )
        const fd = new FormData()
        fd.set('eventId', targetEventId)
        fd.set('entriesJson', JSON.stringify(chunk))
        const result = await updateAttendanceAction(initialState, fd)
        if (result.status !== 'success') {
          setAttCustomState({
            status: 'error',
            message:
              savedCount > 0
                ? `Saved ${savedCount}/${entries.length} before failure in batch ${i + 1}: ${result.message}`
                : result.message,
          })
          refreshParticipants(targetEventId)
          return
        }
        savedCount += chunk.length
        // A06: Only clear draft entries whose value still matches what was actually submitted in this batch
        setAttendanceDraft((prev) => {
          const next = { ...prev }
          for (const item of chunk) {
            const cur = next[item.userId]
            if (
              cur &&
              cur.attendanceStatus === item.attendanceStatus &&
              cur.confirmParticipation === item.confirmParticipation
            ) {
              delete next[item.userId]
            }
          }
          return next
        })
      }
      setAttCustomState({
        status: 'success',
        message:
          totalBatches > 1
            ? `Saved ${savedCount} participant change(s) across ${totalBatches} batches.`
            : `Updated ${savedCount} participant record(s).`,
      })
      refreshParticipants(targetEventId)
    } catch {
      setAttCustomState({
        status: 'error',
        message:
          savedCount > 0
            ? `Saved ${savedCount}/${entries.length} before a network error. Remaining changes are preserved for retry.`
            : 'Network error while saving attendance. Your changes are preserved for retry.',
      })
    } finally {
      setAttSaving(false)
      setAttSaveProgress('')
    }
  }

  const makeEmptyResultRow = () => ({
    rowId: `row-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`,
    userId: '',
    role: 'PARTICIPANT',
    position: '',
    certificateUrl: '',
  })
  const [resultRows, setResultRows] = useState<Array<{ rowId: string; userId: string; role: string; position: string; certificateUrl: string }>>(() => [
    makeEmptyResultRow(),
  ])

  const handleSelectEvent = (nextEventId: string) => {
    if (attSaving || nextEventId === selectedEventId) return
    const hasUnsavedResults = resultRows.some((r) => r.userId || r.position.trim() || r.certificateUrl.trim())
    const hasUnsavedAttendance = Object.keys(attendanceDraft).length > 0
    if ((hasUnsavedResults || hasUnsavedAttendance) && typeof window !== 'undefined') {
      const ok = window.confirm('Switch active event? Unsaved attendance or result changes for the current event will be cleared.')
      if (!ok) return
    }
    participantSeqRef.current += 1
    setParticipantsError('')
    setAttCustomState(initialState)
    setSelectedEventId(nextEventId)
    setAttendanceDraft({})
    setParticipantSearch('')
    setDebouncedSearch('')
    setParticipantStatusFilter('ALL')
    setParticipantPage(1)
    setResultRows([makeEmptyResultRow()])
  }

  const exportReportsCsv = () => {
    const header = ['Title', 'Department', 'Category', 'Level', 'Mode', 'Status', 'Registered', 'Confirmed', 'Attended', 'Absent', 'Pending', 'Cancelled', 'Winners', 'Certificates']
    const rows = reports.eventRows.map((r) => [
      r.title,
      `${r.departmentName} (${r.departmentCode})`,
      r.category,
      r.level,
      r.mode,
      r.status,
      String(r.registeredCount),
      String(r.confirmedCount),
      String(r.attendedCount),
      String(r.absentCount),
      String(r.pendingCount),
      String(r.cancelledCount),
      String(r.winnersCount),
      String(r.certificatesIssued),
    ])
    const csv = [header, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'attainly-event-report.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-6 pb-28 md:pb-6">
      {/* Header & Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Institutional Event Management</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage event lifecycle, eligibility, attendance, results, profile sync, and accreditation reports.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 rounded-2xl border border-border bg-card p-1.5">
          {[
            { id: 'events', label: 'Events & Calendar' },
            { id: 'create', label: editingEvent ? 'Edit Event' : 'Create Event' },
            { id: 'manage', label: 'Attendance & Results' },
            { id: 'completion', label: 'Completion Summary' },
            { id: 'categories', label: 'Categories' },
            { id: 'reports', label: 'Event Reports' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as typeof activeTab)}
              className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === tab.id
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: Events & Calendar */}
      {activeTab === 'events' && (
        <section className="rounded-2xl border border-border bg-card p-5 sm:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {['ALL', 'DRAFT', 'PUBLISHED', 'COMPLETED', 'CANCELLED'].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStatusFilter(s)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-medium transition ${
                    statusFilter === s ? 'bg-primary text-primary-foreground' : 'bg-secondary text-secondary-foreground'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setViewMode(viewMode === 'table' ? 'calendar' : 'table')}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border px-3 py-1.5 text-xs font-medium"
              >
                <CalendarDays size={13} />
                {viewMode === 'table' ? 'Calendar View' : 'Table View'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingEvent(null)
                  setActiveTab('create')
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground"
              >
                <Plus size={13} />
                New Event
              </button>
            </div>
          </div>

          {filteredEvents.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
              No events found for the selected filter.
            </p>
          ) : viewMode === 'calendar' ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {filteredEvents.map((evt) => (
                <div key={evt.id} className="rounded-xl border border-border bg-background p-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-primary">{new Date(evt.startsAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}</span>
                    <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-semibold">{evt.status}</span>
                  </div>
                  <p className="mt-2 font-semibold text-foreground">{evt.title}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {evt.department.code} &middot; {evt.mode} &middot; {evt._count?.participation ?? 0} participants
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    <th className="pb-3 pr-4">Event</th>
                    <th className="pb-3 pr-4">Category</th>
                    <th className="pb-3 pr-4">Status</th>
                    <th className="pb-3 pr-4">Department</th>
                    <th className="pb-3 pr-4">Schedule</th>
                    <th className="pb-3 pr-4">Participants</th>
                    <th className="pb-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredEvents.map((evt) => (
                    <tr key={evt.id} className="hover:bg-muted/40">
                      <td className="py-3 pr-4 font-medium text-foreground">
                        <div>{evt.title}</div>
                        {evt.venue && <div className="text-[11px] text-muted-foreground">{evt.venue}</div>}
                      </td>
                      <td className="py-3 pr-4 text-xs text-muted-foreground">
                        {formatEventClassificationDisplay({
                          categoryCode: evt.categoryCode,
                          subcategory: evt.subcategory,
                          type: evt.type,
                        })}
                      </td>
                      <td className="py-3 pr-4">
                        <span className="rounded-full bg-secondary px-2.5 py-0.5 text-[11px] font-semibold text-secondary-foreground">
                          {evt.status}
                        </span>
                      </td>
                      <td className="py-3 pr-4 text-xs text-muted-foreground">{evt.department.code}</td>
                      <td className="py-3 pr-4 text-xs text-muted-foreground">
                        {new Date(evt.startsAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })} &rarr; {new Date(evt.endsAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}
                      </td>
                      <td className="py-3 pr-4 text-xs font-medium">
                        {evt._count?.participation ?? 0}{evt.capacity ? ` / ${evt.capacity}` : ''}
                      </td>
                      <td className="py-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingEvent(evt)
                              setActiveTab('create')
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-secondary px-2 py-1 text-xs font-medium"
                          >
                            <Edit3 size={12} />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              handleSelectEvent(evt.id)
                              setActiveTab('manage')
                            }}
                            className="rounded-lg bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary"
                          >
                            Manage
                          </button>
                          <button
                            type="button"
                            disabled={evt.status === 'DRAFT'}
                            title={
                              evt.status === 'DRAFT'
                                ? 'Publish this event internally before sharing publicly.'
                                : evt.status === 'COMPLETED'
                                  ? 'Share event highlights'
                                  : 'Share event announcement'
                            }
                            onClick={() => {
                              if (evt.status === 'DRAFT') return
                              setSharingEvent({
                                eventId: evt.id,
                                eventTitle: evt.title,
                                eventStatus: evt.status,
                                recordType:
                                  evt.status === 'COMPLETED'
                                    ? 'ADMIN_EVENT_HIGHLIGHTS'
                                    : 'ADMIN_EVENT_ANNOUNCEMENT',
                              })
                            }}
                            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium ${
                              evt.status === 'DRAFT'
                                ? 'cursor-not-allowed border border-border text-muted-foreground opacity-50'
                                : 'bg-[#132249]/10 text-[#132249] hover:bg-[#132249]/15 dark:bg-slate-800 dark:text-slate-100'
                            }`}
                          >
                            <Share2 size={12} aria-hidden="true" />
                            Share
                          </button>
                          <button
                            type="button"
                            disabled={evt.status === 'DRAFT'}
                            title={
                              evt.status === 'DRAFT'
                                ? 'Publish event internally before managing publicity.'
                                : 'Manage event poster, photos, winners and external registration'
                            }
                            onClick={() => {
                              if (evt.status === 'DRAFT') return
                              setPublicityEvent({
                                eventId: evt.id,
                                eventTitle: evt.title,
                                eventStatus: evt.status,
                              })
                            }}
                            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium ${
                              evt.status === 'DRAFT'
                                ? 'cursor-not-allowed border border-border text-muted-foreground opacity-50'
                                : 'border border-border bg-background text-foreground hover:bg-muted'
                            }`}
                          >
                            <ImageIcon size={12} aria-hidden="true" />
                            Publicity
                          </button>
                          <ArchiveEventButton eventId={evt.id} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 2: Create / Edit Event */}
      {activeTab === 'create' && (
        <section className="rounded-2xl border border-border bg-card p-5 sm:p-6">
          <EventEditorForm
            departments={departments}
            categories={categories}
            coordinators={coordinators}
            editingEvent={editingEvent}
            onDoneEditing={() => {
              setEditingEvent(null)
              setActiveTab('events')
            }}
          />
        </section>
      )}

      {/* TAB 3: Attendance, Bulk Import, Results & Profile Sync */}
      {activeTab === 'manage' && (
        <div className="space-y-6">
          <div className="flex w-full min-w-0 flex-col gap-3 rounded-2xl border border-border bg-card p-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="flex w-full min-w-0 flex-col gap-1.5 sm:w-auto sm:flex-1 sm:flex-row sm:items-center sm:gap-3">
              <label htmlFor="manage-evt-select" className="shrink-0 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Active Event:
              </label>
              <select
                id="manage-evt-select"
                disabled={attSaving}
                value={selectedEvent?.id ?? ''}
                onChange={(e) => handleSelectEvent(e.target.value)}
                className="min-h-[40px] w-full min-w-0 max-w-full rounded-xl border border-input bg-background px-3 py-2 text-sm font-medium text-foreground disabled:cursor-not-allowed disabled:opacity-60 sm:max-w-[420px]"
              >
                {events.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.title} ({e.department.code})
                  </option>
                ))}
              </select>
            </div>
            {selectedEvent && (
              <form action={syncAction} className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center sm:gap-3">
                <input type="hidden" name="eventId" value={selectedEvent.id} />
                <button
                  type="submit"
                  disabled={syncPending}
                  className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-60 sm:w-auto"
                >
                  <RefreshCw size={13} />
                  {syncPending ? 'Syncing…' : 'Sync Confirmed Records to Profiles'}
                </button>
                <ActionMessage state={syncState} />
              </form>
            )}
          </div>

          {selectedEvent && (
            <>
              {/* Attendance & Confirmation Table */}
              <section className="rounded-2xl border border-border bg-card p-5 sm:p-6">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold">Registered Participants &amp; Attendance</h3>
                    <p className="text-xs text-muted-foreground">
                      Registration and confirmed participation are separate. Mark attendance and confirm to sync to profiles.
                    </p>
                  </div>
                </div>

                {participantsError && (
                  <p role="alert" className="mb-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                    {participantsError}
                  </p>
                )}

                {(() => {
                  const pagedParticipants = currentParticipants?.items ?? []
                  const totalFiltered = currentParticipants?.total ?? 0
                  const allCount = currentParticipants?.allCount ?? 0
                  const safePage = currentParticipants?.page ?? participantPage
                  const totalParticipantPages = currentParticipants?.totalPages ?? 1
                  const draftCount = Object.keys(attendanceDraft).length

                  return (
                  <form onSubmit={handleSaveAttendance} className="space-y-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="search"
                        value={participantSearch}
                        onChange={(e) => {
                          setParticipantSearch(e.target.value)
                          setParticipantPage(1)
                        }}
                        placeholder="Search name, email, enrollment or employee ID…"
                        aria-label="Search registered participants"
                        className="min-h-[38px] min-w-[220px] flex-1 rounded-lg border border-input bg-background px-3 py-1.5 text-xs"
                      />
                      <select
                        value={participantStatusFilter}
                        onChange={(e) => {
                          setParticipantStatusFilter(e.target.value as typeof participantStatusFilter)
                          setParticipantPage(1)
                        }}
                        aria-label="Filter participants by status"
                        className="min-h-[38px] rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs"
                      >
                        <option value="ALL">All ({allCount})</option>
                        <option value="ACTIVE">Active only</option>
                        <option value="CONFIRMED">Confirmed</option>
                        <option value="PENDING">Pending attendance</option>
                        <option value="PRESENT">Present / Attended</option>
                        <option value="ABSENT">Absent</option>
                        <option value="CANCELLED">Cancelled (historical)</option>
                      </select>
                      {draftCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setAttendanceDraft({})}
                          disabled={attSaving}
                          className="min-h-[38px] rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted disabled:opacity-50"
                        >
                          Discard {draftCount} change(s)
                        </button>
                      )}
                    </div>

                    {participantsLoading && !currentParticipants ? (
                      <p className="py-6 text-center text-xs text-muted-foreground">Loading participants…</p>
                    ) : pagedParticipants.length === 0 ? (
                      <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">
                        {allCount === 0
                          ? 'No participants registered yet. Use Bulk Import below or wait for registrations.'
                          : 'No participants match the current search or filter.'}
                      </p>
                    ) : (
                      <>
                        {/* Part 6: Mobile participant cards (no horizontal scrolling needed on phones) */}
                        <div className="space-y-3 md:hidden">
                          {pagedParticipants.map((p) => {
                            const isCancelled = p.registrationStatus === 'CANCELLED'
                            const institutionalId = p.user.student?.enrollmentNumber ?? p.user.faculty?.employeeId ?? null
                            const deptCode = p.user.student?.department?.code ?? p.user.faculty?.department?.code ?? null
                            const draft = attendanceDraft[p.userId] ?? {
                              attendanceStatus: p.attendanceStatus === 'ATTENDED' ? 'PRESENT' : (p.attendanceStatus ?? 'PENDING'),
                              confirmParticipation: p.registrationStatus === 'CONFIRMED',
                            }
                            return (
                              <div
                                key={`m-${p.id}`}
                                className={`rounded-xl border border-border bg-background p-3.5 ${isCancelled ? 'opacity-60' : ''}`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className="truncate text-sm font-semibold text-foreground">
                                      {p.user.firstName} {p.user.lastName}
                                    </p>
                                    <p className="truncate text-xs text-muted-foreground">{p.user.email}</p>
                                    {(institutionalId || deptCode) && (
                                      <p className="mt-0.5 text-[11px] font-medium text-muted-foreground">
                                        {institutionalId ?? ''}{deptCode ? ` (${deptCode})` : ''}
                                      </p>
                                    )}
                                  </div>
                                  <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-[10px] font-semibold">
                                    {isCancelled ? 'CANCELLED' : p.registrationStatus}
                                  </span>
                                </div>

                                <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                                  <span>{p.role}{p.position ? ` (${p.position})` : ''}</span>
                                  {p.teamName && <span>&middot; Team: {p.teamName}</span>}
                                  <span className="font-mono">
                                    &middot; {p.certificateRef ?? (p.syncedAchievementId || p.syncedContributionId ? 'Synced' : 'No cert')}
                                  </span>
                                </div>

                                <div className="mt-3 grid grid-cols-1 gap-2">
                                  <select
                                    disabled={isCancelled || attSaving}
                                    value={draft.attendanceStatus}
                                    aria-label={`Mobile attendance for ${p.user.firstName} ${p.user.lastName}`}
                                    onChange={(e) =>
                                      setAttendanceDraft((prev) => ({
                                        ...prev,
                                        [p.userId]: { ...draft, attendanceStatus: e.target.value },
                                      }))
                                    }
                                    className="min-h-[40px] w-full rounded-lg border border-input bg-card px-3 py-2 text-xs disabled:cursor-not-allowed"
                                  >
                                    <option value="PENDING">Attendance: Pending</option>
                                    <option value="PRESENT">Attendance: Present</option>
                                    <option value="ABSENT">Attendance: Absent</option>
                                  </select>
                                  <label className="flex min-h-[40px] cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium">
                                    <input
                                      type="checkbox"
                                      disabled={isCancelled || attSaving}
                                      checked={draft.confirmParticipation}
                                      aria-label={`Mobile confirm participation for ${p.user.firstName} ${p.user.lastName}`}
                                      onChange={(e) =>
                                        setAttendanceDraft((prev) => ({
                                          ...prev,
                                          [p.userId]: { ...draft, confirmParticipation: e.target.checked },
                                        }))
                                      }
                                      className="size-4"
                                    />
                                    <span>Confirm &amp; Sync to Profile</span>
                                  </label>
                                </div>
                              </div>
                            )
                          })}
                        </div>

                        {/* Desktop table preserved */}
                        <div className="hidden overflow-x-auto md:block">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-border font-semibold uppercase tracking-wider text-muted-foreground">
                              <th className="pb-2.5 pr-4">Participant</th>
                              <th className="pb-2.5 pr-4">Role / Team</th>
                              <th className="pb-2.5 pr-4">Reg Status</th>
                              <th className="pb-2.5 pr-4">Attendance</th>
                              <th className="pb-2.5 pr-4">Confirm &amp; Sync</th>
                              <th className="pb-2.5">Profile / Cert</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border">
                            {pagedParticipants.map((p) => {
                              const isCancelled = p.registrationStatus === 'CANCELLED'
                              const institutionalId = p.user.student?.enrollmentNumber ?? p.user.faculty?.employeeId ?? null
                              const deptCode = p.user.student?.department?.code ?? p.user.faculty?.department?.code ?? null
                              const draft = attendanceDraft[p.userId] ?? {
                                attendanceStatus: p.attendanceStatus === 'ATTENDED' ? 'PRESENT' : (p.attendanceStatus ?? 'PENDING'),
                                confirmParticipation: p.registrationStatus === 'CONFIRMED',
                              }
                              return (
                                <tr key={p.id} className={isCancelled ? 'opacity-60' : undefined}>
                                  <td className="py-2.5 pr-4 font-medium text-foreground">
                                    {p.user.firstName} {p.user.lastName}
                                    <div className="text-[11px] text-muted-foreground">
                                      {p.user.email}
                                      {institutionalId ? ` · ${institutionalId}` : ''}
                                      {deptCode ? ` (${deptCode})` : ''}
                                    </div>
                                  </td>
                                  <td className="py-2.5 pr-4">
                                    {p.role}{p.position ? ` (${p.position})` : ''}
                                    {p.teamName && <div className="text-[11px] text-muted-foreground">Team: {p.teamName}</div>}
                                  </td>
                                  <td className="py-2.5 pr-4">
                                    <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-semibold">
                                      {isCancelled ? 'CANCELLED (read-only)' : p.registrationStatus}
                                    </span>
                                  </td>
                                  <td className="py-2.5 pr-4">
                                    <select
                                      disabled={isCancelled || attSaving}
                                      value={draft.attendanceStatus}
                                      aria-label={`Attendance for ${p.user.firstName} ${p.user.lastName}`}
                                      onChange={(e) =>
                                        setAttendanceDraft((prev) => ({
                                          ...prev,
                                          [p.userId]: { ...draft, attendanceStatus: e.target.value },
                                        }))
                                      }
                                      className="rounded-lg border border-input bg-background px-2 py-1 text-xs disabled:cursor-not-allowed"
                                    >
                                      <option value="PENDING">Pending</option>
                                      <option value="PRESENT">Present</option>
                                      <option value="ABSENT">Absent</option>
                                    </select>
                                  </td>
                                  <td className="py-2.5 pr-4">
                                    <input
                                      type="checkbox"
                                      disabled={isCancelled || attSaving}
                                      checked={draft.confirmParticipation}
                                      aria-label={`Confirm participation for ${p.user.firstName} ${p.user.lastName}`}
                                      onChange={(e) =>
                                        setAttendanceDraft((prev) => ({
                                          ...prev,
                                          [p.userId]: { ...draft, confirmParticipation: e.target.checked },
                                        }))
                                      }
                                    />
                                  </td>
                                  <td className="py-2.5 font-mono text-[11px] text-muted-foreground">
                                    {p.certificateRef ?? (p.syncedAchievementId || p.syncedContributionId ? 'Synced' : '—')}
                                  </td>
                                </tr>
                              )
                            })}
                          </tbody>
                        </table>
                        </div>
                      </>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="submit"
                          disabled={attSaving || draftCount === 0}
                          className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50"
                        >
                          {attSaving
                            ? (attSaveProgress || 'Saving…')
                            : draftCount > 0
                              ? `Save ${draftCount} Change(s)`
                              : 'Save Attendance & Confirm'}
                        </button>
                        <ActionMessage state={attCustomState} />
                      </div>
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <span>
                          {participantsLoading ? 'Loading… · ' : ''}
                          Page {safePage} of {totalParticipantPages} ({totalFiltered} matching)
                        </span>
                        <button
                          type="button"
                          disabled={safePage <= 1 || participantsLoading}
                          onClick={() => setParticipantPage((n) => Math.max(1, n - 1))}
                          className="rounded-lg border border-border px-2.5 py-1 disabled:opacity-40"
                        >
                          Prev
                        </button>
                        <button
                          type="button"
                          disabled={safePage >= totalParticipantPages || participantsLoading}
                          onClick={() => setParticipantPage((n) => Math.min(totalParticipantPages, n + 1))}
                          className="rounded-lg border border-border px-2.5 py-1 disabled:opacity-40"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  </form>
                  )
                })()}
              </section>

              {/* Bulk Import Participants */}
              <section className="rounded-2xl border border-border bg-card p-5 sm:p-6">
                <h3 className="text-base font-semibold">Bulk Import Participants</h3>
                <p className="mt-1 text-xs text-muted-foreground">Select multiple students or faculty to register or pre-confirm for this event.</p>
                <form action={importAction} className="mt-4 space-y-4">
                  <input type="hidden" name="eventId" value={selectedEvent.id} />
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <MultiEventUserPicker
                        key={selectedEvent.id}
                        eventId={selectedEvent.id}
                        inputName="userIds"
                        label="Search & Select Eligible Students or Faculty"
                      />
                    </div>
                    <div className="space-y-3">
                      <div>
                        <label htmlFor="bulk-role" className={labelClass}>Role</label>
                        <select id="bulk-role" name="role" className={fieldClass} defaultValue="PARTICIPANT">
                          <option value="PARTICIPANT">Participant</option>
                          <option value="ORGANIZER">Organizer</option>
                          <option value="WINNER">Winner</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="bulk-status" className={labelClass}>Initial State</label>
                        <select id="bulk-status" name="registrationStatus" className={fieldClass} defaultValue="REGISTERED">
                          <option value="REGISTERED">Registered (Pending Attendance)</option>
                          <option value="CONFIRMED">Confirmed &amp; Synced</option>
                        </select>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="submit"
                      disabled={importPending}
                      className="rounded-xl bg-secondary px-4 py-2 text-xs font-semibold text-secondary-foreground hover:bg-muted"
                    >
                      {importPending ? 'Importing…' : 'Import Selected Participants'}
                    </button>
                    <ActionMessage state={importState} />
                  </div>
                </form>
              </section>

              {/* Enter Awards & Results */}
              <section className="rounded-2xl border border-border bg-card p-5 sm:p-6">
                <h3 className="text-base font-semibold">Declare Results &amp; Awards</h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  Confirming winners or participants automatically creates/updates their Student Achievements or Faculty Contributions idempotently.
                </p>
                <form action={resAction} className="mt-4 space-y-3">
                  <input type="hidden" name="eventId" value={selectedEvent.id} />
                  <input
                    type="hidden"
                    name="resultsJson"
                    value={JSON.stringify(
                      resultRows
                        .filter((r) => r.userId)
                        .map((r) => ({
                          userId: r.userId,
                          role: r.role,
                          position: r.position.trim() || null,
                          certificateUrl: r.certificateUrl.trim() || null,
                        })),
                    )}
                  />
                  {resultRows.map((row) => (
                    <div key={row.rowId} className="grid gap-2 sm:grid-cols-12 items-center">
                      <div className="sm:col-span-4">
                        <SingleEventResultUserPicker
                          key={`${selectedEvent.id}-${row.rowId}`}
                          eventId={selectedEvent.id}
                          value={row.userId}
                          onChange={(u) =>
                            setResultRows((prev) => prev.map((r) => (r.rowId === row.rowId ? { ...r, userId: u?.id ?? '' } : r)))
                          }
                        />
                      </div>
                      <select
                        value={row.role}
                        onChange={(e) =>
                          setResultRows((prev) => prev.map((r) => (r.rowId === row.rowId ? { ...r, role: e.target.value } : r)))
                        }
                        className="sm:col-span-2 rounded-xl border border-input bg-background px-3 py-2 text-xs"
                      >
                        <option value="PARTICIPANT">Participant</option>
                        <option value="WINNER">Winner</option>
                        <option value="ORGANIZER">Organizer</option>
                      </select>
                      <input
                        value={row.position}
                        onChange={(e) =>
                          setResultRows((prev) => prev.map((r) => (r.rowId === row.rowId ? { ...r, position: e.target.value } : r)))
                        }
                        placeholder="Position / Award (e.g. 1st Place)"
                        className="sm:col-span-3 rounded-xl border border-input bg-background px-3 py-2 text-xs"
                      />
                      <input
                        value={row.certificateUrl}
                        onChange={(e) =>
                          setResultRows((prev) => prev.map((r) => (r.rowId === row.rowId ? { ...r, certificateUrl: e.target.value } : r)))
                        }
                        placeholder="Certificate URL (optional)"
                        className="sm:col-span-2 rounded-xl border border-input bg-background px-3 py-2 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => setResultRows((prev) => prev.filter((r) => r.rowId !== row.rowId))}
                        disabled={resultRows.length <= 1}
                        className="sm:col-span-1 text-xs text-muted-foreground hover:text-destructive disabled:opacity-30"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                  <div className="flex flex-wrap items-center gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() =>
                        setResultRows((prev) => [...prev, makeEmptyResultRow()])
                      }
                      className="rounded-xl bg-secondary px-3 py-2 text-xs font-medium text-secondary-foreground"
                    >
                      + Add Row
                    </button>
                    <button
                      type="submit"
                      disabled={resPending}
                      className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground"
                    >
                      {resPending ? 'Saving…' : 'Save Results & Sync Profiles'}
                    </button>
                    <ActionMessage state={resState} />
                  </div>
                </form>
              </section>
            </>
          )}
        </div>
      )}

      {/* TAB 4: Completion Summary */}
      {activeTab === 'completion' && selectedEvent && (
        <section className="rounded-2xl border border-border bg-card p-5 sm:p-6">
          <h3 className="text-base font-semibold">Event Completion Summary &amp; Evidence</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Document post-event outcomes, feedback, photographs, and report links for {selectedEvent.title}.
          </p>
          <form key={selectedEvent.id} action={compAction} className="mt-5 space-y-4">
            <input type="hidden" name="eventId" value={selectedEvent.id} />
            <div>
              <label htmlFor="comp-summary" className={labelClass}>Completion Summary *</label>
              <textarea
                id="comp-summary"
                name="completionSummary"
                required
                rows={4}
                defaultValue={selectedEvent.completionSummary ?? ''}
                placeholder="Key outcomes, attendance highlights, speakers/judges, and impact…"
                className={fieldClass}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="comp-report" className={labelClass}>Official Report URL</label>
                <input
                  id="comp-report"
                  name="completionReportUrl"
                  defaultValue={selectedEvent.completionReportUrl ?? ''}
                  placeholder="https://..."
                  className={fieldClass}
                />
              </div>
              <div>
                <label htmlFor="comp-feedback" className={labelClass}>Participant Feedback Summary</label>
                <input
                  id="comp-feedback"
                  name="feedbackSummary"
                  defaultValue={selectedEvent.feedbackSummary ?? ''}
                  placeholder="e.g. 4.7/5 average rating across 120 responses"
                  className={fieldClass}
                />
              </div>
            </div>
            <div>
              <label htmlFor="comp-photos" className={labelClass}>Event Photograph URLs (one per line)</label>
              <textarea
                id="comp-photos"
                name="completionPhotoUrls"
                rows={3}
                defaultValue={selectedEvent.completionPhotoUrls?.join('\n') ?? ''}
                placeholder="https://..."
                className={fieldClass}
              />
            </div>
            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={compPending}
                className="rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground"
              >
                {compPending ? 'Saving…' : 'Save Summary & Mark Completed'}
              </button>
              <ActionMessage state={compState} />
            </div>
          </form>
        </section>
      )}

      {/* TAB 5: Configurable Categories */}
      {activeTab === 'categories' && (
        <section className="rounded-2xl border border-border bg-card p-5 sm:p-6">
          <h3 className="text-base font-semibold">Configurable Event Categories &amp; Subcategories</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Customize institutional event categories and subcategories for event creation and reporting.
          </p>
          <form action={catAction} className="mt-4 grid gap-4 border-b border-border pb-6 sm:grid-cols-3">
            <div>
              <label htmlFor="cat-code" className={labelClass}>Category Code *</label>
              <input id="cat-code" name="code" required placeholder="e.g. HACKATHON" className={fieldClass} />
            </div>
            <div>
              <label htmlFor="cat-label" className={labelClass}>Display Label *</label>
              <input id="cat-label" name="label" required placeholder="e.g. Hackathon" className={fieldClass} />
            </div>
            <div>
              <label htmlFor="cat-subs" className={labelClass}>Subcategories (comma-separated)</label>
              <input id="cat-subs" name="subcategories" placeholder="Ideathon, Code Sprint" className={fieldClass} />
            </div>
            <div className="sm:col-span-3 flex items-center gap-3">
              <button
                type="submit"
                disabled={catPending}
                className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground"
              >
                {catPending ? 'Saving…' : 'Save Category'}
              </button>
              <ActionMessage state={catState} />
            </div>
          </form>

          <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {categories.map((c) => (
              <div key={c.id} className="rounded-xl border border-border bg-background p-4">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sm text-foreground">{c.label}</span>
                  <span className="font-mono text-[11px] text-primary">{c.code}</span>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  {c.subcategories.length ? c.subcategories.join(', ') : 'No subcategories configured'}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* TAB 6: Event Reports */}
      {activeTab === 'reports' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-4">
            <div className="flex flex-wrap items-center gap-3">
              <select
                value={activeDepartmentFilter}
                onChange={(e) => {
                  const p = new URLSearchParams()
                  if (e.target.value) p.set('departmentId', e.target.value)
                  if (activeAcademicYearFilter) p.set('academicYearId', activeAcademicYearFilter)
                  router.push(`/admin/events?${p.toString()}`)
                }}
                className="rounded-xl border border-input bg-background px-3 py-2 text-xs font-medium"
              >
                <option value="">All Departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.name} ({d.code})</option>
                ))}
              </select>
              <select
                value={activeAcademicYearFilter}
                onChange={(e) => {
                  const p = new URLSearchParams()
                  if (activeDepartmentFilter) p.set('departmentId', activeDepartmentFilter)
                  if (e.target.value) p.set('academicYearId', e.target.value)
                  router.push(`/admin/events?${p.toString()}`)
                }}
                className="rounded-xl border border-input bg-background px-3 py-2 text-xs font-medium"
              >
                <option value="">All Academic Years</option>
                {academicYears.map((ay) => (
                  <option key={ay.id} value={ay.id}>{ay.label}</option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={exportReportsCsv}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground"
            >
              <Download size={13} />
              Export Event Report CSV
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: 'Total Events', val: reports.kpis.totalEvents, sub: `${reports.kpis.completedEvents} completed` },
              { label: 'Total Registrations', val: reports.kpis.totalRegistrations, sub: `${reports.kpis.totalConfirmed} confirmed · ${reports.kpis.totalAttended} attended` },
              { label: 'Winners & Awards', val: reports.kpis.totalWinners, sub: `${reports.kpis.certificatesIssued} certificates issued` },
              { label: 'Synced Profile Records', val: reports.kpis.syncedRecords, sub: 'Student & Faculty records' },
            ].map((k) => (
              <div key={k.label} className="rounded-2xl border border-border bg-card p-5">
                <p className="text-xs font-medium text-muted-foreground">{k.label}</p>
                <p className="mt-2 text-2xl font-bold text-foreground">{k.val}</p>
                <p className="mt-1 text-xs text-muted-foreground">{k.sub}</p>
              </div>
            ))}
          </div>

          {/* Department-wise Event Statistics */}
          <section className="rounded-2xl border border-border bg-card p-5 sm:p-6">
            <h3 className="mb-4 text-base font-semibold">Department-wise Event Statistics</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border font-semibold uppercase tracking-wider text-muted-foreground">
                    <th className="pb-2.5 pr-4">Department</th>
                    <th className="pb-2.5 pr-4">Events</th>
                    <th className="pb-2.5 pr-4">Completed</th>
                    <th className="pb-2.5 pr-4">Registrations</th>
                    <th className="pb-2.5 pr-4">Confirmed</th>
                    <th className="pb-2.5 pr-4">Attended</th>
                    <th className="pb-2.5">Winners</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {reports.departmentStats.map((d) => (
                    <tr key={d.departmentId}>
                      <td className="py-2.5 pr-4 font-medium text-foreground">{d.name} ({d.code})</td>
                      <td className="py-2.5 pr-4">{d.events}</td>
                      <td className="py-2.5 pr-4">{d.completed}</td>
                      <td className="py-2.5 pr-4">{d.registrations}</td>
                      <td className="py-2.5 pr-4">{d.confirmed}</td>
                      <td className="py-2.5 pr-4">{d.attended}</td>
                      <td className="py-2.5">{d.winners}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Participation & Attendance Report */}
          <section className="rounded-2xl border border-border bg-card p-5 sm:p-6">
            <h3 className="mb-4 text-base font-semibold">Event Participation &amp; Attendance Report</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border font-semibold uppercase tracking-wider text-muted-foreground">
                    <th className="pb-2.5 pr-4">Event</th>
                    <th className="pb-2.5 pr-4">Dept</th>
                    <th className="pb-2.5 pr-4">Category</th>
                    <th className="pb-2.5 pr-4">Status</th>
                    <th className="pb-2.5 pr-4">Registered</th>
                    <th className="pb-2.5 pr-4">Confirmed</th>
                    <th className="pb-2.5 pr-4">Attended</th>
                    <th className="pb-2.5 pr-4">Absent</th>
                    <th className="pb-2.5 pr-4">Pending</th>
                    <th className="pb-2.5 pr-4">Cancelled</th>
                    <th className="pb-2.5 pr-4">Winners</th>
                    <th className="pb-2.5">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {reports.eventRows.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2.5 pr-4 font-medium text-foreground">{r.title}</td>
                      <td className="py-2.5 pr-4">{r.departmentCode}</td>
                      <td className="py-2.5 pr-4">{r.category}</td>
                      <td className="py-2.5 pr-4">{r.status}</td>
                      <td className="py-2.5 pr-4">{r.registeredCount}</td>
                      <td className="py-2.5 pr-4">{r.confirmedCount}</td>
                      <td className="py-2.5 pr-4">{r.attendedCount}</td>
                      <td className="py-2.5 pr-4">{r.absentCount}</td>
                      <td className="py-2.5 pr-4">{r.pendingCount}</td>
                      <td className="py-2.5 pr-4">{r.cancelledCount}</td>
                      <td className="py-2.5 pr-4">{r.winnersCount}</td>
                      <td className="py-2.5">{r.hasCompletionSummary ? 'Recorded' : 'Pending'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
      {sharingEvent && (
        <EventShareDialog
          eventId={sharingEvent.eventId}
          eventTitle={sharingEvent.eventTitle}
          eventStatus={sharingEvent.eventStatus}
          recordType={sharingEvent.recordType}
          onClose={() => setSharingEvent(null)}
        />
      )}
      {publicityEvent && (
        <EventPublicityModal
          eventId={publicityEvent.eventId}
          eventTitle={publicityEvent.eventTitle}
          eventStatus={publicityEvent.eventStatus}
          onClose={() => setPublicityEvent(null)}
        />
      )}
    </div>
  )
}
