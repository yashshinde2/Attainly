import type { ClassificationOption } from './types'

/**
 * Builds deterministic hierarchical discovery options for categories with configured subcategories.
 * Example: parent `Sports` + child `Cricket` -> `{ code: "SPORTS::Cricket", label: "Sports → Cricket", parentCode: "SPORTS", businessValue: "Cricket" }`
 * Distinct paths are always emitted when two parents share the same child label.
 */
export function buildHierarchicalCategoryPathOptions(
  parents: readonly ClassificationOption[],
): Array<ClassificationOption & { targetCategoryCode: string; targetSubcategory: string }> {
  const out: Array<ClassificationOption & { targetCategoryCode: string; targetSubcategory: string }> = []
  for (const parent of parents) {
    if (!parent.subcategories || parent.subcategories.length === 0) continue
    for (const sub of parent.subcategories) {
      const trimmedSub = sub.trim()
      if (!trimmedSub) continue
      out.push({
        id: `path:${parent.code}::${trimmedSub}`,
        code: `${parent.code}::${trimmedSub}`,
        label: `${parent.label} → ${trimmedSub}`,
        description: `Under ${parent.label}`,
        domain: parent.domain,
        groupCode: parent.groupCode,
        groupLabel: parent.groupLabel,
        parentCode: parent.code,
        aliases: [trimmedSub, parent.label, parent.code, ...parent.aliases],
        sortOrder: parent.sortOrder,
        isActive: parent.isActive,
        isSystemManaged: parent.isSystemManaged,
        businessValue: `${parent.code}::${trimmedSub}`,
        isLegacy: parent.isLegacy,
        targetCategoryCode: parent.code,
        targetSubcategory: trimmedSub,
      })
    }
  }
  return out
}

/**
 * Resolves the child subcategory list for a given parent code.
 * Preserves an existing legacy subcategory visibly when editing historical records.
 */
export function resolveChildSubcategoryOptions(
  parent: ClassificationOption | undefined,
  legacySubcategory?: string | null,
): ClassificationOption[] {
  const subs = parent?.subcategories ?? []
  const result: ClassificationOption[] = subs.map((sub, idx) => ({
    id: `sub:${parent?.code ?? 'none'}:${sub}`,
    code: sub,
    label: sub,
    domain: parent?.domain ?? 'INSTITUTION_CONFIGURABLE',
    parentCode: parent?.code,
    aliases: [sub],
    sortOrder: (idx + 1) * 10,
    isActive: true,
    isSystemManaged: false,
    businessValue: sub,
  }))
  const leg = legacySubcategory?.trim()
  if (leg && !subs.some((s) => s.toLowerCase() === leg.toLowerCase())) {
    result.push({
      id: `sub_legacy:${parent?.code ?? 'none'}:${leg}`,
      code: leg,
      label: `${leg} (Legacy)`,
      domain: parent?.domain ?? 'INSTITUTION_CONFIGURABLE',
      parentCode: parent?.code,
      aliases: [leg],
      sortOrder: 999,
      isActive: false,
      isSystemManaged: false,
      businessValue: leg,
      isLegacy: true,
    })
  }
  return result
}

// ────────────────────────────────────────────────────────────
// Session-scoped in-memory recency (NO localStorage, NO PII)
// ────────────────────────────────────────────────────────────

const MAX_RECENT_ITEMS = 4
const recentStore = new Map<string, string[]>()

export function recordRecentClassification(scopeKey: string | undefined, code: string): void {
  if (!scopeKey || !code) return
  const current = recentStore.get(scopeKey) ?? []
  const next = [code, ...current.filter((c) => c !== code)].slice(0, MAX_RECENT_ITEMS)
  recentStore.set(scopeKey, next)
}

export function getRecentClassificationCodes(scopeKey: string | undefined): string[] {
  if (!scopeKey) return []
  return recentStore.get(scopeKey) ?? []
}

export function clearRecentClassifications(scopeKey?: string): void {
  if (scopeKey) {
    recentStore.delete(scopeKey)
  } else {
    recentStore.clear()
  }
}
