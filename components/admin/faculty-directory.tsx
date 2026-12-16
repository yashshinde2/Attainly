'use client'

import { useState } from 'react'
import Link from 'next/link'
import type { FacultyDirectoryItem } from '@/lib/server/services/admin-command'
import type { DepartmentWithCourseCount } from '@/lib/server/repositories/department-repository'

export function AdminFacultyDirectoryClient({
  items,
  total,
  page,
  pageSize,
  departments,
  filters,
}: {
  items: FacultyDirectoryItem[]
  total: number
  page: number
  pageSize: number
  departments: DepartmentWithCourseCount[]
  filters: Record<string, string>
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState('')
  const [filtersOpen, setFiltersOpen] = useState(false)

  const activeFilterEntries = Object.entries(filters).filter(
    ([key, val]) => key !== 'page' && typeof val === 'string' && val.trim() !== '',
  )

  const FILTER_LABELS: Record<string, string> = {
    q: 'Search',
    departmentId: 'Department',
    designation: 'Designation',
    qualification: 'Qualification',
    employmentStatus: 'Status',
    minExperience: 'Min Exp',
    hasContributions: 'Contributions',
  }

  const removeFilterHref = (keyToRemove: string) => {
    const p = new URLSearchParams(filters)
    p.delete(keyToRemove)
    p.delete('page')
    const qs = p.toString()
    return qs ? `/admin/faculty?${qs}` : '/admin/faculty'
  }

  const toggleSelect = (userId: string) => {
    setSelectedIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId],
    )
  }

  const toggleAllVisible = () => {
    const visibleIds = items.map((i) => i.userId)
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id))
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visibleIds.includes(id)))
    } else {
      setSelectedIds((prev) => [...new Set([...prev, ...visibleIds])])
    }
  }

  const exportSelectedDossiers = async () => {
    if (selectedIds.length === 0) return
    setExporting(true)
    setExportError('')
    try {
      const res = await fetch('/api/admin/dossiers/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetType: 'FACULTY', userIds: selectedIds }),
      })
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(err.error ?? 'Faculty dossier export failed.')
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `attainly-faculty-dossiers-${selectedIds.length}.zip`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Faculty dossier export failed.')
    } finally {
      setExporting(false)
    }
  }

  const buildPageHref = (nextPage: number) => {
    const p = new URLSearchParams(filters)
    p.set('page', String(nextPage))
    return `/admin/faculty?${p.toString()}`
  }

  return (
    <div className="mt-6 flex flex-col gap-6">
      <section className="rounded-[20px] border border-border bg-card p-5 shadow-[0_3px_6px_rgba(19,34,73,0.03)] sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-semibold">Faculty Directory</h1>
            <p className="text-xs text-muted-foreground">
              {total} {total === 1 ? 'faculty member' : 'faculty members'} matched &bull; Server-filtered &amp; paginated
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selectedIds.length > 0 && (
              <button
                type="button"
                disabled={exporting}
                onClick={exportSelectedDossiers}
                className="rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {exporting
                  ? 'Exporting PDF Dossiers…'
                  : `Export Selected Dossiers (${selectedIds.length})`}
              </button>
            )}
            <Link href="/admin/people" prefetch={false} className="rounded-xl border border-border px-3 py-1.5 text-xs font-semibold hover:bg-muted">
              Account Provisioning &rarr;
            </Link>
          </div>
        </div>
        {exportError && (
          <p role="alert" className="mb-3 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {exportError}
          </p>
        )}

        <form action="/admin/faculty" method="GET" className="rounded-[20px] border border-[var(--stroke)] bg-[var(--canvas)]/60 p-4 sm:p-5">
          <div className="grid gap-3 md:grid-cols-[1.4fr_1fr_auto] md:items-end">
            <div className="min-w-0">
              <label htmlFor="fac-q" className="block text-[15px] font-medium text-foreground">
                Search faculty
              </label>
              <input
                id="fac-q"
                name="q"
                defaultValue={filters.q ?? ''}
                placeholder="Name, email, or employee ID"
                className="mt-1.5 min-h-[46px] w-full min-w-0 rounded-[11px] border border-input bg-background px-3.5 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
              />
            </div>
            <div className="min-w-0">
              <label htmlFor="fac-dept" className="block text-[15px] font-medium text-foreground">
                Department
              </label>
              <select
                id="fac-dept"
                name="departmentId"
                defaultValue={filters.departmentId ?? ''}
                className="mt-1.5 min-h-[46px] w-full min-w-0 rounded-[11px] border border-input bg-background px-3.5 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
              >
                <option value="">All Departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.name} ({d.code})</option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setFiltersOpen((v) => !v)}
                aria-expanded={filtersOpen}
                className="inline-flex min-h-[46px] items-center gap-1.5 rounded-[11px] border border-border bg-background px-4 py-2 text-[15px] font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
              >
                More filters{activeFilterEntries.length > 0 ? ` (${activeFilterEntries.length})` : ''}
              </button>
              <button
                type="submit"
                className="min-h-[46px] rounded-[11px] bg-primary px-5 py-2 text-[15px] font-semibold text-primary-foreground hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
              >
                Apply Filters
              </button>
              <Link
                href="/admin/faculty"
                className="inline-flex min-h-[46px] items-center rounded-[11px] border border-border bg-background px-4 py-2 text-[15px] font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
              >
                Reset
              </Link>
            </div>
          </div>

          <div className={`${filtersOpen ? 'mt-4 grid' : 'hidden'} gap-3 sm:grid-cols-2 lg:grid-cols-4`}>
            <div>
              <label htmlFor="fac-desig" className="block text-[15px] font-medium text-foreground">Designation</label>
              <input
                id="fac-desig"
                name="designation"
                defaultValue={filters.designation ?? ''}
                placeholder="e.g. Professor"
                className="mt-1.5 min-h-[46px] w-full min-w-0 rounded-[11px] border border-input bg-background px-3.5 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
              />
            </div>
            <div>
              <label htmlFor="fac-qual" className="block text-[15px] font-medium text-foreground">Qualification</label>
              <input
                id="fac-qual"
                name="qualification"
                defaultValue={filters.qualification ?? ''}
                placeholder="e.g. Ph.D"
                className="mt-1.5 min-h-[46px] w-full min-w-0 rounded-[11px] border border-input bg-background px-3.5 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
              />
            </div>
            <div>
              <label htmlFor="fac-status" className="block text-[15px] font-medium text-foreground">Employment Status</label>
              <select id="fac-status" name="employmentStatus" defaultValue={filters.employmentStatus ?? ''} className="mt-1.5 min-h-[46px] w-full min-w-0 rounded-[11px] border border-input bg-background px-3.5 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]">
                <option value="">All Employment Statuses</option>
                <option value="ACTIVE">Active</option>
                <option value="ON_LEAVE">On Leave</option>
                <option value="VISITING">Visiting</option>
                <option value="INACTIVE">Inactive</option>
              </select>
            </div>
            <div>
              <label htmlFor="fac-exp" className="block text-[15px] font-medium text-foreground">Min Experience Records</label>
              <input
                id="fac-exp"
                name="minExperience"
                type="number"
                min={0}
                defaultValue={filters.minExperience ?? ''}
                placeholder="0"
                className="mt-1.5 min-h-[46px] w-full min-w-0 rounded-[11px] border border-input bg-background px-3.5 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
              />
            </div>
            <label className="inline-flex min-h-[46px] items-center gap-2 px-1 text-[15px]">
              <input type="checkbox" name="hasContributions" value="1" defaultChecked={filters.hasContributions === '1'} className="accent-indigo-600" />
              Has contributions
            </label>
          </div>
        </form>

        {activeFilterEntries.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5" aria-label="Active filters">
            {activeFilterEntries.map(([key, val]) => (
              <Link
                key={key}
                href={removeFilterHref(key)}
                className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/50 px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted"
                title={`Remove ${FILTER_LABELS[key] ?? key} filter`}
              >
                <span className="text-muted-foreground">{FILTER_LABELS[key] ?? key}:</span>
                <span className="max-w-[140px] truncate">{val}</span>
                <span aria-hidden="true" className="text-muted-foreground">&times;</span>
              </Link>
            ))}
          </div>
        )}

        {items.length === 0 ? (
          <div className="mt-6 rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
            No faculty matched the selected filters.
          </div>
        ) : (
          <>
            {/* Mobile Record Cards */}
            <div className="mt-4 flex flex-col gap-3 md:hidden">
              {items.map((f) => (
                <article key={f.userId} className="rounded-xl border border-border bg-background p-3.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <label className="flex min-w-0 items-start gap-2.5">
                      <input
                        type="checkbox"
                        aria-label={`Select ${f.name}`}
                        checked={selectedIds.includes(f.userId)}
                        onChange={() => toggleSelect(f.userId)}
                        className="mt-0.5 shrink-0 accent-indigo-600"
                      />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-foreground">{f.name}</p>
                        <p className="truncate text-muted-foreground">{f.email}</p>
                      </div>
                    </label>
                    <span className="shrink-0 rounded-full bg-indigo-500/10 px-2 py-0.5 font-semibold text-indigo-600">
                      {f.completenessPercentage}%
                    </span>
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-border/70 pt-2.5 text-[11px]">
                    <div>
                      <dt className="text-muted-foreground">Employee ID</dt>
                      <dd className="truncate font-mono text-foreground">{f.employeeId ?? '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Qualification</dt>
                      <dd className="truncate text-foreground">{f.highestQualification ?? '—'}</dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-muted-foreground">Department / Designation</dt>
                      <dd className="truncate text-foreground">
                        {f.departmentName ?? 'Unassigned'}
                        {(f.designation ?? f.employmentStatus) ? ` • ${f.designation ?? f.employmentStatus}` : ''}
                      </dd>
                    </div>
                  </dl>
                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-border/70 pt-2.5">
                    <span className="truncate text-[11px] text-muted-foreground">
                      {f.publicationsCount} pubs &bull; {f.contributionsCount} contrib
                    </span>
                    <Link
                      href={`/admin/faculty/${f.userId}`}
                      prefetch={false}
                      className="inline-flex min-h-[36px] shrink-0 items-center rounded-lg bg-indigo-500/10 px-3 py-1.5 font-semibold text-indigo-700 hover:bg-indigo-500/20 dark:text-indigo-300"
                    >
                      View Portfolio &rarr;
                    </Link>
                  </div>
                </article>
              ))}
            </div>

            {/* Desktop / Tablet Data Table */}
            <div className="mt-5 hidden overflow-x-auto md:block">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border font-semibold uppercase tracking-wider text-muted-foreground">
                    <th className="pb-3 pr-3 w-8">
                      <input
                        type="checkbox"
                        aria-label="Select all visible faculty"
                        checked={items.length > 0 && items.every((i) => selectedIds.includes(i.userId))}
                        onChange={toggleAllVisible}
                        className="accent-indigo-600"
                      />
                    </th>
                    <th className="pb-3 pr-3">Faculty Member</th>
                    <th className="pb-3 pr-3">Employee ID</th>
                    <th className="pb-3 pr-3">Department / Designation</th>
                    <th className="pb-3 pr-3">Qualification</th>
                    <th className="pb-3 pr-3">Publications</th>
                    <th className="pb-3 pr-3">Completeness</th>
                    <th className="pb-3 text-right">Portfolio</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {items.map((f) => (
                    <tr key={f.userId} className="hover:bg-muted/30">
                      <td className="py-3 pr-3">
                        <input
                          type="checkbox"
                          aria-label={`Select ${f.name}`}
                          checked={selectedIds.includes(f.userId)}
                          onChange={() => toggleSelect(f.userId)}
                          className="accent-indigo-600"
                        />
                      </td>
                      <td className="py-3 pr-3">
                        <p className="font-semibold text-foreground">{f.name}</p>
                        <p className="text-muted-foreground">{f.email}</p>
                      </td>
                      <td className="py-3 pr-3 font-mono">{f.employeeId ?? '—'}</td>
                      <td className="py-3 pr-3">
                        <p>{f.departmentName ?? 'Unassigned'}</p>
                        <p className="text-muted-foreground">{f.designation ?? f.employmentStatus}</p>
                      </td>
                      <td className="py-3 pr-3">{f.highestQualification ?? '—'}</td>
                      <td className="py-3 pr-3">{f.publicationsCount} pubs &bull; {f.contributionsCount} contrib</td>
                      <td className="py-3 pr-3 font-semibold text-indigo-600">{f.completenessPercentage}%</td>
                      <td className="py-3 text-right">
                        <Link
                          href={`/admin/faculty/${f.userId}`}
                          prefetch={false}
                          className="rounded-lg bg-indigo-500/10 px-3 py-1.5 font-semibold text-indigo-700 hover:bg-indigo-500/20 dark:text-indigo-300"
                        >
                          View Portfolio &rarr;
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {totalPages > 1 && (
          <div className="mt-5 flex items-center justify-between border-t border-border pt-4 text-xs">
            <span className="text-muted-foreground">Page {page} of {totalPages}</span>
            <div className="flex gap-2">
              {page > 1 && <Link href={buildPageHref(page - 1)} className="rounded-lg border border-border px-3 py-1.5">Previous</Link>}
              {page < totalPages && <Link href={buildPageHref(page + 1)} className="rounded-lg border border-border px-3 py-1.5">Next</Link>}
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
