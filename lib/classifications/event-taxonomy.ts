import type { ClassificationOption } from './types'

export interface CanonicalEventCategoryDef {
  code: string
  label: string
  subcategories: readonly string[]
  legacyType: 'TECHNICAL' | 'NON_TECHNICAL' | 'SPORTS' | 'CULTURAL'
  aliases: readonly string[]
  sortOrder: number
}

/**
 * Single authoritative broad event classification taxonomy (Sprint 8.7).
 * Specific activities (e.g. Hackathon, Cricket, Dance, Workshop) live under
 * their parent broad category — never mixed as competing top-level categories.
 */
export const CANONICAL_EVENT_TAXONOMY: readonly CanonicalEventCategoryDef[] = [
  {
    code: 'ACADEMIC',
    label: 'Academic',
    subcategories: ['Academic Competition', 'Quiz', 'Olympiad', 'Paper Presentation'],
    legacyType: 'TECHNICAL',
    aliases: ['academic', 'academics', 'academic competition', 'quiz', 'olympiad', 'paper presentation'],
    sortOrder: 10,
  },
  {
    code: 'TECHNICAL',
    label: 'Technical',
    subcategories: [
      'Hackathon',
      'Coding Competition',
      'Robotics',
      'Project Exhibition',
      'Technical Workshop',
      'Technical Competition',
    ],
    legacyType: 'TECHNICAL',
    aliases: ['technical', 'tech', 'hackathon', 'hackathons', 'coding', 'robotics', 'project expo'],
    sortOrder: 20,
  },
  {
    code: 'RESEARCH',
    label: 'Research and Innovation',
    subcategories: [
      'Research Conference',
      'Research Competition',
      'Innovation Challenge',
      'Research Presentation',
    ],
    legacyType: 'TECHNICAL',
    aliases: ['research', 'innovation', 'conference', 'research paper'],
    sortOrder: 30,
  },
  {
    code: 'CULTURAL',
    label: 'Cultural',
    subcategories: ['Dance', 'Singing', 'Drama', 'Music', 'Fine Arts'],
    legacyType: 'CULTURAL',
    aliases: ['cultural', 'culture', 'dance', 'singing', 'drama', 'music', 'fine arts', 'fest'],
    sortOrder: 40,
  },
  {
    code: 'SPORTS',
    label: 'Sports',
    subcategories: [
      'Cricket',
      'Football',
      'Kabaddi',
      'Volleyball',
      'Athletics',
      'Chess',
      'Badminton',
      'Indoor Sports',
      'Outdoor Sports',
    ],
    legacyType: 'SPORTS',
    aliases: ['sports', 'sport', 'athletics', 'cricket', 'football', 'kabaddi', 'volleyball', 'chess', 'badminton'],
    sortOrder: 50,
  },
  {
    code: 'ENTREPRENEURSHIP',
    label: 'Entrepreneurship',
    subcategories: [
      'Startup Competition',
      'Business Plan Competition',
      'Pitch Competition',
      'Ideathon',
      'Entrepreneurship Workshop',
    ],
    legacyType: 'NON_TECHNICAL',
    aliases: ['entrepreneurship', 'startup', 'business plan', 'pitch', 'ideathon', 'e-cell'],
    sortOrder: 60,
  },
  {
    code: 'PROFESSIONAL',
    label: 'Professional Development',
    subcategories: [
      'Workshop',
      'Seminar',
      'Certification',
      'Industry Visit',
      'Training',
      'Expert Lecture',
    ],
    legacyType: 'NON_TECHNICAL',
    aliases: ['professional', 'professional development', 'workshop', 'seminar', 'training', 'industry visit', 'guest lecture'],
    sortOrder: 70,
  },
  {
    code: 'LEADERSHIP',
    label: 'Leadership',
    subcategories: [
      'Student Council',
      'Club Leadership',
      'Event Coordination',
      'Leadership Program',
    ],
    legacyType: 'NON_TECHNICAL',
    aliases: ['leadership', 'council', 'club', 'coordination'],
    sortOrder: 80,
  },
  {
    code: 'SOCIAL_SERVICE',
    label: 'Social Service',
    subcategories: [
      'NSS',
      'Community Service',
      'Blood Donation',
      'Environmental Activity',
      'Social Awareness Campaign',
    ],
    legacyType: 'NON_TECHNICAL',
    aliases: ['social service', 'social outreach', 'nss', 'ncc', 'community', 'blood donation', 'environmental'],
    sortOrder: 90,
  },
] as const

const CANONICAL_BY_CODE = new Map(CANONICAL_EVENT_TAXONOMY.map((c) => [c.code, c]))

/**
 * Legacy top-level event codes mapped strictly for backward-compatible display
 * and edit-form hydration without mutating existing stored database rows.
 */
const LEGACY_EVENT_CODE_MAP: Record<string, { categoryCode: string; defaultSubcategory: string }> = {
  HACKATHON: { categoryCode: 'TECHNICAL', defaultSubcategory: 'Hackathon' },
  WORKSHOP: { categoryCode: 'PROFESSIONAL', defaultSubcategory: 'Workshop' },
  SEMINAR: { categoryCode: 'PROFESSIONAL', defaultSubcategory: 'Seminar' },
  ACADEMIC_COMPETITION: { categoryCode: 'ACADEMIC', defaultSubcategory: 'Academic Competition' },
  SOCIAL_OUTREACH: { categoryCode: 'SOCIAL_SERVICE', defaultSubcategory: 'Community Service' },
  NON_TECHNICAL: { categoryCode: 'PROFESSIONAL', defaultSubcategory: 'Workshop' },
}

export function normalizeDeduplicatedList(items: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of items) {
    const cleaned = raw.trim().replace(/\s+/g, ' ')
    if (!cleaned) continue
    const key = cleaned.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(cleaned)
  }
  return out
}

export function mapLegacyEventClassification(input: {
  categoryCode?: string | null
  subcategory?: string | null
  type?: string | null
}): {
  categoryCode: string
  categoryLabel: string
  subcategory: string
  isLegacyMapped: boolean
} {
  const rawCode = (input.categoryCode ?? input.type ?? '').trim().toUpperCase()
  const rawSub = (input.subcategory ?? '').trim().replace(/\s+/g, ' ')

  const canonical = CANONICAL_BY_CODE.get(rawCode)
  if (canonical) {
    return {
      categoryCode: canonical.code,
      categoryLabel: canonical.label,
      subcategory: rawSub,
      isLegacyMapped: false,
    }
  }

  const legacy = LEGACY_EVENT_CODE_MAP[rawCode]
  if (legacy) {
    const target = CANONICAL_BY_CODE.get(legacy.categoryCode)!
    const matchedSub = rawSub && target.subcategories.some((s) => s.toLowerCase() === rawSub.toLowerCase())
      ? rawSub
      : rawSub || legacy.defaultSubcategory
    return {
      categoryCode: target.code,
      categoryLabel: target.label,
      subcategory: matchedSub,
      isLegacyMapped: true,
    }
  }

  if (!rawCode) {
    return { categoryCode: '', categoryLabel: 'Uncategorized', subcategory: rawSub, isLegacyMapped: false }
  }

  return {
    categoryCode: rawCode,
    categoryLabel: rawCode.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()),
    subcategory: rawSub,
    isLegacyMapped: false,
  }
}

export function formatEventClassificationDisplay(input: {
  categoryCode?: string | null
  subcategory?: string | null
  type?: string | null
}): string {
  const mapped = mapLegacyEventClassification(input)
  if (!mapped.categoryLabel || mapped.categoryLabel === 'Uncategorized') return 'Event'
  return mapped.subcategory ? `${mapped.categoryLabel} · ${mapped.subcategory}` : mapped.categoryLabel
}

export function buildCanonicalEventCategoryOptions(
  legacyCode?: string | null,
): ClassificationOption[] {
  const opts: ClassificationOption[] = CANONICAL_EVENT_TAXONOMY.map((c) => ({
    id: `canon_evt:${c.code}`,
    code: c.code,
    label: c.label,
    domain: 'SYSTEM_BUSINESS_TYPE',
    subcategories: [...c.subcategories],
    aliases: [...c.aliases],
    sortOrder: c.sortOrder,
    isActive: true,
    isSystemManaged: true,
    businessValue: c.code,
  }))

  // Preserve custom unknown legacy codes visibly when editing an existing record
  const rawLegacy = legacyCode?.trim().toUpperCase()
  if (
    rawLegacy &&
    !CANONICAL_BY_CODE.has(rawLegacy) &&
    !LEGACY_EVENT_CODE_MAP[rawLegacy]
  ) {
    opts.push({
      id: `canon_evt_legacy:${rawLegacy}`,
      code: rawLegacy,
      label: `${rawLegacy} (Legacy)`,
      domain: 'INSTITUTION_CONFIGURABLE',
      subcategories: [],
      aliases: [rawLegacy],
      sortOrder: 999,
      isActive: false,
      isSystemManaged: false,
      businessValue: rawLegacy,
      isLegacy: true,
    })
  }
  return opts
}

export function buildEventSubcategoryOptions(
  categoryCode: string | null | undefined,
  extraSubcategories: readonly string[] = [],
  existingSubcategory?: string | null,
): ClassificationOption[] {
  const code = categoryCode?.trim().toUpperCase()
  if (!code) return []
  const canonical = CANONICAL_BY_CODE.get(code)
  const merged = normalizeDeduplicatedList([
    ...(canonical?.subcategories ?? []),
    ...extraSubcategories,
    ...(existingSubcategory?.trim() ? [existingSubcategory.trim()] : []),
    'Other',
  ])
  return merged.map((sub, idx) => ({
    id: `evt_sub:${code}:${sub.toLowerCase().replace(/\s+/g, '_')}`,
    code: sub,
    label: sub,
    domain: 'SYSTEM_BUSINESS_TYPE',
    aliases: [sub],
    sortOrder: sub === 'Other' ? 999 : (idx + 1) * 10,
    isActive: true,
    isSystemManaged: true,
    businessValue: sub,
  }))
}

/**
 * Checks whether a (categoryCode, subcategory) pair is valid under the canonical
 * Sprint 8.7 event taxonomy. Rejects cross-category mismatches (e.g. SPORTS + Hackathon).
 */
export function validateCanonicalEventPair(
  categoryCode: string | null | undefined,
  subcategory: string | null | undefined,
): { valid: boolean; reason?: string } {
  const code = categoryCode?.trim().toUpperCase()
  if (!code) return { valid: true }
  const canonical = CANONICAL_BY_CODE.get(code)
  if (!canonical) {
    return { valid: false, reason: `Unknown event category "${categoryCode}".` }
  }
  const sub = subcategory?.trim().replace(/\s+/g, ' ')
  if (!sub || sub.toLowerCase() === 'other') return { valid: true }

  const allowed = canonical.subcategories.some((s) => s.toLowerCase() === sub.toLowerCase())
  if (!allowed) {
    return {
      valid: false,
      reason: `Subcategory "${sub}" does not belong to category "${canonical.label}".`,
    }
  }
  return { valid: true }
}
