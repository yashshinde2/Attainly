import type { ReactNode } from 'react'
import styles from './Student.module.css'

export interface AcademicProgressSemester {
  semesterNumber: number
  cgpaAtSemester: number
  sgpa: number
}

export function AcademicProgress({
  semesters,
  link,
}: {
  semesters: readonly AcademicProgressSemester[]
  link: ReactNode
}) {
  // Use the same order and latest result as the existing student dashboard.
  const latest = semesters[semesters.length - 1]
  const points = semesters.map((s, index) => ({
    ...s,
    x: semesters.length === 1 ? 180 : 15 + (330 * index) / (semesters.length - 1),
    y: Math.max(8, Math.min(94, 94 - 8.6 * s.cgpaAtSemester)),
  }))

  return (
    <section className={styles.progress} aria-label="Academic progress">
      <div className={styles.heading}>
        <h2>Academic progress</h2>
        {link}
      </div>
      {latest ? (
        <>
          <p className="mt-2 text-sm text-[#dce4ff]">
            <strong>{latest.cgpaAtSemester.toFixed(2)}</strong> CGPA
          </p>
          <svg aria-hidden="true" viewBox="0 0 360 108" className="mt-2">
            <path d="M15 8H345M15 51H345M15 94H345" stroke="#ffffff44" strokeDasharray="3 4" />
            {points.length > 1 && (
              <polyline
                fill="none"
                stroke="#afcaff"
                strokeWidth="3"
                points={points.map((p) => [p.x, p.y].join(',')).join(' ')}
              />
            )}
            {points.map((p, index) => (
              <circle
                key={p.semesterNumber}
                cx={p.x}
                cy={p.y}
                r="4.5"
                stroke="white"
                strokeWidth="2"
                fill={index === points.length - 1 ? '#ff8154' : '#202750'}
              >
                <title>
                  Semester {p.semesterNumber} · CGPA {p.cgpaAtSemester.toFixed(2)}
                </title>
              </circle>
            ))}
          </svg>
          <div className={styles.heading}>
            <span>Sem {points[0].semesterNumber}</span>
            {points.length > 1 && <span>Sem {latest.semesterNumber}</span>}
          </div>
          <details>
            <summary>Semester results ({points.length})</summary>
            <div className="mt-2 space-y-1.5">
              {points.map((p) => (
                <div className={styles.heading} key={p.semesterNumber}>
                  <span>Sem {p.semesterNumber}</span>
                  <span>SGPA {p.sgpa.toFixed(2)}</span>
                  <span>CGPA {p.cgpaAtSemester.toFixed(2)}</span>
                </div>
              ))}
            </div>
          </details>
        </>
      ) : (
        <p className="mt-3 text-sm text-[#dce4ff]">No semester results recorded yet.</p>
      )}
    </section>
  )
}
