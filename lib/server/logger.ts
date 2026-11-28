const SENSITIVE_KEY_RE =
  /password|secret|token|authorization|cookie|hash|aadhaar|pan|phone|email|ssn/i

export function sanitizeLogMeta(meta?: Record<string, unknown>): Record<string, unknown> {
  if (!meta) return {}
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(meta)) {
    if (SENSITIVE_KEY_RE.test(k)) {
      out[k] = '[REDACTED]'
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = sanitizeLogMeta(v as Record<string, unknown>)
    } else {
      out[k] = v
    }
  }
  return out
}

export function logOperationalEvent(
  level: 'info' | 'warn' | 'error',
  event: string,
  meta?: Record<string, unknown>,
): void {
  const payload = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event,
    ...sanitizeLogMeta(meta),
  })
  if (level === 'error') console.error(payload)
  else if (level === 'warn') console.warn(payload)
  else console.log(payload)
}
