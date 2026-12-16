import type { ReactNode } from 'react'
import styles from './Student.module.css'

export interface AcademicProgressSemester {
  semesterNumber: number
  cgpaAtSemester: number
  sgpa: number
}

export function AcademicProgress({
  semesters,
  scaleMax = 10,
  link,
}: {
  semesters: readonly AcademicProgressSemester[]
  scaleMax?: number
  link: ReactNode
}) {
  const safeMax = scaleMax > 0 ? scaleMax : 10
  const latest = semesters[semesters.length - 1]
  const points = semesters.map((s, index) => {
    const ratio = Math.max(0, Math.min(1, s.cgpaAtSemester / safeMax))
    return {
      ...s,
      x: semesters.length === 1 ? 180 : 24 + (312 * index) / (semesters.length - 1),
      y: 84 - ratio * 70,
    }
  })
  const labelStep = points.length > 8 ? 2 : 1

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
            <span className="ml-2 text-xs text-[#c7d2fe]">(out of {safeMax})</span>
          </p>
          <svg
            role="img"
            aria-label={`CGPA progression across ${points.length} ${points.length === 1 ? 'semester' : 'semesters'}, latest ${latest.cgpaAtSemester.toFixed(2)}`}
            viewBox="0 0 360 116"
            className="mt-2"
          >
            <path d="M18 14H342M18 49H342M18 84H342" stroke="#ffffff38" strokeDasharray="3 4" />
            {points.length > 1 && (
              <polyline
                fill="none"
                stroke="#afcaff"
                strokeWidth="3"
                points={points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
              />
            )}
            {points.map((p, index) => (
              <g key={p.semesterNumber}>
                <circle
                  cx={p.x}
                  cy={p.y}
                  r="4.5"
                  stroke="#ffffff"
                  strokeWidth="2"
                  fill={index === points.length - 1 ? '#ff8154' : '#202750'}
                >
                  <title>
                    Semester {p.semesterNumber} · SGPA {p.sgpa.toFixed(2)} · CGPA {p.cgpaAtSemester.toFixed(2)}
                  </title>
                </circle>
                {(index % labelStep === 0 || index === points.length - 1) && (
                  <text
                    x={p.x}
                    y="107"
                    textAnchor="middle"
                    fill="#dce4ff"
                    fontSize="11"
                    fontWeight={index === points.length - 1 ? '700' : '500'}
                  >
                    Sem {p.semesterNumber}
                  </text>
                )}
              </g>
            ))}
          </svg>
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
