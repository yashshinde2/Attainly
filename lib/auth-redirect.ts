const PORTAL_BY_ROLE: Record<string, string> = {
  INSTITUTION_ADMIN: '/admin',
  DEPARTMENT_COORDINATOR: '/admin/verifications',
  FACULTY: '/faculty',
  STUDENT: '/student',
}

const COORDINATOR_BLOCKED_PATHS = [
  '/admin/people',
  '/admin/settings',
  '/admin/departments',
  '/admin/courses',
]

function isRoleCompatiblePath(pathname: string, roleKey?: string | null): boolean {
  if (!roleKey) return false
  if (pathname === '/student' || pathname.startsWith('/student/')) {
    return roleKey === 'STUDENT'
  }
  if (pathname === '/faculty' || pathname.startsWith('/faculty/')) {
    return roleKey === 'FACULTY'
  }
  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    if (roleKey === 'INSTITUTION_ADMIN') return true
    if (roleKey === 'DEPARTMENT_COORDINATOR') {
      return !COORDINATOR_BLOCKED_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))
    }
    return false
  }
  return pathname === '/'
}

/**
 * Validates a callbackUrl against open-redirect vectors (external origins,
 * protocol-relative `//evil.com`, backslashes `/\evil.com`, encoded slashes,
 * control characters, and `/login` loops).
 */
export function sanitizeCallbackUrl(raw: string | null | undefined, origin: string): string | null {
  if (!raw || typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || /[\u0000-\u001f\u007f\\]/.test(trimmed)) return null
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null

  try {
    const decodedOnce = decodeURIComponent(trimmed)
    if (decodedOnce.startsWith('//') || /[\u0000-\u001f\u007f\\]/.test(decodedOnce)) {
      return null
    }
  } catch {
    return null
  }

  try {
    const parsed = new URL(trimmed, origin)
    if (parsed.origin !== origin) return null
    if (parsed.pathname === '/login' || parsed.pathname.startsWith('/login/')) return null
    if (parsed.pathname.startsWith('//')) return null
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
  if (safeCallback) {
    try {
      const pathname = new URL(safeCallback, input.origin).pathname
      if (isRoleCompatiblePath(pathname, input.roleKey)) {
        return safeCallback
      }
    } catch {
      // Fall through to role portal
    }
  }
  if (input.roleKey && PORTAL_BY_ROLE[input.roleKey]) {
    return PORTAL_BY_ROLE[input.roleKey]
  }
  return '/'
}
