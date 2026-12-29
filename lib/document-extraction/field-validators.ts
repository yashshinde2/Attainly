export interface ParsedDateResult {
  /** ISO YYYY-MM-DD when unambiguous and valid. */
  iso?: string
  ambiguous: boolean
  raw: string
  warning?: string
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1990 || year > 2060) return false
  if (month < 1 || month > 12) return false
  if (day < 1 || day > 31) return false
  const dt = new Date(Date.UTC(year, month - 1, day))
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  )
}

function toIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/**
 * Parses common certificate date formats:
 * - YYYY-MM-DD
 * - DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY (flags ambiguous when both parts <= 12 and differ)
 * - Month-name dates: "12 March 2025", "March 12, 2025", "12th Mar 2025", "Mar 2025" (unsupported without day)
 */
export function parseCertificateDate(rawInput: string): ParsedDateResult | null {
  const raw = rawInput.trim().replace(/\s+/g, ' ')
  if (!raw) return null

  // 1. YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = raw.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/)
  if (isoMatch) {
    const year = Number(isoMatch[1])
    const month = Number(isoMatch[2])
    const day = Number(isoMatch[3])
    if (isValidCalendarDate(year, month, day)) {
      return { iso: toIsoDate(year, month, day), ambiguous: false, raw: isoMatch[0] }
    }
    return null
  }

  // 2. Ordinal / Month-name: "12th March 2025" or "12 Mar, 2025"
  const dmyText = raw.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?[\s,.-]+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?,?[\s,.-]+(\d{4})\b/i,
  )
  if (dmyText) {
    const day = Number(dmyText[1])
    const month = MONTH_MAP[dmyText[2].toLowerCase().replace('.', '')]
    const year = Number(dmyText[3])
    if (month && isValidCalendarDate(year, month, day)) {
      return { iso: toIsoDate(year, month, day), ambiguous: false, raw: dmyText[0] }
    }
    return null
  }

  // 3. Month-name first: "March 12, 2025" or "Dec 3rd 2025"
  const mdyText = raw.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?[\s,.-]+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i,
  )
  if (mdyText) {
    const month = MONTH_MAP[mdyText[1].toLowerCase().replace('.', '')]
    const day = Number(mdyText[2])
    const year = Number(mdyText[3])
    if (month && isValidCalendarDate(year, month, day)) {
      return { iso: toIsoDate(year, month, day), ambiguous: false, raw: mdyText[0] }
    }
    return null
  }

  // 4. Numeric DD/MM/YYYY or DD-MM-YYYY or MM/DD/YYYY
  const numeric = raw.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/)
  if (numeric) {
    const a = Number(numeric[1])
    const b = Number(numeric[2])
    const year = Number(numeric[3])

    // Unambiguously DD/MM/YYYY (first > 12)
    if (a > 12 && isValidCalendarDate(year, b, a)) {
      return { iso: toIsoDate(year, b, a), ambiguous: false, raw: numeric[0] }
    }
    // Unambiguously MM/DD/YYYY (second > 12)
    if (b > 12 && isValidCalendarDate(year, a, b)) {
      return { iso: toIsoDate(year, a, b), ambiguous: false, raw: numeric[0] }
    }
    // Same day and month (e.g. 05/05/2025)
    if (a === b && isValidCalendarDate(year, a, b)) {
      return { iso: toIsoDate(year, a, b), ambiguous: false, raw: numeric[0] }
    }
    // Ambiguous (both <= 12 and differ)
    if (isValidCalendarDate(year, b, a)) {
      return {
        iso: undefined,
        ambiguous: true,
        raw: numeric[0],
        warning: `Date "${numeric[0]}" is ambiguous (could be DD/MM/YYYY or MM/DD/YYYY). Enter manually.`,
      }
    }
  }

  return null
}

/**
 * Validates extracted verification URLs strictly (http/https only, no javascript:/data:).
 * Never auto-navigates to extracted URLs.
 */
export function validateVerificationUrl(raw: string): string | null {
  const trimmed = raw.trim().replace(/[.,;:)\]]+$/, '')
  if (!trimmed) return null
  const candidate = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+\/\S+$/i.test(trimmed)
      ? `https://${trimmed}`
      : null
  if (!candidate) return null
  try {
    const parsed = new URL(candidate)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
    if (!parsed.hostname.includes('.')) return null
    return parsed.toString()
  } catch {
    return null
  }
}

/**
 * Preserves exact credential ID characters without O->0, I->1/l, S->5, B->8, Z->2 substitutions.
 * Accepts numeric-only, mixed-case, hyphenated, and slash-separated identifiers.
 */
export function sanitizeCredentialId(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^[:#\-–—\s]+/, '')
    .replace(/[\s,.;:|]+$/, '')
    .replace(/\s+/g, '')
  if (cleaned.length < 4 || cleaned.length > 80) return null
  if (!/[A-Za-z0-9]/.test(cleaned)) return null
  if (/^(?:certificate|credential|number|verify|verification|online|issued|valid|date|none|null|id)$/i.test(cleaned)) {
    return null
  }
  return cleaned
}

/**
 * Returns true when an identifier mixes letters/digits that commonly trigger OCR
 * confusion (O/0, I/1/l, S/5, B/8, Z/2).
 */
export function hasConfusableIdChars(id: string): boolean {
  return /[O0I1lS5B8Z2]/.test(id)
}

export function normalizeDuration(raw: string): string | null {
  const trimmed = raw.trim().replace(/\s+/g, ' ').replace(/[.,;:]+$/, '')
  if (!trimmed || trimmed.length > 48) return null
  if (!/\b\d+(?:\.\d+)?\s*(?:hours?|hrs?|weeks?|wks?|months?|days?|minutes?|mins?)\b/i.test(trimmed)) {
    return null
  }
  return trimmed
}

export function normalizeSkillsList(raw: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of raw.split(/[,;|•·]+/)) {
    const cleaned = part.trim().replace(/^[-–—]\s*/, '').replace(/[.\s]+$/, '')
    if (cleaned.length < 2 || cleaned.length > 40) continue
    if (/^(?:and|or|with|the|for|in|of|to|on|by|skills?|earned|covered)$/i.test(cleaned)) continue
    const key = cleaned.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(cleaned)
    if (out.length >= 12) break
  }
  return out
}
