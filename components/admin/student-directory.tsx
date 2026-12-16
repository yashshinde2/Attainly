'use client'

import Link from 'next/link'
import { useState } from 'react'
import { Download } from 'lucide-react'
import type { StudentDirectoryItem } from '@/lib/server/services/admin-command'
import type { DepartmentWithCourseCount, CourseWithDepartment } from '@/lib/server/repositories/department-repository'

export function AdminStudentDirectoryClient({
  items,
  total,
  page,
  pageSize,
  departments,
  courses,
  filters,
}: {
  items: StudentDirectoryItem[]
  total: number
  page: number
  pageSize: number
  departments: DepartmentWithCourseCount[]
  courses: CourseWithDepartment[]
  filters: Record<string, string>
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [exporting, setExporting] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  const activeFilterEntries = Object.entries(filters).filter(
    ([key, val]) => key !== 'page' && typeof val === 'string' && val.trim() !== '',
  )

  const FILTER_LABELS: Record<string, string> = {
    q: 'Search',
    departmentId: 'Department',
    courseId: 'Program',
    batchYear: 'Batch',
    semester: 'Semester',
    academicStatus: 'Status',
    placementStatus: 'Placement',
    completenessBand: 'Completeness',
  }

  const removeFilterHref = (keyToRemove: string) => {
    const p = new URLSearchParams(filters)
    p.delete(keyToRemove)
    p.delete('page')
    const qs = p.toString()
    return qs ? `/admin/students?${qs}` : '/admin/students'
  }

  const handleBulkExport = async () => {
    if (selectedIds.length === 0) return
    setExporting(true)
    try {
      const res = await fetch('/api/admin/dossiers/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetType: 'STUDENT', userIds: selectedIds }),
      })
      if (!res.ok) return
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `attainly-student-dossiers-${new Date().toISOString().slice(0, 10)}.zip`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } finally {
      setExporting(false)
    }
  }

  const buildPageHref = (nextPage: number) => {
    const p = new URLSearchParams(filters)
    p.set('page', String(nextPage))
    return `/admin/students?${p.toString()}`
  }

  return (
    <div className="mt-6 flex flex-col gap-6">
      <section className="rounded-[20px] border border-border bg-card p-5 shadow-[0_3px_6px_rgba(19,34,73,0.03)] sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-semibold">Student Directory</h1>
            <p className="text-xs text-muted-foreground">
              {total} {total === 1 ? 'student' : 'students'} matched &bull; Server-filtered &amp; paginated
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selectedIds.length > 0 && (
              <button
                type="button"
                disabled={exporting}
                onClick={handleBulkExport}
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground"
              >
                <Download size={13} />
                {exporting ? 'Exporting…' : `Export Dossiers (${selectedIds.length})`}
              </button>
            )}
            <Link href="/admin/people" prefetch={false} className="rounded-xl border border-border px-3 py-1.5 text-xs font-semibold hover:bg-muted">
              Account Provisioning &rarr;
            </Link>
          </div>
        </div>

        <form action="/admin/students" method="GET" className="rounded-[20px] border border-[var(--stroke)] bg-[var(--canvas)]/60 p-4 sm:p-5">
          {filters.academicYear && <input type="hidden" name="academicYear" value={filters.academicYear} />}
          <div className="grid gap-3 md:grid-cols-[1.4fr_1fr_auto] md:items-end">
            <div className="min-w-0">
              <label htmlFor="stu-q" className="block text-[15px] font-medium text-foreground">
                Search students
              </label>
              <input
                id="stu-q"
                name="q"
                defaultValue={filters.q ?? ''}
                placeholder="Name, email, or enrollment #"
                className="mt-1.5 min-h-[46px] w-full min-w-0 rounded-[11px] border border-input bg-background px-3.5 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
              />
            </div>
            <div className="min-w-0">
              <label htmlFor="stu-dept" className="block text-[15px] font-medium text-foreground">
                Department
              </label>
              <select
                id="stu-dept"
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
                href="/admin/students"
                className="inline-flex min-h-[46px] items-center rounded-[11px] border border-border bg-background px-4 py-2 text-[15px] font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
              >
                Reset
              </Link>
            </div>
          </div>

          <div className={`${filtersOpen ? 'mt-4 grid' : 'hidden'} gap-3 sm:grid-cols-2 lg:grid-cols-3`}>
            <div>
              <label htmlFor="stu-course" className="block text-[15px] font-medium text-foreground">Program / Course</label>
              <select id="stu-course" name="courseId" defaultValue={filters.courseId ?? ''} className="mt-1.5 min-h-[46px] w-full min-w-0 rounded-[11px] border border-input bg-background px-3.5 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]">
                <option value="">All Programs / Courses</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="stu-batch" className="block text-[15px] font-medium text-foreground">Admission Year</label>
              <input
                id="stu-batch"
                name="batchYear"
                type="number"
                defaultValue={filters.batchYear ?? ''}
                placeholder="e.g. 2024"
                className="mt-1.5 min-h-[46px] w-full min-w-0 rounded-[11px] border border-input bg-background px-3.5 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
              />
            </div>
            <div>
              <label htmlFor="stu-sem" className="block text-[15px] font-medium text-foreground">Semester</label>
              <select id="stu-sem" name="semester" defaultValue={filters.semester ?? ''} className="mt-1.5 min-h-[46px] w-full min-w-0 rounded-[11px] border border-input bg-background px-3.5 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]">
                <option value="">All Semesters</option>
                {[1, 2, 3, 4, 5, 6, 7, 8].map((s) => (
                  <option key={s} value={s}>Semester {s}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="stu-acad-status" className="block text-[15px] font-medium text-foreground">Academic Status</label>
              <select id="stu-acad-status" name="academicStatus" defaultValue={filters.academicStatus ?? ''} className="mt-1.5 min-h-[46px] w-full min-w-0 rounded-[11px] border border-input bg-background px-3.5 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]">
                <option value="">All Academic Statuses</option>
                <option value="ACTIVE">Active</option>
                <option value="ON_LEAVE">On Leave</option>
                <option value="GRADUATED">Graduated</option>
                <option value="ALUMNI">Alumni</option>
              </select>
            </div>
            <div>
              <label htmlFor="stu-place-status" className="block text-[15px] font-medium text-foreground">Placement Status</label>
              <select id="stu-place-status" name="placementStatus" defaultValue={filters.placementStatus ?? ''} className="mt-1.5 min-h-[46px] w-full min-w-0 rounded-[11px] border border-input bg-background px-3.5 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]">
                <option value="">All Placement Statuses</option>
                <option value="GRADUATE_PLACED">Graduate Outcome: Placed</option>
                <option value="PLACED">Placed (Outcome or Accepted Offer)</option>
                <option value="HAS_OFFERS">Has Offers</option>
                <option value="NO_OFFERS">No Offers Yet</option>
              </select>
            </div>
            <div>
              <label htmlFor="stu-completeness" className="block text-[15px] font-medium text-foreground">Completeness</label>
              <select id="stu-completeness" name="completenessBand" defaultValue={filters.completenessBand ?? ''} className="mt-1.5 min-h-[46px] w-full min-w-0 rounded-[11px] border border-input bg-background px-3.5 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]">
                <option value="">Any Completeness</option>
                <option value="below50">Below 50%</option>
                <option value="50to80">50% – 80%</option>
                <option value="above80">Above 80%</option>
              </select>
            </div>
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
            No students matched the selected filters.
          </div>
        ) : (
          <>
            {/* Mobile Record Cards */}
            <div className="mt-4 flex flex-col gap-3 md:hidden">
              {items.map((s) => (
                <article key={s.userId} className="rounded-xl border border-border bg-background p-3.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <label className="flex min-w-0 items-start gap-2.5">
                      <input
                        type="checkbox"
                        aria-label={`Select ${s.name}`}
                        checked={selectedIds.includes(s.userId)}
                        onChange={(e) =>
                          setSelectedIds((prev) =>
                            e.target.checked ? [...prev, s.userId] : prev.filter((id) => id !== s.userId),
                          )
                        }
                        className="mt-0.5 shrink-0 accent-indigo-600"
                      />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-foreground">{s.name}</p>
                        <p className="truncate text-muted-foreground">{s.email}</p>
                      </div>
                    </label>
                    <span className="shrink-0 rounded-full bg-indigo-500/10 px-2 py-0.5 font-semibold text-indigo-600">
                      {s.completenessPercentage}%
                    </span>
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-border/70 pt-2.5 text-[11px]">
                    <div>
                      <dt className="text-muted-foreground">Enrollment #</dt>
                      <dd className="truncate font-mono text-foreground">{s.enrollmentNumber ?? '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Batch / Sem</dt>
                      <dd className="truncate text-foreground">
                        {s.admissionYear ?? '—'} {s.currentSemester ? `• Sem ${s.currentSemester}` : ''}
                      </dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-muted-foreground">Department / Program</dt>
                      <dd className="truncate text-foreground">
                        {s.departmentName ?? 'Unassigned'}
                        {s.courseName ? ` • ${s.courseName}` : ''}
                      </dd>
                    </div>
                  </dl>
                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-border/70 pt-2.5">
                    <span className="truncate text-sm text-muted-foreground">
                      {s.graduateOutcomeType
                        ? `${s.graduateOutcomeType.replace(/_/g, ' ')}${
                            s.placementOffersCount > 0
                              ? ` · ${s.placementOffersCount} ${s.placementOffersCount === 1 ? 'offer' : 'offers'}`
                              : ''
                          }`
                        : `${s.placementOffersCount} ${s.placementOffersCount === 1 ? 'offer' : 'offers'}`}
                    </span>
                    <Link
                      href={`/admin/students/${s.userId}`}
                      prefetch={false}
                      className="inline-flex min-h-[36px] shrink-0 items-center rounded-lg bg-indigo-500/10 px-3 py-1.5 font-semibold text-indigo-700 hover:bg-indigo-500/20 dark:text-indigo-300"
                    >
                      View Dossier &rarr;
                    </Link>
                  </div>
                </article>
              ))}
            </div>

            {/* Desktop / Tablet Data Table */}
            <div className="mt-5 hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border font-semibold uppercase tracking-wider text-muted-foreground">
                    <th className="pb-3 pr-2">
                      <input
                        type="checkbox"
                        aria-label="Select all students on page"
                        checked={items.length > 0 && items.every((s) => selectedIds.includes(s.userId))}
                        onChange={(e) => setSelectedIds(e.target.checked ? items.map((s) => s.userId) : [])}
                      />
                    </th>
                    <th className="pb-3 pr-3">Student</th>
                    <th className="pb-3 pr-3">Enrollment #</th>
                    <th className="pb-3 pr-3">Department / Program</th>
                    <th className="pb-3 pr-3">Batch / Sem</th>
                    <th className="pb-3 pr-3">Completeness</th>
                    <th className="pb-3 pr-3">Placement</th>
                    <th className="pb-3 text-right">Dossier</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {items.map((s) => (
                    <tr key={s.userId} className="hover:bg-muted/30">
                      <td className="py-3 pr-2">
                        <input
                          type="checkbox"
                          aria-label={`Select ${s.name}`}
                          checked={selectedIds.includes(s.userId)}
                          onChange={(e) =>
                            setSelectedIds((prev) =>
                              e.target.checked ? [...prev, s.userId] : prev.filter((id) => id !== s.userId),
                            )
                          }
                        />
                      </td>
                      <td className="py-3 pr-3">
                        <p className="font-semibold text-foreground">{s.name}</p>
                        <p className="text-muted-foreground">{s.email}</p>
                      </td>
                      <td className="py-3 pr-3 font-mono">{s.enrollmentNumber ?? '—'}</td>
                      <td className="py-3 pr-3">
                        <p>{s.departmentName ?? 'Unassigned'}</p>
                        <p className="text-muted-foreground">{s.courseName ?? ''}</p>
                      </td>
                      <td className="py-3 pr-3">
                        {s.admissionYear ?? '—'} {s.currentSemester ? `• Sem ${s.currentSemester}` : ''}
                      </td>
                      <td className="py-3 pr-3 font-semibold text-indigo-600">{s.completenessPercentage}%</td>
                      <td className="py-3 pr-3 text-sm">
                        {s.graduateOutcomeType
                          ? `${s.graduateOutcomeType.replace(/_/g, ' ')}${
                              s.placementOffersCount > 0
                                ? ` · ${s.placementOffersCount} ${s.placementOffersCount === 1 ? 'offer' : 'offers'}`
                                : ''
                            }`
                          : `${s.placementOffersCount} ${s.placementOffersCount === 1 ? 'offer' : 'offers'}`}
                      </td>
                      <td className="py-3 text-right">
                        <Link
                          href={`/admin/students/${s.userId}`}
                          prefetch={false}
                          className="rounded-lg bg-indigo-500/10 px-3 py-1.5 font-semibold text-indigo-700 hover:bg-indigo-500/20 dark:text-indigo-300"
                        >
                          View Dossier &rarr;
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
