import 'server-only'
import { getCurrentPrincipalWithShellContext } from '@/lib/server/current-principal'
import { resolveDepartmentScope } from '@/lib/server/services/admin-command'

export interface TrustedAssistantPrincipalPayload {
  user_id: string
  institution_id: string
  role_key: 'STUDENT' | 'FACULTY' | 'COORDINATOR' | 'INSTITUTION_ADMIN'
  authorized_departments: string[] | null
  first_name: string
  permissions: readonly string[]
}

export function getAssistantServiceConfig() {
  const enabled = process.env.ATTAINLY_ASSISTANT_ENABLED === 'true'
  const baseUrl = (process.env.ATTAINLY_AI_BASE_URL ?? '').trim().replace(/\/+$/, '')
  const token = (process.env.ATTAINLY_AI_SERVICE_TOKEN ?? '').trim()
  return { enabled, baseUrl, token, configured: enabled && Boolean(baseUrl) && Boolean(token) }
}

/**
 * Single authoritative mapper from existing Attainly RBAC permissions + role
 * to the assistant principal role key. Never accepts browser-supplied identity.
 */
function deriveRoleKey(
  roleLabel: string,
  permissions: readonly string[],
): 'STUDENT' | 'FACULTY' | 'COORDINATOR' | 'INSTITUTION_ADMIN' {
  if (permissions.includes('institution:manage') || permissions.includes('user:manage')) {
    return 'INSTITUTION_ADMIN'
  }
  const label = roleLabel.toLowerCase()
  if (label.includes('coordinator') || permissions.includes('department:manage')) {
    return 'COORDINATOR'
  }
  if (
    label.includes('faculty') ||
    label.includes('professor') ||
    label.includes('teacher') ||
    permissions.includes('record:verify')
  ) {
    return 'FACULTY'
  }
  return 'STUDENT'
}

const HONORIFIC_RE = /^(?:dr|prof|professor|mr|mrs|ms|mx|shri|smt|miss|sir|madam)\.?$/i

/**
 * Extracts a friendly first name from a stored full name while skipping
 * leading academic/professional honorifics (e.g. "Dr. Aditya Patil" -> "Aditya").
 * Preserves Unicode / Devanagari names and avoids trailing punctuation.
 */
export function extractDisplayFirstName(fullName: string | null | undefined): string {
  const tokens = (fullName ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  for (const tok of tokens) {
    if (HONORIFIC_RE.test(tok)) continue
    return tok.replace(/[,.;:!?]+$/g, '')
  }
  return ''
}

export async function resolveTrustedAssistantPrincipal(): Promise<TrustedAssistantPrincipalPayload> {
  const ctx = await getCurrentPrincipalWithShellContext()
  const authorizedDepartments = await resolveDepartmentScope(ctx.principal).catch(() => null)
  const firstName = extractDisplayFirstName(ctx.userName)
  return {
    user_id: ctx.principal.userId,
    institution_id: ctx.principal.institutionId,
    role_key: deriveRoleKey(ctx.roleLabel, ctx.principal.permissions),
    authorized_departments: authorizedDepartments,
    first_name: firstName,
    permissions: ctx.principal.permissions,
  }
}
