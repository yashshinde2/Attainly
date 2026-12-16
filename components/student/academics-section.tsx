'use client'

import Link from 'next/link'
import { useActionState, useState } from 'react'
import { BookOpen, Edit3, Plus } from 'lucide-react'
import { AcademicProgress } from './academic-progress'
import {
  addStudentEducation,
  addStudentSemesterRecord,
  deleteStudentEducation,
  deleteStudentSemesterRecord,
  updateStudentEducation,
  updateStudentSemesterRecord,
  type StudentActionState,
} from '@/app/actions/student'
import type { StudentEducation, StudentSemesterRecord } from '@/generated/prisma/client'
import {
  formatGradeWithScale,
  resolveGradingPolicy,
  type GradingPolicy,
} from '@/lib/grading-policy'
import { getMaxCompletedSemester } from '@/lib/academic-chronology'
import {
  ActionMessage,
  ConfirmDeleteForm,
  StudentSectionHeader,
  studentFieldClass,
  studentLabelClass,
} from './shared-ui'

const initialState: StudentActionState = { status: 'idle', message: '' }

export function StudentAcademicsSection({
  semesters,
  education,
  gradingPolicy,
  currentSemester,
  academicStatus,
}: {
  semesters: StudentSemesterRecord[]
  education: StudentEducation[]
  gradingPolicy?: GradingPolicy
  currentSemester?: number | null
  academicStatus?: string | null
}) {
  const policy = gradingPolicy ?? resolveGradingPolicy()
  const maxCompletedSemester = getMaxCompletedSemester({ currentSemester, academicStatus })
  const [semAddState, semAddAction, semAddPending] = useActionState(addStudentSemesterRecord, initialState)
  const [semEditState, semEditAction, semEditPending] = useActionState(updateStudentSemesterRecord, initialState)
  const [semDelState, semDelAction] = useActionState(deleteStudentSemesterRecord, initialState)
  const [editingSemId, setEditingSemId] = useState<string | null>(null)

  const [eduAddState, eduAddAction, eduAddPending] = useActionState(addStudentEducation, initialState)
  const [eduEditState, eduEditAction, eduEditPending] = useActionState(updateStudentEducation, initialState)
  const [eduDelState, eduDelAction] = useActionState(deleteStudentEducation, initialState)
  const [editingEduId, setEditingEduId] = useState<string | null>(null)

  const sortedSemesters = [...semesters].sort((a, b) => a.semesterNumber - b.semesterNumber)

  return (
    <div className="mt-2 flex flex-col gap-6">
      {/* Semester Performance & Progression Chart */}
      <section className="rounded-[20px] border border-[var(--stroke)] bg-[var(--surface)] p-5 shadow-[0_3px_6px_rgba(19,34,73,0.03)] sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <StudentSectionHeader
            title="Academic Performance & Progression"
            description="Track semester-wise SGPA, cumulative CGPA, and backlogs."
            badge={`${sortedSemesters.length} ${sortedSemesters.length === 1 ? 'Semester' : 'Semesters'}`}
          />
          <Link
            href="/student/courses"
            prefetch={false}
            className="inline-flex min-h-[46px] items-center gap-2 rounded-xl border border-[var(--stroke)] bg-[var(--surface)] px-4 text-[15px] font-semibold text-[var(--ink)] transition hover:border-[var(--focus)] hover:text-[var(--focus)]"
          >
            <BookOpen size={16} /> View Department Courses
          </Link>
        </div>

        {sortedSemesters.length > 0 && (
          <div className="mb-6">
            <AcademicProgress
              semesters={sortedSemesters.map((s) => ({
                semesterNumber: s.semesterNumber,
                cgpaAtSemester: s.cgpaAtSemester,
                sgpa: s.sgpa,
                gradingScaleMax: s.gradingScaleMax,
                gradingScaleType: s.gradingScaleType,
              }))}
              scaleMax={policy.scaleMax}
              link={<span className="text-sm text-[#dce4ff]">{sortedSemesters.length} recorded</span>}
            />
          </div>
        )}

        {/* Add Semester Form */}
        <form action={semAddAction} className="grid gap-3 rounded-xl border border-border bg-muted/20 p-4 sm:grid-cols-4">
          <div>
            <label htmlFor="sem-num" className={studentLabelClass}>
              Semester #{maxCompletedSemester !== null ? ` (1–${maxCompletedSemester})` : ''}
            </label>
            <input
              id="sem-num"
              name="semesterNumber"
              type="number"
              min={1}
              max={maxCompletedSemester ?? 12}
              required
              className={studentFieldClass}
              placeholder="1"
            />
          </div>
          <div>
            <label htmlFor="sem-sgpa" className={studentLabelClass}>SGPA (0–{policy.scaleMax})</label>
            <input id="sem-sgpa" name="sgpa" type="number" step={policy.step} min={0} max={policy.scaleMax} required className={studentFieldClass} placeholder={policy.scaleMax === 4 ? '3.75' : policy.scaleMax === 100 ? '85.50' : '8.75'} />
          </div>
          <div>
            <label htmlFor="sem-cgpa" className={studentLabelClass}>CGPA (0–{policy.scaleMax})</label>
            <input id="sem-cgpa" name="cgpaAtSemester" type="number" step={policy.step} min={0} max={policy.scaleMax} required className={studentFieldClass} placeholder={policy.scaleMax === 4 ? '3.60' : policy.scaleMax === 100 ? '84.20' : '8.60'} />
          </div>
          <div>
            <label htmlFor="sem-backlogs" className={studentLabelClass}>Backlogs</label>
            <input id="sem-backlogs" name="backlogCount" type="number" min={0} defaultValue={0} className={studentFieldClass} />
          </div>
          <div className="sm:col-span-4 flex flex-wrap items-center gap-3 pt-1">
            <button
              type="submit"
              disabled={semAddPending}
              className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[var(--ink)] px-5 text-[15px] font-semibold text-[var(--surface)] transition hover:bg-[#394edb] hover:text-white disabled:opacity-60"
            >
              <Plus size={16} /> {semAddPending ? 'Saving…' : 'Add Semester'}
            </button>
            <ActionMessage state={semAddState} />
            <ActionMessage state={semDelState} />
          </div>
        </form>

        <div className="mt-4 divide-y divide-border">
          {sortedSemesters.map((sem) =>
            editingSemId === sem.id ? (
              <form key={sem.id} action={semEditAction} className="grid gap-3 py-4 sm:grid-cols-4">
                <input type="hidden" name="id" value={sem.id} />
                <div>
                  <label htmlFor={`edit-sem-num-${sem.id}`} className={studentLabelClass}>Semester *</label>
                  <input
                    id={`edit-sem-num-${sem.id}`}
                    name="semesterNumber"
                    type="number"
                    min={1}
                    max={maxCompletedSemester ?? 12}
                    defaultValue={sem.semesterNumber}
                    required
                    className={studentFieldClass}
                  />
                </div>
                <div>
                  <label htmlFor={`edit-sem-sgpa-${sem.id}`} className={studentLabelClass}>SGPA *</label>
                  <input id={`edit-sem-sgpa-${sem.id}`} name="sgpa" type="number" step={policy.step} min={0} max={sem.gradingScaleMax ?? policy.scaleMax} defaultValue={sem.sgpa} required className={studentFieldClass} />
                </div>
                <div>
                  <label htmlFor={`edit-sem-cgpa-${sem.id}`} className={studentLabelClass}>CGPA *</label>
                  <input id={`edit-sem-cgpa-${sem.id}`} name="cgpaAtSemester" type="number" step={policy.step} min={0} max={sem.gradingScaleMax ?? policy.scaleMax} defaultValue={sem.cgpaAtSemester} required className={studentFieldClass} />
                </div>
                <div>
                  <label htmlFor={`edit-sem-backlogs-${sem.id}`} className={studentLabelClass}>Backlogs</label>
                  <input id={`edit-sem-backlogs-${sem.id}`} name="backlogCount" type="number" min={0} defaultValue={sem.backlogCount ?? 0} className={studentFieldClass} />
                </div>
                <div className="sm:col-span-4 flex items-center gap-2">
                  <button type="submit" disabled={semEditPending} className="min-h-[44px] rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">
                    {semEditPending ? 'Updating…' : 'Save'}
                  </button>
                  <button type="button" onClick={() => setEditingSemId(null)} className="min-h-[44px] rounded-xl border border-border px-4 py-2 text-sm font-medium">
                    Cancel
                  </button>
                  <ActionMessage state={semEditState} />
                </div>
              </form>
            ) : (
              <div key={sem.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <div>
                  <span className="font-semibold text-foreground">Semester {sem.semesterNumber}</span>
                  <span className="ml-3 text-xs text-muted-foreground">
                    SGPA: <strong>{sem.sgpa.toFixed(2)}</strong> &bull; CGPA: <strong>{sem.cgpaAtSemester.toFixed(2)}</strong> &bull; Backlogs: {sem.backlogCount ?? 0}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingSemId(sem.id)}
                    className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-500/10"
                  >
                    <Edit3 size={12} /> Edit
                  </button>
                  <ConfirmDeleteForm id={sem.id} action={semDelAction} itemLabel={`Semester ${sem.semesterNumber}`} />
                </div>
              </div>
            ),
          )}
        </div>
      </section>

      {/* Educational History */}
      <section className="rounded-[20px] border border-[var(--stroke)] bg-[var(--surface)] p-5 shadow-[0_3px_6px_rgba(19,34,73,0.03)] sm:p-7">
        <StudentSectionHeader
          title="Educational History"
          description="Record your 10th, 12th/Diploma, and current degree qualifications."
          badge={`${education.length} Records`}
        />

        <form action={eduAddAction} className="grid gap-3 rounded-xl border border-border bg-muted/20 p-4 sm:grid-cols-3">
          <div>
            <label htmlFor="edu-level" className={studentLabelClass}>Level</label>
            <select id="edu-level" name="level" className={studentFieldClass}>
              <option value="TENTH">10th / Secondary</option>
              <option value="TWELFTH">12th / Higher Secondary</option>
              <option value="DEGREE">Degree / Diploma</option>
              <option value="OTHER">Other</option>
            </select>
          </div>
          <div>
            <label htmlFor="edu-inst" className={studentLabelClass}>Institution Name</label>
            <input id="edu-inst" name="institutionName" required className={studentFieldClass} placeholder="School / College" />
          </div>
          <div>
            <label htmlFor="edu-board" className={studentLabelClass}>Board / University</label>
            <input id="edu-board" name="boardOrUniversity" className={studentFieldClass} placeholder="CBSE / State / University" />
          </div>
          <div>
            <label htmlFor="edu-stream" className={studentLabelClass}>Stream / Specialization</label>
            <input id="edu-stream" name="courseOrStream" className={studentFieldClass} placeholder="PCM / CSE" />
          </div>
          <div>
            <label htmlFor="edu-score" className={studentLabelClass}>Percentage / CGPA</label>
            <input id="edu-score" name="score" className={studentFieldClass} placeholder="92.4% or 9.1 CGPA" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="edu-start" className={studentLabelClass}>Start Year</label>
              <input id="edu-start" name="startYear" type="number" min={1950} max={2100} className={studentFieldClass} placeholder="2020" />
            </div>
            <div>
              <label htmlFor="edu-end" className={studentLabelClass}>End Year</label>
              <input id="edu-end" name="endYear" type="number" min={1950} max={2100} className={studentFieldClass} placeholder="2022" />
            </div>
          </div>
          <div className="sm:col-span-3 flex flex-wrap items-center gap-3 pt-1">
            <button
              type="submit"
              disabled={eduAddPending}
              className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[var(--ink)] px-5 text-[15px] font-semibold text-[var(--surface)] transition hover:bg-[#394edb] hover:text-white disabled:opacity-60"
            >
              <Plus size={16} /> {eduAddPending ? 'Saving…' : 'Add Education'}
            </button>
            <ActionMessage state={eduAddState} />
            <ActionMessage state={eduDelState} />
          </div>
        </form>

        <div className="mt-4 divide-y divide-border">
          {education.map((edu) =>
            editingEduId === edu.id ? (
              <form key={edu.id} action={eduEditAction} className="grid gap-3 py-3 sm:grid-cols-3">
                <input type="hidden" name="id" value={edu.id} />
                <select name="level" defaultValue={edu.level} className={studentFieldClass}>
                  <option value="TENTH">10th / Secondary</option>
                  <option value="TWELFTH">12th / Higher Secondary</option>
                  <option value="DEGREE">Degree / Diploma</option>
                  <option value="OTHER">Other</option>
                </select>
                <input name="institutionName" defaultValue={edu.institutionName} required className={studentFieldClass} />
                <input name="boardOrUniversity" defaultValue={edu.boardOrUniversity ?? ''} className={studentFieldClass} placeholder="Board/University" />
                <input name="courseOrStream" defaultValue={edu.courseOrStream ?? ''} className={studentFieldClass} placeholder="Stream" />
                <input name="score" defaultValue={edu.score ?? ''} className={studentFieldClass} placeholder="Score" />
                <div className="grid grid-cols-2 gap-2">
                  <input name="startYear" type="number" defaultValue={edu.startYear ?? ''} className={studentFieldClass} placeholder="Start" />
                  <input name="endYear" type="number" defaultValue={edu.endYear ?? ''} className={studentFieldClass} placeholder="End" />
                </div>
                <div className="sm:col-span-3 flex items-center gap-2">
                  <button type="submit" disabled={eduEditPending} className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground">
                    {eduEditPending ? 'Updating…' : 'Save'}
                  </button>
                  <button type="button" onClick={() => setEditingEduId(null)} className="rounded-lg border border-border px-3 py-1.5 text-xs">
                    Cancel
                  </button>
                  <ActionMessage state={eduEditState} />
                </div>
              </form>
            ) : (
              <div key={edu.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-semibold">{edu.level}</span>
                  <span className="ml-2 text-sm font-semibold text-foreground">{edu.institutionName}</span>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {[edu.boardOrUniversity, edu.courseOrStream, edu.score && `Score: ${edu.score}`, edu.endYear && `Completed: ${edu.endYear}`]
                      .filter(Boolean)
                      .join(' • ')}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingEduId(edu.id)}
                    className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-500/10"
                  >
                    <Edit3 size={12} /> Edit
                  </button>
                  <ConfirmDeleteForm id={edu.id} action={eduDelAction} itemLabel={edu.institutionName} />
                </div>
              </div>
            ),
          )}
        </div>
      </section>
    </div>
  )
}
