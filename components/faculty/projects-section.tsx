'use client'

import { useRouter } from 'next/navigation'
import { useActionState, useState } from 'react'
import { Edit3, ExternalLink, GitBranch, Plus, RefreshCw, Star, Trash2 } from 'lucide-react'
import { formatGitHubProjectVisibility } from '@/lib/github-visibility'
import {
  refreshImportedGitHubProject,
  unlinkGitHubProjectSource,
  type RefreshImportedProjectResult,
} from '@/app/actions/github-enrichment'
import { ProjectSyncDiffPanel } from '@/components/github/project-sync-diff'
import { LinkGitHubProjectButton } from '@/components/github/link-project-modal'
import {
  addFacultyProject,
  deleteFacultyProject,
  updateFacultyProject,
  updateGitHubProjectVisibility,
  type FacultyProjectActionState,
} from '@/app/actions/faculty-projects'

export interface FacultyProjectRow {
  id: string
  title: string
  description: string | null
  teamMembers: string | null
  techStack: string[]
  outcomes: string | null
  repositoryUrl: string | null
  evidenceUrl: string | null
  startDate: string | null
  endDate: string | null
  githubSource: {
    id: string
    repoName: string
    visibilityState: string
    isFeatured: boolean
    includeInResume: boolean
    availabilityState: string
    isUnlinked?: boolean
  } | null
}

const initialState: FacultyProjectActionState = { status: 'idle', message: '' }

const fieldCls =
  'mt-1 w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30'
const labelCls = 'block text-[11px] font-medium text-muted-foreground'

export function FacultyProjectsSection({ projects }: { projects: FacultyProjectRow[] }) {
  const router = useRouter()
  const [addState, addAction, addPending] = useActionState(addFacultyProject, initialState)
  const [editState, editAction, editPending] = useActionState(updateFacultyProject, initialState)
  const [delState, delAction] = useActionState(deleteFacultyProject, initialState)
  const [visState, visAction, visPending] = useActionState(updateGitHubProjectVisibility, initialState)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [refreshingId, setRefreshingId] = useState<string | null>(null)
  const [refreshMsg, setRefreshMsg] = useState<string | null>(null)
  const [pendingDiff, setPendingDiff] = useState<{
    sourceId: string
    res: RefreshImportedProjectResult
  } | null>(null)

  async function handleCheckUpdates(sourceId: string) {
    setRefreshingId(sourceId)
    setRefreshMsg(null)
    setPendingDiff(null)
    try {
      const res = await refreshImportedGitHubProject(sourceId)
      if (!res.ok) {
        setRefreshMsg(res.error || 'Unable to check for updates.')
      } else if (res.availabilityState === 'UNAVAILABLE') {
        setRefreshMsg(res.warnings?.[0] || 'Repository is no longer publicly available. Local project preserved.')
      } else {
        setPendingDiff({ sourceId, res })
      }
    } finally {
      setRefreshingId(null)
    }
  }

  return (
    <section className="rounded-2xl border border-border bg-card p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold text-foreground">Faculty Projects</h1>
          <p className="text-xs text-muted-foreground">
            Manage manual and imported projects, visibility, featured items, and Academic CV inclusion.
          </p>
        </div>
        <span className="rounded-full bg-muted px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
          {projects.length} {projects.length === 1 ? 'Project' : 'Projects'}
        </span>
      </div>

      {/* Add Manual Project */}
      <form action={addAction} className="grid gap-3 rounded-xl border border-border bg-muted/20 p-4 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <label htmlFor="fp-title" className={labelCls}>Project Title *</label>
          <input id="fp-title" name="title" required className={fieldCls} placeholder="Institutional Analytics Engine" />
        </div>
        <div>
          <label htmlFor="fp-team" className={labelCls}>Collaborators / Team</label>
          <input id="fp-team" name="teamMembers" className={fieldCls} placeholder="Dr. A. Rao, Ms. P. Nair" />
        </div>
        <div>
          <label htmlFor="fp-tech" className={labelCls}>Tech Stack (comma-separated)</label>
          <input id="fp-tech" name="techStack" className={fieldCls} placeholder="Python, PostgreSQL, Next.js" />
        </div>
        <div>
          <label htmlFor="fp-repo" className={labelCls}>Repository URL</label>
          <input id="fp-repo" name="repositoryUrl" type="url" className={fieldCls} placeholder="https://github.com/..." />
        </div>
        <div>
          <label htmlFor="fp-ev" className={labelCls}>Demo / Evidence URL</label>
          <input id="fp-ev" name="evidenceUrl" type="url" className={fieldCls} placeholder="https://..." />
        </div>
        <div>
          <label htmlFor="fp-start" className={labelCls}>Start Date</label>
          <input id="fp-start" name="startDate" type="date" className={fieldCls} />
        </div>
        <div>
          <label htmlFor="fp-end" className={labelCls}>End Date</label>
          <input id="fp-end" name="endDate" type="date" className={fieldCls} />
        </div>
        <div>
          <label htmlFor="fp-out" className={labelCls}>Outcomes</label>
          <input id="fp-out" name="outcomes" className={fieldCls} placeholder="Deployed in 3 labs" />
        </div>
        <div className="sm:col-span-3">
          <label htmlFor="fp-desc" className={labelCls}>Description</label>
          <textarea id="fp-desc" name="description" rows={2} className={fieldCls} />
        </div>
        <div className="sm:col-span-3 flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={addPending}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-60"
          >
            <Plus size={14} /> {addPending ? 'Adding...' : 'Add Project'}
          </button>
          {addState.message && (
            <p className={`text-xs ${addState.status === 'error' ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-300'}`}>
              {addState.message}
            </p>
          )}
        </div>
      </form>

      {(editState.message || delState.message || visState.message || refreshMsg) && (
        <p className="text-xs text-muted-foreground">
          {refreshMsg || editState.message || delState.message || visState.message}
        </p>
      )}

      {/* List */}
      {projects.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
          No projects recorded yet. Add a project above or import an owned public repository when GitHub is enabled.
        </div>
      ) : (
        <div id="projects-list" className="scroll-mt-24 space-y-3">
          {projects.map((p) => (
            <article key={p.id} id={`project-${p.id}`} className="scroll-mt-24 rounded-xl border border-border bg-background p-4 space-y-3 transition-colors target:bg-primary/5 target:ring-2 target:ring-primary/40">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold text-foreground">{p.title}</h2>
                    {p.githubSource && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-foreground">
                        <GitBranch size={10} /> {p.githubSource.repoName}
                        {p.githubSource.isUnlinked ? ' (Unlinked)' : ''}
                      </span>
                    )}
                    {p.githubSource?.isFeatured && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                        <Star size={10} /> Featured
                      </span>
                    )}
                    {p.githubSource && (
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                        {formatGitHubProjectVisibility(p.githubSource.visibilityState)}
                      </span>
                    )}
                  </div>
                  {p.description && <p className="text-xs text-muted-foreground">{p.description}</p>}
                  {p.techStack.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {p.techStack.map((t) => (
                        <span key={t} className="rounded-md bg-muted/70 px-2 py-0.5 text-[10px] text-foreground">
                          {t}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-3 pt-1 text-[11px]">
                    {p.repositoryUrl && (
                      <a href={p.repositoryUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                        Repository <ExternalLink size={11} />
                      </a>
                    )}
                    {p.evidenceUrl && (
                      <a href={p.evidenceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                        Demo / Evidence <ExternalLink size={11} />
                      </a>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {(!p.githubSource || p.githubSource.isUnlinked) && (
                    <LinkGitHubProjectButton
                      target="FACULTY"
                      projectId={p.id}
                      projectTitle={p.title}
                      label={p.githubSource?.isUnlinked ? 'Relink GitHub' : 'Link GitHub'}
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => setEditingId(editingId === p.id ? null : p.id)}
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-border px-2.5 text-[11px] font-medium hover:bg-muted"
                  >
                    <Edit3 size={12} /> {editingId === p.id ? 'Cancel' : 'Edit'}
                  </button>
                  <form action={delAction}>
                    <input type="hidden" name="id" value={p.id} />
                    <button
                      type="submit"
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-destructive/30 px-2.5 text-[11px] font-medium text-destructive hover:bg-destructive/10"
                    >
                      <Trash2 size={12} /> Remove
                    </button>
                  </form>
                </div>
              </div>

              {p.githubSource && !p.githubSource.isUnlinked && (
                <form action={visAction} className="flex flex-wrap items-center gap-3 rounded-lg border border-border/70 bg-muted/20 px-3 py-2 text-[11px]">
                  <input type="hidden" name="sourceId" value={p.githubSource.id} />
                  <label className="inline-flex items-center gap-1.5">
                    <span>Visibility:</span>
                    <select
                      name="visibilityState"
                      defaultValue={p.githubSource.visibilityState}
                      className="rounded-lg border border-border bg-background px-2 py-1 text-[11px]"
                    >
                      <option value="PRIVATE_REVIEW">Private Review</option>
                      <option value="PROFILE_VISIBLE">Profile Visible</option>
                    </select>
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      name="includeInResume"
                      value="true"
                      defaultChecked={p.githubSource.includeInResume}
                    />
                    Include in Academic CV
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      name="isFeatured"
                      value="true"
                      defaultChecked={p.githubSource.isFeatured}
                    />
                    Featured
                  </label>
                  <button
                    type="submit"
                    disabled={visPending}
                    className="rounded-lg border border-border bg-background px-2.5 py-1 text-[11px] font-medium hover:bg-muted disabled:opacity-60"
                  >
                    Save Visibility
                  </button>
                  <button
                    type="button"
                    disabled={refreshingId === p.githubSource.id}
                    onClick={() => void handleCheckUpdates(p.githubSource!.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 text-[11px] font-medium hover:bg-muted disabled:opacity-60"
                  >
                    <RefreshCw size={11} className={refreshingId === p.githubSource.id ? 'animate-spin' : ''} />
                    {p.githubSource.availabilityState === 'UNAVAILABLE' ? 'Retry Check' : 'Check for Updates'}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!window.confirm('Unlink this repository? Your local project and privacy setting will be preserved.')) return
                      const out = await unlinkGitHubProjectSource(p.githubSource!.id)
                      setRefreshMsg(out.ok ? 'Repository unlinked. Local project and privacy preserved.' : out.error || 'Unable to unlink.')
                      if (out.ok) router.refresh()
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-destructive/30 bg-background px-2.5 py-1 text-[11px] font-medium text-destructive hover:bg-destructive/10"
                  >
                    Unlink
                  </button>
                </form>
              )}

              {pendingDiff && p.githubSource && pendingDiff.sourceId === p.githubSource.id && (
                <ProjectSyncDiffPanel
                  sourceId={pendingDiff.sourceId}
                  result={pendingDiff.res}
                  onApplied={(msg) => {
                    setRefreshMsg(msg)
                    setPendingDiff(null)
                  }}
                  onCancel={() => setPendingDiff(null)}
                />
              )}

              {editingId === p.id && (
                <form action={editAction} className="grid gap-3 rounded-lg border border-border bg-muted/10 p-3 sm:grid-cols-3">
                  <input type="hidden" name="id" value={p.id} />
                  <div className="sm:col-span-2">
                    <label className={labelCls}>Title *</label>
                    <input name="title" required defaultValue={p.title} className={fieldCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Team</label>
                    <input name="teamMembers" defaultValue={p.teamMembers ?? ''} className={fieldCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Tech Stack</label>
                    <input name="techStack" defaultValue={p.techStack.join(', ')} className={fieldCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Repository URL</label>
                    <input name="repositoryUrl" type="url" defaultValue={p.repositoryUrl ?? ''} className={fieldCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Evidence URL</label>
                    <input name="evidenceUrl" type="url" defaultValue={p.evidenceUrl ?? ''} className={fieldCls} />
                  </div>
                  <div className="sm:col-span-3">
                    <label className={labelCls}>Description</label>
                    <textarea name="description" rows={2} defaultValue={p.description ?? ''} className={fieldCls} />
                  </div>
                  <div className="sm:col-span-3 flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={editPending}
                      className="rounded-xl bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-60"
                    >
                      {editPending ? 'Saving...' : 'Save Changes'}
                    </button>
                  </div>
                </form>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  )
}
