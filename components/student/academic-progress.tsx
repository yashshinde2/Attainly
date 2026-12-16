import type { ReactNode } from 'react'
import styles from './Student.module.css'

export interface AcademicProgressSemester {
  semesterNumber: number
  cgpaAtSemester: number
  sgpa: number
  gradingScaleMax?: number | null
  gradingScaleType?: string | null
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
  const defaultMax = scaleMax > 0 ? scaleMax : 10
  const sorted = [...semesters].sort((a, b) => a.semesterNumber - b.semesterNumber)
  const resolvedScales = sorted.map((s) =>
    typeof s.gradingScaleMax === 'number' && s.gradingScaleMax > 0 ? s.gradingScaleMax : defaultMax,
  )
  const distinctScales = new Set(resolvedScales)
  const hasMixedScales = distinctScales.size > 1

  const latest = sorted[sorted.length - 1]
  const latestScale = resolvedScales[resolvedScales.length - 1] ?? defaultMax

  const minSem = sorted[0]?.semesterNumber ?? 1
  const maxSem = sorted[sorted.length - 1]?.semesterNumber ?? 1
  const semSpan = Math.max(1, maxSem - minSem)

  const points = sorted.map((s, index) => {
    const itemScale = resolvedScales[index] ?? defaultMax
    const ratio = Math.max(0, Math.min(1, s.cgpaAtSemester / itemScale))
    const x =
      sorted.length === 1
        ? 180
        : 24 + (312 * (s.semesterNumber - minSem)) / semSpan
    return {
      ...s,
      itemScale,
      x,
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
            <span className="ml-2 text-xs text-[#c7d2fe]">(out of {latestScale})</span>
          </p>
          {hasMixedScales && (
            <p className="mt-1 text-xs text-[#ffd6c9]">
              Mixed grading scales recorded — continuous comparison disabled across different scales.
            </p>
          )}
          <svg
            role="img"
            aria-label={`CGPA progression across ${points.length} ${points.length === 1 ? 'semester' : 'semesters'}, latest ${latest.cgpaAtSemester.toFixed(2)} out of ${latestScale}`}
            viewBox="0 0 360 116"
            className="mt-2"
          >
            <path d="M18 14H342M18 49H342M18 84H342" stroke="#ffffff38" strokeDasharray="3 4" />
            {!hasMixedScales &&
              points.length > 1 &&
              points.slice(1).map((p, idx) => {
                const prev = points[idx]
                const isGap = p.semesterNumber - prev.semesterNumber > 1
                return (
                  <line
                    key={`seg-${prev.semesterNumber}-${p.semesterNumber}`}
                    x1={prev.x.toFixed(1)}
                    y1={prev.y.toFixed(1)}
                    x2={p.x.toFixed(1)}
                    y2={p.y.toFixed(1)}
                    stroke="#afcaff"
                    strokeWidth="3"
                    strokeDasharray={isGap ? '5 4' : undefined}
                  />
                )
              })}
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
                    {`Semester ${p.semesterNumber} · SGPA ${p.sgpa.toFixed(2)}/${p.itemScale} · CGPA ${p.cgpaAtSemester.toFixed(2)}/${p.itemScale}`}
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
                  <span>
                    SGPA {p.sgpa.toFixed(2)}/{p.itemScale}
                  </span>
                  <span>
                    CGPA {p.cgpaAtSemester.toFixed(2)}/{p.itemScale}
                  </span>
                </div>
              ))}
            </div>
          </details>
        </>
      ) : (
        <p className="mt-3 text-sm text-[#dce4ff]">
          No semester records recorded yet. Add your semester results to view progression.
        </p>
      )}
    </section>
  )
}
