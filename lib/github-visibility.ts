export const GITHUB_PROJECT_VISIBILITY = ['PRIVATE_REVIEW', 'PROFILE_VISIBLE'] as const
export type GitHubProjectVisibility = (typeof GITHUB_PROJECT_VISIBILITY)[number]

export const MAX_FEATURED_PROJECTS = 6

export function isGitHubProjectVisibility(value: string): value is GitHubProjectVisibility {
  return value === 'PRIVATE_REVIEW' || value === 'PROFILE_VISIBLE'
}

export function parseGitHubProjectVisibility(raw: string): GitHubProjectVisibility {
  const trimmed = raw.trim()
  if (isGitHubProjectVisibility(trimmed)) {
    return trimmed
  }
  throw new Error(
    `Invalid project visibility "${trimmed}". Expected PRIVATE_REVIEW or PROFILE_VISIBLE.`,
  )
}

export function formatGitHubProjectVisibility(visibility: string): string {
  return visibility === 'PROFILE_VISIBLE' ? 'Profile Visible' : 'Private Review'
}

/**
 * Normalizes visibility, featured, and resume/CV inclusion consistently:
 * - PRIVATE_REVIEW projects can NEVER be featured or included in Resume / Academic CV.
 */
export function normalizeVisibilitySelection(input: {
  visibilityState: GitHubProjectVisibility
  includeInResume: boolean
  isFeatured: boolean
}): {
  visibilityState: GitHubProjectVisibility
  includeInResume: boolean
  isFeatured: boolean
} {
  if (input.visibilityState === 'PRIVATE_REVIEW') {
    return {
      visibilityState: 'PRIVATE_REVIEW',
      includeInResume: false,
      isFeatured: false,
    }
  }
  return {
    visibilityState: 'PROFILE_VISIBLE',
    includeInResume: Boolean(input.includeInResume),
    isFeatured: Boolean(input.isFeatured),
  }
}
