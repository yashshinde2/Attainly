import 'server-only'
import { cache } from 'react'
import { prisma } from '@/lib/server/db'
import { ClientError } from '@/lib/server/api-error'
import { type AuthenticatedPrincipal } from '@/lib/server/authorization'
import {
  buildAchievementCategoryOptions,
  buildEventCategoryOptions,
  REPORT_DISCOVERY_OPTIONS,
  VERIFICATION_ENTITY_OPTIONS,
} from '@/lib/classifications/catalog'
import {
  CANONICAL_EVENT_TAXONOMY,
  validateCanonicalEventPair,
} from '@/lib/classifications/event-taxonomy'
import type { ClassificationOption } from '@/lib/classifications/types'

/**
 * Request-scoped (no global cross-tenant cache) loader for AchievementCategoryConfig.
 */
const loadInstitutionAchievementConfigs = cache(async (institutionId: string) => {
  return prisma.achievementCategoryConfig.findMany({
    where: { institutionId },
    orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
    select: {
      id: true,
      code: true,
      name: true,
      subcategories: true,
      isActive: true,
      sortOrder: true,
    },
  })
})

/**
 * Request-scoped (no global cross-tenant cache) loader for EventCategoryConfig.
 */
const loadInstitutionEventConfigs = cache(async (institutionId: string) => {
  return prisma.eventCategoryConfig.findMany({
    where: { institutionId },
    orderBy: [{ code: 'asc' }],
    select: {
      id: true,
      code: true,
      label: true,
      subcategories: true,
      isActive: true,
    },
  })
})

export async function resolveAchievementCategoriesForInstitution(
  principal: AuthenticatedPrincipal,
  options: { forNewRecord?: boolean; legacyCode?: string | null } = {},
): Promise<ClassificationOption[]> {
  const configs = await loadInstitutionAchievementConfigs(principal.institutionId)
  return buildAchievementCategoryOptions(configs, options)
}

export async function resolveEventCategoriesForInstitution(
  principal: AuthenticatedPrincipal,
  options: { forNewRecord?: boolean; legacyCode?: string | null } = {},
): Promise<ClassificationOption[]> {
  const configs = await loadInstitutionEventConfigs(principal.institutionId)
  return buildEventCategoryOptions(configs, options)
}

function singularizeToken(value: string): string {
  const norm = value.trim().toLowerCase().replace(/\s+/g, ' ')
  if (norm.endsWith('s') && norm.length > 3 && !norm.endsWith('ss')) {
    return norm.slice(0, -1)
  }
  return norm
}

function matchesCategoryToken(raw: string, cfg: { code: string; name: string }): boolean {
  const s = singularizeToken(raw)
  return (
    s === singularizeToken(cfg.code) ||
    s === singularizeToken(cfg.name) ||
    s === cfg.code.trim().toLowerCase() ||
    s === cfg.name.trim().toLowerCase()
  )
}

/**
 * Resolves and normalizes an achievement category/subcategory pair against the
 * institution's authoritative AchievementCategoryConfig:
 * - Preserves configured reporting codes (e.g. HACKATHON with legacy category TECHNICAL).
 * - Drops redundant self-named subcategories (e.g. HACKATHON + "Hackathon" -> subcategory: null).
 * - Recovers TECHNICAL + "Hackathons" / "Hackathon" -> categoryCode: HACKATHON, subcategory: null.
 * - Matches configured subcategories case-insensitively with trimmed whitespace.
 * - Strictly rejects cross-domain mismatches (e.g. SPORTS + "Hackathon").
 */
export async function normalizeAchievementCategorySelection(
  institutionId: string,
  categoryCode: string | null | undefined,
  subcategory: string | null | undefined,
  options: {
    existingCategoryCode?: string | null
    existingSubcategory?: string | null
  } = {},
): Promise<{
  valid: boolean
  categoryCode: string | null
  subcategory: string | null
  reason?: string
}> {
  const rawCode = categoryCode?.trim()
  if (!rawCode) {
    return { valid: true, categoryCode: null, subcategory: subcategory?.trim() || null }
  }
  const upperCode = rawCode.toUpperCase()
  const isUnchangedLegacyCat =
    Boolean(options.existingCategoryCode) &&
    options.existingCategoryCode!.trim().toUpperCase() === upperCode

  const allConfigs = await loadInstitutionAchievementConfigs(institutionId)
  const cfg = allConfigs.find((c) => c.code.trim().toUpperCase() === upperCode)

  if (!cfg) {
    if (isUnchangedLegacyCat) {
      return { valid: true, categoryCode: rawCode, subcategory: subcategory?.trim() || null }
    }
    return {
      valid: false,
      categoryCode: rawCode,
      subcategory: subcategory?.trim() || null,
      reason: `Please select a valid achievement category configured for your institution.`,
    }
  }

  if (!cfg.isActive && !isUnchangedLegacyCat) {
    return {
      valid: false,
      categoryCode: cfg.code,
      subcategory: subcategory?.trim() || null,
      reason: `"${cfg.name}" is inactive and cannot be selected for new achievements.`,
    }
  }

  const rawSub = subcategory?.trim().replace(/\s+/g, ' ') || ''
  if (!rawSub) {
    return { valid: true, categoryCode: cfg.code, subcategory: null }
  }

  // Exact or case-insensitive match against configured subcategories for this parent
  const matchedSub = cfg.subcategories.find(
    (s) => s.trim().toLowerCase() === rawSub.toLowerCase(),
  )
  if (matchedSub) {
    return { valid: true, categoryCode: cfg.code, subcategory: matchedSub.trim() }
  }

  // Singular/plural match against configured subcategories
  const singularMatchedSub = cfg.subcategories.find(
    (s) => singularizeToken(s) === singularizeToken(rawSub),
  )
  if (singularMatchedSub) {
    return { valid: true, categoryCode: cfg.code, subcategory: singularMatchedSub.trim() }
  }

  // Drop redundant self-name (e.g. HACKATHON + "Hackathon" or "Hackathons")
  if (matchesCategoryToken(rawSub, cfg)) {
    return { valid: true, categoryCode: cfg.code, subcategory: null }
  }

  // Recover TECHNICAL + "Hackathon" / "Hackathons" -> active HACKATHON category (subcategory: null)
  if (cfg.code.toUpperCase() === 'TECHNICAL') {
    const hackCfg = allConfigs.find(
      (c) => c.isActive && c.code.toUpperCase() === 'HACKATHON',
    )
    if (hackCfg && matchesCategoryToken(rawSub, hackCfg)) {
      return { valid: true, categoryCode: hackCfg.code, subcategory: null }
    }
  }

  // Preserve unchanged legacy subcategory on edit
  const isUnchangedLegacySub =
    isUnchangedLegacyCat &&
    Boolean(options.existingSubcategory) &&
    options.existingSubcategory!.trim().toLowerCase() === rawSub.toLowerCase()
  if (isUnchangedLegacySub) {
    return { valid: true, categoryCode: cfg.code, subcategory: rawSub }
  }

  // If category has zero configured children, permit custom subcategory text
  if (cfg.subcategories.length === 0) {
    return { valid: true, categoryCode: cfg.code, subcategory: rawSub }
  }

  return {
    valid: false,
    categoryCode: cfg.code,
    subcategory: rawSub,
    reason: `"${rawSub}" is not a valid subcategory under "${cfg.name}". Please choose a subcategory from the list.`,
  }
}

/**
 * Validates parent-child achievement category/subcategory against the institution's config.
 * - Rejects unknown/foreign categories.
 * - Rejects inactive categories for new records (allows unchanged historical values on edit).
 * - Rejects subcategories not belonging to the selected parent category (unless unchanged legacy value).
 */
export async function validateAchievementCategorySelection(
  institutionId: string,
  categoryCode: string | null | undefined,
  subcategory: string | null | undefined,
  options: {
    existingCategoryCode?: string | null
    existingSubcategory?: string | null
  } = {},
): Promise<{ valid: boolean; reason?: string }> {
  const res = await normalizeAchievementCategorySelection(
    institutionId,
    categoryCode,
    subcategory,
    options,
  )
  return res.valid ? { valid: true } : { valid: false, reason: res.reason }
}

/**
 * Throws ClientError(400) if achievement category/subcategory validation fails.
 */
export async function assertValidAchievementCategorySelection(
  institutionId: string,
  categoryCode: string | null | undefined,
  subcategory: string | null | undefined,
  options: { existingCategoryCode?: string | null; existingSubcategory?: string | null } = {},
): Promise<void> {
  const res = await validateAchievementCategorySelection(institutionId, categoryCode, subcategory, options)
  if (!res.valid) {
    throw new ClientError(res.reason ?? 'Invalid achievement category selection.', 400)
  }
}

/**
 * Validates parent-child event category/subcategory against the institution's config.
 */
export async function validateEventCategorySelection(
  institutionId: string,
  categoryCode: string | null | undefined,
  subcategory: string | null | undefined,
  options: {
    existingCategoryCode?: string | null
    existingSubcategory?: string | null
  } = {},
): Promise<{ valid: boolean; reason?: string }> {
  const code = categoryCode?.trim()
  if (!code) return { valid: true }

  const isUnchangedLegacyCat =
    Boolean(options.existingCategoryCode) &&
    options.existingCategoryCode!.trim().toUpperCase() === code.toUpperCase()

  // Sprint 8.7: Accept canonical broad event categories first (e.g. TECHNICAL > Hackathon)
  // and strictly reject cross-category mismatches (e.g. SPORTS > Hackathon).
  const canonicalMatch = CANONICAL_EVENT_TAXONOMY.find((c) => c.code === code.toUpperCase())
  if (canonicalMatch) {
    const cfgForCanon = await prisma.eventCategoryConfig.findUnique({
      where: { institutionId_code: { institutionId, code: canonicalMatch.code } },
      select: { isActive: true, subcategories: true },
    })
    if (cfgForCanon && !cfgForCanon.isActive && !isUnchangedLegacyCat) {
      return {
        valid: false,
        reason: `Event category "${canonicalMatch.label}" is inactive for this institution.`,
      }
    }
    const sub = subcategory?.trim()
    const isUnchangedLegacySub =
      isUnchangedLegacyCat &&
      Boolean(options.existingSubcategory) &&
      options.existingSubcategory!.trim().toLowerCase() === sub?.toLowerCase()
    if (isUnchangedLegacySub) return { valid: true }
    const check = validateCanonicalEventPair(canonicalMatch.code, sub)
    if (check.valid) return { valid: true }
    if (
      sub &&
      cfgForCanon &&
      cfgForCanon.subcategories.some((s) => s.trim().toLowerCase() === sub.toLowerCase())
    ) {
      return { valid: true }
    }
    return check
  }

  const cfg = await prisma.eventCategoryConfig.findUnique({
    where: { institutionId_code: { institutionId, code } },
    select: { code: true, isActive: true, subcategories: true },
  })

  if (!cfg) {
    if (isUnchangedLegacyCat) return { valid: true }
    return { valid: false, reason: `Unknown event category "${code}" for this institution.` }
  }

  if (!cfg.isActive && !isUnchangedLegacyCat) {
    return { valid: false, reason: `Event category "${code}" is inactive and cannot be selected for new records.` }
  }

  const sub = subcategory?.trim()
  if (sub) {
    const isUnchangedLegacySub =
      isUnchangedLegacyCat &&
      Boolean(options.existingSubcategory) &&
      options.existingSubcategory!.trim().toLowerCase() === sub.toLowerCase()
    const allowedSubs = cfg.subcategories.map((s) => s.trim().toLowerCase())
    if (allowedSubs.length > 0 && !allowedSubs.includes(sub.toLowerCase()) && !isUnchangedLegacySub) {
      return {
        valid: false,
        reason: `Subcategory "${sub}" does not belong to event category "${cfg.code}".`,
      }
    }
  }

  return { valid: true }
}

export function resolveAuthorizedVerificationEntityOptions(
  principal: AuthenticatedPrincipal,
): ClassificationOption[] {
  if (!principal.permissions.includes('record:verify')) return []
  return [...VERIFICATION_ENTITY_OPTIONS]
}

export function resolveAuthorizedReportDiscoveryOptions(
  principal: AuthenticatedPrincipal,
): ClassificationOption[] {
  if (!principal.permissions.includes('report:view')) return []
  return [...REPORT_DISCOVERY_OPTIONS]
}
