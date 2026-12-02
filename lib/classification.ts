export type LegacyAchievementCategory = 'TECHNICAL' | 'NON_TECHNICAL' | 'SPORTS' | 'CULTURAL'

/**
 * Maps canonical category config codes to legacy Prisma `AchievementCategory` enum values.
 */
export function mapConfigToLegacyCategory(code: string | null | undefined): LegacyAchievementCategory {
  const upper = code?.trim().toUpperCase()
  if (upper === 'SPORTS') return 'SPORTS'
  if (upper === 'CULTURAL') return 'CULTURAL'
  if (upper === 'TECHNICAL' || upper === 'HACKATHON' || upper === 'ACADEMIC') return 'TECHNICAL'
  return 'NON_TECHNICAL'
}

/**
 * Resolves the effective display/export category code without mutating legacy `categoryCode: null` rows.
 */
export function resolveEffectiveCategoryCode(item: { categoryCode?: string | null; category: string }): string {
  return item.categoryCode?.trim() || item.category
}

/**
 * Builds a canonical Prisma `AchievementWhereInput` filter for `categoryCode`:
 * - `TECHNICAL` includes `TECHNICAL`, child codes (`HACKATHON`, `ACADEMIC`), and legacy `categoryCode: null, category: 'TECHNICAL'`
 * - `SPORTS`, `CULTURAL`, `NON_TECHNICAL` include matching `categoryCode` or legacy `categoryCode: null` with that `category`
 * - `HACKATHON` uses authoritative metadata only (`categoryCode === 'HACKATHON'` or `subcategory` containing `'hackathon'`)
 * - Custom codes match exact `categoryCode`
 */
export function buildAchievementCategoryWhere(categoryCode?: string | null): Record<string, unknown> {
  const code = categoryCode?.trim()
  if (!code) return {}

  const upper = code.toUpperCase()
  if (upper === 'TECHNICAL') {
    return {
      OR: [
        { categoryCode: 'TECHNICAL' },
        { categoryCode: 'HACKATHON' },
        { categoryCode: 'ACADEMIC' },
        { categoryCode: null, category: 'TECHNICAL' },
      ],
    }
  }

  if (upper === 'SPORTS' || upper === 'CULTURAL' || upper === 'NON_TECHNICAL') {
    return {
      OR: [
        { categoryCode: upper },
        { categoryCode: null, category: upper },
      ],
    }
  }

  if (upper === 'HACKATHON') {
    return {
      OR: [
        { categoryCode: 'HACKATHON' },
        { subcategory: { contains: 'hackathon', mode: 'insensitive' } },
      ],
    }
  }

  return { categoryCode: code }
}
