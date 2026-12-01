const PORTAL_BY_ROLE: Record<string, string> = {
  INSTITUTION_ADMIN: '/admin',
  DEPARTMENT_COORDINATOR: '/admin/verifications',
  FACULTY: '/faculty',
  STUDENT: '/student',
}

/**
 * Validates a callbackUrl against open-redirect vectors (external origins,
 * protocol-relative `//evil.com`, backslashes `/\evil.com`, and `/login` loops).
 */
export function sanitizeCallbackUrl(raw: string | null | undefined, origin: string): string | null {
  if (!raw || typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return null
  }
  try {
    const parsed = new URL(trimmed, origin)
    if (parsed.origin !== origin) return null
    if (parsed.pathname === '/login' || parsed.pathname.startsWith('/login/')) return null
    return `${parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    return null
  }
}

export function resolvePostLoginDestination(input: {
  roleKey?: string | null
  mustChangePassword?: boolean
  callbackUrl?: string | null
  origin: string
}): string {
  if (input.mustChangePassword) return '/change-password'
  const safeCallback = sanitizeCallbackUrl(input.callbackUrl, input.origin)
  if (safeCallback) return safeCallback
  if (input.roleKey && PORTAL_BY_ROLE[input.roleKey]) {
    return PORTAL_BY_ROLE[input.roleKey]
  }
  return '/'
}
