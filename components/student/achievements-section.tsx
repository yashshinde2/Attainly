'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useActionState, useRef, useState } from 'react'
import { Edit3, Plus, Search, Share2, X } from 'lucide-react'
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
import { getAchievementFormRule } from '@/lib/classifications/form-rules'
import { SmartSelect } from '@/components/ui/smart-select'
import { UnsavedChangesDialog, useUnsavedChangesGuard } from '@/components/shared/form-experience'
import {
  addStudentAchievement,
  deleteStudentAchievement,
  updateStudentAchievement,
  type StudentActionState,
} from '@/app/actions/student'
import type { Achievement, AchievementCategoryConfig } from '@/generated/prisma/client'
import {
  ACCREDITATION_CRITERIA,
  ActionMessage,
  ConfirmDeleteForm,
  DocumentPreviewLink,
  MultiDocumentUploadField,
  ReviewerFeedbackBanner,
  StudentSectionHeader,
  VerificationBadge,
  studentFieldClass,
  studentLabelClass,
} from './shared-ui'
import {
  DuplicateRecordSuggestionBanner,
  FormDraftBanner,
} from '@/components/shared/smart-evidence-uploader'
import {
  AchievementEvidenceWizard,
  type AchievementDraftSummary,
  type HydratedAchievementDraft,
} from './achievement-evidence-wizard'
import { AchievementEvidenceManagerModal } from './achievement-evidence-manager-modal'
import { RecordShareDialog } from '@/components/shared/record-share-dialog'

const initialState: StudentActionState = { status: 'idle', message: '' }

function formatSavedTimestampUtc(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)} UTC`
}

function buildAchievementsHref(params: {
  page?: number
  category?: string
  status?: string
  q?: string
}): string {
  const sp = new URLSearchParams()
  if (params.page && params.page > 1) sp.set('page', String(params.page))
  if (params.category) sp.set('category', params.category)
  if (params.status && params.status !== 'ALL') sp.set('status', params.status)
  if (params.q?.trim()) sp.set('q', params.q.trim())
  const qs = sp.toString()
  return qs ? `/student/achievements?${qs}` : '/student/achievements'
}

export function StudentAchievementsSection({
  items,
  total,
  page,
  pageSize,
  categories,
  activeCategoryCode,
  activeStatus = 'ALL',
  activeQuery = '',
  achievementEvidenceEnabled = false,
  initialDrafts = [],
}: {
  items: Achievement[]
  total: number
  page: number
  pageSize: number
  categories: AchievementCategoryConfig[]
  activeCategoryCode?: string
  activeStatus?: 'ALL' | 'VERIFIED' | 'PENDING' | 'REJECTED'
  activeQuery?: string
  achievementEvidenceEnabled?: boolean
  initialDrafts?: AchievementDraftSummary[]
}) {
  const router = useRouter()
  const [addState, addAction, addPending] = useActionState(addStudentAchievement, initialState)
  const [editState, editAction, editPending] = useActionState(updateStudentAchievement, initialState)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [managingEvidenceId, setManagingEvidenceId] = useState<string | null>(null)
  const [sharingItem, setSharingItem] = useState<Achievement | null>(null)

  const defaultCatCode =
    activeCategoryCode && categories.some((c) => c.code === activeCategoryCode)
      ? activeCategoryCode
      : (categories[0]?.code ?? 'TECHNICAL')
  const [selectedCatCode, setSelectedCatCode] = useState(defaultCatCode)
  const [selectedSubcategory, setSelectedSubcategory] = useState('')
  const [selectedTeamType, setSelectedTeamType] = useState('INDIVIDUAL')
  const [showAddForm, setShowAddForm] = useState(
    items.length === 0 &&
      initialDrafts.length === 0 &&
      !activeCategoryCode &&
      activeStatus === 'ALL' &&
      !activeQuery,
  )
  const [resumedDraft, setResumedDraft] = useState<HydratedAchievementDraft | null>(null)
  const [loadingDraftId, setLoadingDraftId] = useState<string | null>(null)
  const [draftActionError, setDraftActionError] = useState<string | null>(null)
  const [searchInput, setSearchInput] = useState(activeQuery)
  const [draftTitle, setDraftTitle] = useState('')
  const [wizardBusy, setWizardBusy] = useState(false)
  const [wizardDirty, setWizardDirty] = useState(false)
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false)
  const addFormRef = useRef<HTMLFormElement>(null)
  const isAddFormDirty =
    showAddForm &&
    (achievementEvidenceEnabled
      ? wizardDirty
      : draftTitle.trim().length > 0 && addState.status !== 'success')
  useUnsavedChangesGuard(isAddFormDirty)
  const formRule = getAchievementFormRule(selectedCatCode)

  const categoryOptions = buildAchievementCategoryOptions(categories, { forNewRecord: true })
  const activeCategoryOpt = categoryOptions.find((c) => c.code === selectedCatCode)
  const subcategoryOptions = resolveChildSubcategoryOptions(activeCategoryOpt)
  const pathOptions = buildHierarchicalCategoryPathOptions(categoryOptions)
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const filteredItems = items

  function navigateFilters(next: { page?: number; category?: string; status?: string; q?: string }) {
    router.push(
      buildAchievementsHref({
        page: next.page ?? 1,
        category: next.category !== undefined ? next.category : activeCategoryCode,
        status: next.status !== undefined ? next.status : activeStatus,
        q: next.q !== undefined ? next.q : searchInput,
      }),
    )
  }

  return (
    <div className="rounded-[20px] border border-[var(--stroke)] bg-[var(--surface)] p-5 shadow-[0_3px_6px_rgba(19,34,73,0.03)] sm:p-7">
      <StudentSectionHeader
        title="Achievements & Co-Curricular Claims"
        description="Log technical events, hackathons, sports, cultural, leadership, and social service milestones with supporting evidence."
        badge={`${total} Total`}
        action={
          <button
            type="button"
            aria-expanded={showAddForm}
            disabled={showAddForm && achievementEvidenceEnabled && wizardBusy}
            onClick={() => {
              if (showAddForm && achievementEvidenceEnabled && wizardBusy) return
              if (showAddForm && isAddFormDirty) {
                setConfirmDiscardOpen(true)
                return
              }
              setShowAddForm((v) => !v)
            }}
            className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[var(--ink)] px-4 text-[15px] font-semibold text-[var(--surface)] transition hover:bg-[#394edb] hover:text-white disabled:opacity-50"
          >
            {showAddForm ? <X size={16} /> : <Plus size={16} />}
            {showAddForm ? 'Close Form' : 'Log Achievement'}
          </button>
        }
      />

      <UnsavedChangesDialog
        open={confirmDiscardOpen}
        onContinue={() => setConfirmDiscardOpen(false)}
        onDiscard={() => {
          setConfirmDiscardOpen(false)
          setDraftTitle('')
          setSelectedSubcategory('')
          setWizardDirty(false)
          setResumedDraft(null)
          setShowAddForm(false)
        }}
      />

      {/* Saved Drafts Workspace (Sprint 7.2.1 A03) */}
      {achievementEvidenceEnabled && initialDrafts.length > 0 && !showAddForm && (
        <section aria-label="Saved achievement drafts" className="mb-5 rounded-xl border border-border bg-muted/15 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Saved Drafts ({initialDrafts.length})
            </h2>
          </div>
          {draftActionError && (
            <p role="alert" className="text-xs text-destructive">{draftActionError}</p>
          )}
          <ul className="divide-y divide-border rounded-lg border border-border bg-background">
            {initialDrafts.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-foreground">{d.title || 'Untitled Draft'}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {d.organizer ? `${d.organizer} · ` : ''}
                    Saved {formatSavedTimestampUtc(d.lastSavedAt)}
                    {d.primaryCertificateDocumentId ? ' · Certificate attached' : ' · Certificate pending'}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={loadingDraftId === d.id}
                    onClick={async () => {
                      setLoadingDraftId(d.id)
                      setDraftActionError(null)
                      try {
                        const res = await fetch(`/api/achievements/drafts/${encodeURIComponent(d.id)}`)
                        const json = (await res.json()) as { draft?: HydratedAchievementDraft; error?: string }
                        if (!res.ok || !json.draft) throw new Error(json.error || 'Unable to load draft.')
                        setResumedDraft(json.draft)
                        setShowAddForm(true)
                      } catch (err) {
                        setDraftActionError(err instanceof Error ? err.message : 'Unable to load draft.')
                      } finally {
                        setLoadingDraftId(null)
                      }
                    }}
                    className="rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
                  >
                    {loadingDraftId === d.id ? 'Loading…' : 'Continue Draft'}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!window.confirm(`Discard draft "${d.title || 'Untitled Draft'}"?`)) return
                      setDraftActionError(null)
                      const res = await fetch(
                        `/api/achievements/drafts/${encodeURIComponent(d.id)}?expectedVersion=${encodeURIComponent(String(d.version))}`,
                        { method: 'DELETE' },
                      )
                      if (!res.ok) {
                        const json = (await res.json().catch(() => ({}))) as { error?: string }
                        setDraftActionError(json.error || 'Unable to discard draft.')
                        return
                      }
                      router.refresh()
                    }}
                    className="rounded-lg border border-destructive/30 px-2.5 py-1 text-[11px] font-medium text-destructive hover:bg-destructive/10"
                  >
                    Discard
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Add Achievement Form */}
      {showAddForm && achievementEvidenceEnabled && (
        <AchievementEvidenceWizard
          key={resumedDraft?.id ?? 'new'}
          categories={categories}
          initialDrafts={initialDrafts}
          initialHydratedDraft={resumedDraft}
          onBusyChange={setWizardBusy}
          onDirtyChange={setWizardDirty}
          onRequestClose={() => {
            if (wizardBusy) return
            if (wizardDirty) {
              setConfirmDiscardOpen(true)
              return
            }
            setResumedDraft(null)
            setShowAddForm(false)
          }}
          onClose={() => {
            setWizardDirty(false)
            setResumedDraft(null)
            setShowAddForm(false)
          }}
        />
      )}
      {showAddForm && !achievementEvidenceEnabled && (
      <form ref={addFormRef} action={addAction} className="mb-6 grid gap-4 rounded-xl border border-border bg-muted/20 p-4 sm:grid-cols-3">
        <input type="hidden" name="category" value={mapConfigToLegacyCategory(selectedCatCode)} />

        <FormDraftBanner
          draftKey="student-achievement"
          formRef={addFormRef}
          clearWhenSuccess={addState.status === 'success'}
        />

        <p className="sm:col-span-3 rounded-lg border border-border/70 bg-background/70 px-3 py-2 text-xs text-muted-foreground">
          {formRule.guidance}
        </p>

        <div className="sm:col-span-2">
          <label htmlFor="ach-title" className={studentLabelClass}>Achievement / Event Title</label>
          <input
            id="ach-title"
            name="title"
            required
            value={draftTitle}
            onChange={(e) => setDraftTitle(e.target.value)}
            className={studentFieldClass}
            placeholder={formRule.titlePlaceholder}
          />
        </div>
        <div>
          <label htmlFor="ach-date" className={studentLabelClass}>Activity Date</label>
          <input id="ach-date" name="awardedAt" type="date" className={studentFieldClass} />
        </div>

        <DuplicateRecordSuggestionBanner type="ACHIEVEMENT" title={draftTitle} />

        <div>
          <label htmlFor="ach-cat-code" className={studentLabelClass}>Category</label>
          <SmartSelect
            id="ach-cat-code"
            name="categoryCode"
            ariaLabel="Achievement category"
            value={selectedCatCode}
            onChange={(nextCode, opt) => {
              if (!nextCode) return
              // Handle direct parent -> child path selection (e.g. "Sports → Cricket")
              const pathMatch = opt as { targetCategoryCode?: string; targetSubcategory?: string } | undefined
              if (pathMatch?.targetCategoryCode && pathMatch?.targetSubcategory) {
                setSelectedCatCode(pathMatch.targetCategoryCode)
                setSelectedSubcategory(pathMatch.targetSubcategory)
                return
              }
              const nextCat = categoryOptions.find((c) => c.code === nextCode)
              setSelectedCatCode(nextCode)
              // Keep existing child subcategory only if still valid under new parent; otherwise clear explicitly
              if (
                selectedSubcategory &&
                !(nextCat?.subcategories ?? []).some((s) => s.toLowerCase() === selectedSubcategory.toLowerCase())
              ) {
                setSelectedSubcategory('')
              }
            }}
            options={[...categoryOptions, ...pathOptions]}
            groups={ACHIEVEMENT_DISCOVERY_GROUPS}
            placeholder="Select category…"
            searchPlaceholder="Search category or subcategory…"
            recentScopeKey="student:achievement-category"
          />
        </div>

        <div>
          <label htmlFor="ach-subcat" className={studentLabelClass}>Subcategory</label>
          <SmartSelect
            id="ach-subcat"
            name="subcategory"
            ariaLabel="Achievement subcategory"
            value={selectedSubcategory}
            onChange={(nextSub) => setSelectedSubcategory(nextSub)}
            options={subcategoryOptions}
            allowClear
            placeholder={subcategoryOptions.length > 0 ? 'Select subcategory…' : 'No subcategories configured'}
            searchPlaceholder="Search subcategory…"
            disabled={subcategoryOptions.length === 0}
          />
        </div>

        <div>
          <label htmlFor="ach-level" className={studentLabelClass}>Participation Level</label>
          <select id="ach-level" name="participationLevel" className={studentFieldClass}>
            {PARTICIPATION_LEVEL_OPTIONS.map((lvl) => (
              <option key={lvl.code} value={lvl.businessValue}>{lvl.label}</option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="ach-status" className={studentLabelClass}>Outcome Status</label>
          <select id="ach-status" name="status" className={studentFieldClass}>
            <option value="WINNER">Winner / Ranked</option>
            <option value="PARTICIPATION">Participation</option>
          </select>
        </div>

        <div>
          <label htmlFor="ach-result" className={studentLabelClass}>Result / Position</label>
          <input id="ach-result" name="result" className={studentFieldClass} placeholder="e.g. 1st Place / Top 5" />
        </div>

        <div>
          <label htmlFor="ach-organizer" className={studentLabelClass}>Organizer</label>
          <input id="ach-organizer" name="organizer" className={studentFieldClass} placeholder="e.g. Ministry of Education / IEEE" />
        </div>

        <div>
          <label htmlFor="ach-team-type" className={studentLabelClass}>Participation Mode</label>
          <select
            id="ach-team-type"
            name="teamType"
            value={selectedTeamType}
            onChange={(e) => setSelectedTeamType(e.target.value)}
            className={studentFieldClass}
          >
            <option value="INDIVIDUAL">Individual</option>
            <option value="TEAM">Team</option>
          </select>
        </div>

        {selectedTeamType === 'TEAM' && (
          <div>
            <label htmlFor="ach-team-name" className={studentLabelClass}>Team Name</label>
            <input id="ach-team-name" name="teamName" className={studentFieldClass} placeholder="Team Alpha" />
          </div>
        )}

        <div>
          <label htmlFor="ach-role" className={studentLabelClass}>Your Role</label>
          <input id="ach-role" name="role" className={studentFieldClass} placeholder="e.g. Team Lead / Backend Developer" />
        </div>

        <div className="sm:col-span-2">
          <label htmlFor="ach-criterion" className={studentLabelClass}>Accreditation Criterion (Optional)</label>
          <select id="ach-criterion" name="criterionCode" className={studentFieldClass}>
            <option value="">None</option>
            {ACCREDITATION_CRITERIA.map((c) => (
              <option key={c.code} value={c.code}>{c.label}</option>
            ))}
          </select>
        </div>

        <div className="sm:col-span-3">
          <label htmlFor="ach-desc" className={studentLabelClass}>Description</label>
          <textarea id="ach-desc" name="description" rows={2} className={studentFieldClass} placeholder="Key contributions and impact..." />
        </div>

        <div className="sm:col-span-3">
          <MultiDocumentUploadField id="ach-docs" name="documentUrls" />
        </div>

        <div className="sm:col-span-3 flex items-center gap-3">
          <button
            type="submit"
            disabled={addPending}
            className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-60"
          >
            <Plus size={14} /> {addPending ? 'Submitting…' : 'Add Achievement'}
          </button>
          <ActionMessage state={addState} />
        </div>
      </form>
      )}

      {/* Search, Status & Category Filters */}
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            navigateFilters({ q: searchInput })
          }}
          className="relative flex min-w-[220px] flex-1 items-center gap-2"
        >
          <div className="relative flex-1">
            <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--subtle)]" />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Filter achievements by title or organizer…"
              aria-label="Filter achievements"
              className="min-h-[46px] w-full rounded-[11px] border border-[var(--stroke)] bg-[var(--surface)] pl-10 pr-3 text-base text-[var(--ink)] outline-none focus-visible:border-[var(--focus)] focus-visible:ring-2 focus-visible:ring-[var(--focus)]/25"
            />
          </div>
          <button type="submit" className="min-h-[46px] rounded-[11px] border border-[var(--stroke)] bg-[var(--surface)] px-4 text-[15px] font-semibold text-[var(--ink)] hover:bg-[var(--canvas)]">
            Search
          </button>
        </form>

        <select
          aria-label="Filter by verification status"
          value={activeStatus}
          onChange={(e) => navigateFilters({ status: e.target.value })}
          className="min-h-[46px] rounded-[11px] border border-[var(--stroke)] bg-[var(--surface)] px-3.5 text-[15px] font-medium text-[var(--ink)] outline-none focus-visible:border-[var(--focus)] focus-visible:ring-2 focus-visible:ring-[var(--focus)]/25"
        >
          <option value="ALL">All Statuses</option>
          <option value="VERIFIED">Verified</option>
          <option value="PENDING">Pending</option>
          <option value="REJECTED">Needs Changes</option>
        </select>

        <select
          aria-label="Filter by category"
          value={activeCategoryCode ?? ''}
          onChange={(e) => navigateFilters({ category: e.target.value })}
          className="min-h-[46px] rounded-[11px] border border-[var(--stroke)] bg-[var(--surface)] px-3.5 text-[15px] font-medium text-[var(--ink)] outline-none focus-visible:border-[var(--focus)] focus-visible:ring-2 focus-visible:ring-[var(--focus)]/25"
        >
          <option value="">All Categories</option>
          {categories.map((c) => (
            <option key={c.code} value={c.code}>{c.name}</option>
          ))}
        </select>

        {(activeCategoryCode || activeStatus !== 'ALL' || activeQuery) && (
          <Link
            href="/student/achievements"
            prefetch={false}
            onClick={() => setSearchInput('')}
            className="inline-flex min-h-[46px] items-center rounded-[11px] border border-[var(--stroke)] px-4 text-[15px] font-medium text-[var(--subtle)] hover:text-[var(--ink)]"
          >
            Reset
          </Link>
        )}
      </div>

      {/* Paginated List */}
      <div className="divide-y divide-border">
        {filteredItems.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">No achievements found for this filter.</p>
        ) : (
          filteredItems.map((item) =>
            editingId === item.id ? (
              <form key={item.id} action={editAction} className="grid gap-3 py-4 sm:grid-cols-3">
                <input type="hidden" name="id" value={item.id} />
                <input type="hidden" name="expectedVersion" value={item.version} />
                <input type="hidden" name="category" value={item.category} />
                <input type="hidden" name="categoryCode" value={item.categoryCode ?? item.category} />
                <input name="title" defaultValue={item.title} required className={studentFieldClass} />
                <select name="status" defaultValue={item.status} className={studentFieldClass}>
                  <option value="WINNER">Winner</option>
                  <option value="PARTICIPATION">Participation</option>
                </select>
                <input name="result" defaultValue={item.result ?? ''} placeholder="Result" className={studentFieldClass} />
                <input name="organizer" defaultValue={item.organizer ?? ''} placeholder="Organizer" className={studentFieldClass} />
                <input name="role" defaultValue={item.role ?? ''} placeholder="Role" className={studentFieldClass} />
                <input
                  name="awardedAt"
                  type="date"
                  defaultValue={item.awardedAt ? new Date(item.awardedAt).toISOString().slice(0, 10) : ''}
                  className={studentFieldClass}
                />
                <textarea name="description" defaultValue={item.description ?? ''} rows={2} className={`${studentFieldClass} sm:col-span-3`} />
                <div className="sm:col-span-3">
                  <MultiDocumentUploadField id={`edit-ach-docs-${item.id}`} name="documentUrls" defaultUrls={item.documentUrls} />
                </div>
                <div className="sm:col-span-3 flex items-center gap-2">
                  <button type="submit" disabled={editPending} className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground">
                    {editPending ? 'Saving…' : 'Save Changes'}
                  </button>
                  <button type="button" onClick={() => setEditingId(null)} className="rounded-lg border border-border px-3 py-1.5 text-xs">
                    Cancel
                  </button>
                  <ActionMessage state={editState} />
                </div>
              </form>
            ) : (
              <div key={item.id} className="py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-foreground">{item.title}</h3>
                      <VerificationBadge status={item.verificationStatus} verifiedAt={item.verifiedAt} rejectionReason={item.rejectionReason} />
                      <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium">
                        {item.categoryCode ?? item.category} {item.subcategory ? `• ${item.subcategory}` : ''}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {[
                        item.participationLevel,
                        item.result,
                        item.organizer && `Organizer: ${item.organizer}`,
                        item.role && `Role: ${item.role}`,
                        item.awardedAt && new Date(item.awardedAt).toLocaleDateString('en-GB', { timeZone: 'UTC' }),
                      ]
                        .filter(Boolean)
                        .join(' • ')}
                    </p>
                    {item.description && <p className="mt-1 text-xs text-foreground/80">{item.description}</p>}
                    {item.documentUrls.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-3">
                        {item.documentUrls.map((url, idx) => (
                          <DocumentPreviewLink key={url} fileUrl={url} label={`Evidence ${idx + 1}`} />
                        ))}
                      </div>
                    )}
                    <ReviewerFeedbackBanner status={item.verificationStatus} rejectionReason={item.rejectionReason} />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {achievementEvidenceEnabled && (
                      <button
                        type="button"
                        onClick={() => setManagingEvidenceId(item.id)}
                        className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium ${
                          item.verificationStatus === 'REJECTED'
                            ? 'bg-amber-500/15 text-amber-800 hover:bg-amber-500/25 dark:text-amber-300'
                            : 'border border-border text-foreground hover:bg-muted'
                        }`}
                      >
                        {item.verificationStatus === 'REJECTED' ? 'Fix & Resubmit' : 'Manage Evidence'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={item.verificationStatus !== 'VERIFIED'}
                      title={
                        item.verificationStatus !== 'VERIFIED'
                          ? 'Only verified achievements can be shared publicly.'
                          : 'Share verified credential'
                      }
                      onClick={() => {
                        if (item.verificationStatus === 'VERIFIED') setSharingItem(item)
                      }}
                      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium ${
                        item.verificationStatus === 'VERIFIED'
                          ? 'bg-[#132249]/10 text-[#132249] hover:bg-[#132249]/15 dark:bg-slate-800 dark:text-slate-100'
                          : 'cursor-not-allowed border border-border text-muted-foreground opacity-50'
                      }`}
                    >
                      <Share2 size={12} aria-hidden="true" /> Share
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(item.id)}
                      title={item.verificationStatus === 'VERIFIED' ? 'Editing a verified achievement sends it back for reverification.' : undefined}
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-500/10"
                    >
                      <Edit3 size={12} /> Edit
                    </button>
                    <ConfirmDeleteForm
                      id={item.id}
                      onDelete={async (fd) => {
                        const res = await deleteStudentAchievement(initialState, fd)
                        if (res.status === 'success') {
                          router.refresh()
                        }
                        return res
                      }}
                      itemLabel={item.title}
                    />
                  </div>
                </div>
              </div>
            ),
          )
        )}
      </div>

      {/* Server-side Pagination */}
      {totalPages > 1 && (
        <div className="mt-5 flex items-center justify-between border-t border-border pt-4 text-xs">
          <span className="text-muted-foreground">
            Page {page} of {totalPages}
          </span>
          <div className="flex gap-2">
            {page > 1 && (
              <Link
                href={buildAchievementsHref({ page: page - 1, category: activeCategoryCode, status: activeStatus, q: activeQuery })}
                className="rounded-lg border border-border px-3 py-1.5 font-medium hover:bg-muted"
              >
                Previous
              </Link>
            )}
            {page < totalPages && (
              <Link
                href={buildAchievementsHref({ page: page + 1, category: activeCategoryCode, status: activeStatus, q: activeQuery })}
                className="rounded-lg border border-border px-3 py-1.5 font-medium hover:bg-muted"
              >
                Next
              </Link>
            )}
          </div>
        </div>
      )}
      {managingEvidenceId && (
        <AchievementEvidenceManagerModal
          achievementId={managingEvidenceId}
          onClose={() => setManagingEvidenceId(null)}
        />
      )}
      {sharingItem && (
        <RecordShareDialog
          recordType="STUDENT_ACHIEVEMENT"
          recordId={sharingItem.id}
          recordTitle={sharingItem.title}
          verificationStatus={sharingItem.verificationStatus}
          onClose={() => setSharingItem(null)}
        />
      )}
    </div>
  )
}
