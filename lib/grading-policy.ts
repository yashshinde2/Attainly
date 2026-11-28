export type GradingScaleType = 'CGPA_10' | 'CGPA_4' | 'PERCENTAGE_100'

export interface GradingPolicy {
  scaleType: GradingScaleType
  scaleMax: number
  label: string
  shortLabel: string
  step: string
}

export function resolveGradingPolicy(
  config?: { gradingScaleType?: string | null; gradingScaleMax?: number | null } | null,
): GradingPolicy {
  const rawType = config?.gradingScaleType ?? 'CGPA_10'
  const rawMax =
    typeof config?.gradingScaleMax === 'number' &&
    Number.isFinite(config.gradingScaleMax) &&
    config.gradingScaleMax > 0
      ? config.gradingScaleMax
      : null

  if (rawType === 'CGPA_4') {
    const scaleMax = rawMax && rawMax <= 4 ? rawMax : 4
    return {
      scaleType: 'CGPA_4',
      scaleMax,
      label: `4-Point GPA (0–${scaleMax})`,
      shortLabel: 'GPA',
      step: '0.01',
    }
  }

  if (rawType === 'PERCENTAGE_100') {
    const scaleMax = rawMax && rawMax <= 100 ? rawMax : 100
    return {
      scaleType: 'PERCENTAGE_100',
      scaleMax,
      label: `Percentage (0–${scaleMax}%)`,
      shortLabel: '%',
      step: '0.01',
    }
  }

  const scaleMax = rawMax && rawMax <= 10 ? rawMax : 10
  return {
    scaleType: 'CGPA_10',
    scaleMax,
    label: `10-Point CGPA (0–${scaleMax})`,
    shortLabel: 'CGPA',
    step: '0.01',
  }
}

export function validateGradeValue(
  value: number,
  fieldLabel: string,
  policy: GradingPolicy,
): number {
  if (!Number.isFinite(value) || value < 0 || value > policy.scaleMax) {
    throw new Error(
      `${fieldLabel} must be between 0 and ${policy.scaleMax} (${policy.label}).`,
    )
  }
  return value
}

export function normalizeGradeForChart(
  value: number,
  recordScaleMax?: number | null,
): number {
  const max =
    typeof recordScaleMax === 'number' && Number.isFinite(recordScaleMax) && recordScaleMax > 0
      ? recordScaleMax
      : 10
  return Math.max(10, Math.min(100, (value / max) * 100))
}

export function formatGradeWithScale(
  value: number,
  scaleType?: string | null,
  scaleMax?: number | null,
): string {
  const max =
    typeof scaleMax === 'number' && Number.isFinite(scaleMax) && scaleMax > 0
      ? scaleMax
      : scaleType === 'CGPA_4'
        ? 4
        : scaleType === 'PERCENTAGE_100'
          ? 100
          : 10

  if (scaleType === 'PERCENTAGE_100' || max === 100) {
    return `${value.toFixed(2)}%`
  }
  return `${value.toFixed(2)} / ${max}`
}
