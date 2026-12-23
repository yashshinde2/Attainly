import type { ClassificationOption } from './types'

/**
 * Deterministic normalization for classification search:
 * - Unicode-safe lowercase
 * - Replaces common separators with spaces
 * - Collapses repeated whitespace
 */
export function normalizeSearchText(input: string | null | undefined): string {
  if (!input) return ''
  return input
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[_/\\\-.,:;()[\]{}'"&!?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export interface ClassificationSearchOptions {
  /** Include inactive options (e.g. for historical filtering or editing) */
  includeInactive?: boolean
  /** Optional parent group or parent code filter */
  groupCode?: string
  /** Optional parent code filter */
  parentCode?: string
}

/**
 * Ranks and filters classification options deterministically with zero external deps.
 * Priority:
 * 0 = exact label match
 * 1 = label prefix match
 * 2 = exact/prefix code match
 * 3 = exact/prefix alias match
 * 4 = label or code substring match
 * 5 = alias, description, groupLabel, or subcategory token match
 * Tie-breaker: sortOrder -> label (localeCompare) -> code (localeCompare)
 */
export function searchClassifications<T extends ClassificationOption>(
  options: readonly T[],
  query: string | null | undefined,
  opts: ClassificationSearchOptions = {},
): T[] {
  const seen = new Set<string>()
  const deduped: T[] = []
  for (const opt of options) {
    const key = opt.code || opt.id
    if (seen.has(key)) continue
    seen.add(key)
    if (!opts.includeInactive && !opt.isActive && !opt.isLegacy) continue
    if (opts.groupCode && opt.groupCode !== opts.groupCode) continue
    if (opts.parentCode && opt.parentCode !== opts.parentCode) continue
    deduped.push(opt)
  }

  const compareTieBreak = (a: T, b: T): number =>
    a.sortOrder - b.sortOrder ||
    a.label.localeCompare(b.label) ||
    a.code.localeCompare(b.code)

  const normQuery = normalizeSearchText(query)
  if (!normQuery) {
    return deduped.sort(compareTieBreak)
  }

  const tokens = normQuery.split(' ').filter(Boolean)
  const scored: Array<{ option: T; rank: number }> = []

  for (const opt of deduped) {
    const label = normalizeSearchText(opt.label)
    const code = normalizeSearchText(opt.code)
    const aliases = opt.aliases.map((a) => normalizeSearchText(a)).filter(Boolean)
    const groupLabel = normalizeSearchText(opt.groupLabel)
    const description = normalizeSearchText(opt.description)
    const subcats = (opt.subcategories ?? []).map((s) => normalizeSearchText(s)).filter(Boolean)

    let rank: number | null = null
    if (label === normQuery) {
      rank = 0
    } else if (label.startsWith(normQuery)) {
      rank = 1
    } else if (code === normQuery || code.startsWith(normQuery)) {
      rank = 2
    } else if (aliases.some((a) => a === normQuery || a.startsWith(normQuery))) {
      rank = 3
    } else if (label.includes(normQuery) || code.includes(normQuery)) {
      rank = 4
    } else {
      const haystack = [label, code, ...aliases, groupLabel, description, ...subcats].join(' ')
      if (tokens.every((t) => haystack.includes(t))) {
        rank = 5
      }
    }

    if (rank !== null) {
      scored.push({ option: opt, rank })
    }
  }

  return scored
    .sort((a, b) => a.rank - b.rank || compareTieBreak(a.option, b.option))
    .map((s) => s.option)
}

/**
 * Groups options deterministically while preserving group ordering and option order inside each group.
 */
export function groupClassifications<T extends ClassificationOption>(
  options: readonly T[],
  groups: readonly { code: string; label: string; sortOrder: number }[],
): Array<{ code: string; label: string; options: T[] }> {
  const byGroup = new Map<string, T[]>()
  for (const opt of options) {
    const g = opt.groupCode ?? 'OTHER'
    const list = byGroup.get(g)
    if (list) list.push(opt)
    else byGroup.set(g, [opt])
  }

  const knownCodes = new Set(groups.map((g) => g.code))
  const result = [...groups]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((g) => ({
      code: g.code,
      label: g.label,
      options: byGroup.get(g.code) ?? [],
    }))
    .filter((g) => g.options.length > 0)

  const leftover: T[] = []
  for (const [code, list] of byGroup.entries()) {
    if (!knownCodes.has(code)) leftover.push(...list)
  }
  if (leftover.length > 0) {
    result.push({ code: 'OTHER', label: 'Other', options: leftover })
  }
  return result
}
