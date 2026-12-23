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
  const code = categoryCode?.trim()
  if (!code) return { valid: true }

  const isUnchangedLegacyCat =
    Boolean(options.existingCategoryCode) &&
    options.existingCategoryCode!.trim().toUpperCase() === code.toUpperCase()

  const cfg = await prisma.achievementCategoryConfig.findUnique({
    where: { institutionId_code: { institutionId, code } },
    select: { code: true, isActive: true, subcategories: true },
  })

  if (!cfg) {
    if (isUnchangedLegacyCat) return { valid: true }
    return { valid: false, reason: `Unknown achievement category "${code}" for this institution.` }
  }

  if (!cfg.isActive && !isUnchangedLegacyCat) {
    return { valid: false, reason: `Achievement category "${code}" is inactive and cannot be selected for new records.` }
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
        reason: `Subcategory "${sub}" does not belong to category "${cfg.code}".`,
      }
    }
  }

  return { valid: true }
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
