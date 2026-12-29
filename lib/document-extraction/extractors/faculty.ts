import type {
  DocumentExtractionResult,
  ExtractedFieldCandidate,
} from '../types'
import { parseCertificateDate } from '../field-validators'
import { scoreExtractedCandidate } from '../candidate-scoring'

export type FacultyProgramTypeCode =
  | 'FDP'
  | 'STTP'
  | 'WORKSHOP'
  | 'SEMINAR'
  | 'CONFERENCE'
  | 'TRAINING'

export type FacultyProgramModeCode = 'ONLINE' | 'OFFLINE' | 'HYBRID'

export interface FacultyDevelopmentExtractionCandidates {
  programType?: ExtractedFieldCandidate<FacultyProgramTypeCode>
  title?: ExtractedFieldCandidate<string>
  organizer?: ExtractedFieldCandidate<string>
  sponsor?: ExtractedFieldCandidate<string>
  mode?: ExtractedFieldCandidate<FacultyProgramModeCode>
  durationDays?: ExtractedFieldCandidate<number>
  startDate?: ExtractedFieldCandidate<string>
  endDate?: ExtractedFieldCandidate<string>
  role?: ExtractedFieldCandidate<string>
  level?: ExtractedFieldCandidate<'INSTITUTIONAL' | 'STATE' | 'NATIONAL' | 'INTERNATIONAL'>
  recipientName?: ExtractedFieldCandidate<string>
  warnings: string[]
}

export interface FacultyDevelopmentExtractionOutput {
  document: DocumentExtractionResult
  fields: FacultyDevelopmentExtractionCandidates
  processingMs: number
}

function cleanLine(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

function findRegion(doc: DocumentExtractionResult, needle: string | undefined) {
  if (!needle) return undefined
  const norm = needle.toLowerCase().replace(/\s+/g, '')
  if (norm.length < 3) return undefined
  for (const page of doc.pages) {
    if (!page.regions?.length) continue
    for (const r of page.regions) {
      if (r.text.toLowerCase().replace(/\s+/g, '').includes(norm)) return r
    }
  }
  return undefined
}

const MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
}

function toIso(y: number, m: number, d: number): string | null {
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/**
 * Extracts program start and end dates from common FDP/STTP/workshop date range formats:
 * - "12 June 2026 to 16 June 2026"
 * - "12th to 16th June 2026"
 * - "June 12–16, 2026"
 * - "12/06/2026 - 16/06/2026"
 * - "28 December 2025 to 3 January 2026"
 */
export function parseFacultyDateRange(text: string): {
  startDate?: ExtractedFieldCandidate<string>
  endDate?: ExtractedFieldCandidate<string>
  warning?: string
} {
  // 1. Same-month numeric-day range: "12th to 16th June 2026" / "12–16 June 2026"
  const sameMonthDayFirst = text.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?\s*(?:to|–|—|-)\s*(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s*,?\s*(\d{4})\b/i,
  )
  if (sameMonthDayFirst) {
    const d1 = Number(sameMonthDayFirst[1])
    const d2 = Number(sameMonthDayFirst[2])
    const m = MONTH_MAP[sameMonthDayFirst[3].toLowerCase()]
    const y = Number(sameMonthDayFirst[4])
    const startIso = toIso(y, m, d1)
    const endIso = toIso(y, m, d2)
    if (startIso && endIso && endIso >= startIso) {
      return {
        startDate: { value: startIso, state: 'extracted', source: 'date-range', confidence: 90, rawMatch: sameMonthDayFirst[0] },
        endDate: { value: endIso, state: 'extracted', source: 'date-range', confidence: 90, rawMatch: sameMonthDayFirst[0] },
      }
    }
  }

  // 2. Same-month month-first range: "June 12–16, 2026"
  const sameMonthFirst = text.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?\s*(?:to|–|—|-)\s*(\d{1,2})(?:st|nd|rd|th)?\s*,?\s*(\d{4})\b/i,
  )
  if (sameMonthFirst) {
    const m = MONTH_MAP[sameMonthFirst[1].toLowerCase()]
    const d1 = Number(sameMonthFirst[2])
    const d2 = Number(sameMonthFirst[3])
    const y = Number(sameMonthFirst[4])
    const startIso = toIso(y, m, d1)
    const endIso = toIso(y, m, d2)
    if (startIso && endIso && endIso >= startIso) {
      return {
        startDate: { value: startIso, state: 'extracted', source: 'date-range', confidence: 90, rawMatch: sameMonthFirst[0] },
        endDate: { value: endIso, state: 'extracted', source: 'date-range', confidence: 90, rawMatch: sameMonthFirst[0] },
      }
    }
  }

  // 3. Full two-date range (handles cross-month and cross-year: "28 December 2025 to 3 January 2026", "12/06/2026 - 16/06/2026")
  const twoDateRange = text.match(
    /\b(\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+\s*,?\s*\d{4}|\d{1,2}[/\-.]\d{1,2}[/\-.]\d{4}|\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2})\s*(?:to|–|—|-)\s*(\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+\s*,?\s*\d{4}|\d{1,2}[/\-.]\d{1,2}[/\-.]\d{4}|\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2})\b/i,
  )
  if (twoDateRange) {
    const p1 = parseCertificateDate(twoDateRange[1])
    const p2 = parseCertificateDate(twoDateRange[2])
    if (p1?.ambiguous || p2?.ambiguous) {
      return {
        warning: 'Ambiguous numeric date range detected. Please confirm start and end dates manually.',
      }
    }
    if (p1?.iso && p2?.iso) {
      if (p2.iso < p1.iso) {
        return {
          warning: `Parsed end date (${p2.iso}) is earlier than start date (${p1.iso}). Please enter dates manually.`,
        }
      }
      return {
        startDate: { value: p1.iso, state: 'extracted', source: 'date-range', confidence: 88, rawMatch: twoDateRange[0] },
        endDate: { value: p2.iso, state: 'extracted', source: 'date-range', confidence: 88, rawMatch: twoDateRange[0] },
      }
    }
  }

  // 4. Single explicit event date fallback (held on / conducted on)
  const single = text.match(/\b(?:held\s+on|conducted\s+on|organized\s+on|organised\s+on)\s*[:\-–—]?\s*([^\n,;]{6,28})/i)
  if (single?.[1]) {
    const parsed = parseCertificateDate(single[1])
    if (parsed?.iso) {
      return {
        startDate: { value: parsed.iso, state: 'needs-review', source: 'event-date', warning: 'Single event date found. Confirm start and end dates.', rawMatch: parsed.raw },
        endDate: { value: parsed.iso, state: 'needs-review', source: 'event-date', warning: 'Single event date found. Confirm start and end dates.', rawMatch: parsed.raw },
      }
    }
  }

  return {}
}

const WORD_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  fourteen: 14,
}

function extractDurationDays(text: string): ExtractedFieldCandidate<number> | undefined {
  const m = text.match(
    /\b(one|two|three|four|five|six|seven|eight|nine|ten|fourteen|\d{1,3})[\-\s]+(day|days|week|weeks)\b/i,
  )
  if (!m) return undefined
  const rawNum = m[1].toLowerCase()
  const count = WORD_NUMBERS[rawNum] ?? Number(rawNum)
  if (!Number.isFinite(count) || count < 1 || count > 365) return undefined
  const isWeek = /^week/i.test(m[2])
  const days = isWeek ? count * 7 : count
  return {
    value: days,
    state: 'needs-review',
    source: 'duration-phrase',
    warning: isWeek
      ? `Normalized "${m[0]}" to ${days} days. Please confirm.`
      : `Detected "${m[0]}". Please confirm.`,
    rawMatch: m[0],
  }
}

const PROGRAM_TYPE_PATTERNS: ReadonlyArray<{
  code: FacultyProgramTypeCode
  pattern: RegExp
}> = [
  { code: 'STTP', pattern: /\b(?:sttp|short[\-\s]+term\s+training\s+program(?:me)?)\b/i },
  { code: 'FDP', pattern: /\b(?:fdp|faculty\s+development\s+program(?:me)?|refresher\s+course|orientation\s+program(?:me)?)\b/i },
  { code: 'CONFERENCE', pattern: /\b(?:conference|symposium|colloquium)\b/i },
  { code: 'WORKSHOP', pattern: /\b(?:workshop|bootcamp|hands[\-\s]+on\s+training)\b/i },
  { code: 'SEMINAR', pattern: /\b(?:seminar|webinar)\b/i },
  { code: 'TRAINING', pattern: /\btraining\s+program(?:me)?\b/i },
]

function extractProgramType(
  title: string | undefined,
  fullText: string,
): ExtractedFieldCandidate<FacultyProgramTypeCode> | undefined {
  const titleText = title ?? ''
  const hits: Array<{ code: FacultyProgramTypeCode; score: number; raw: string }> = []
  for (const { code, pattern } of PROGRAM_TYPE_PATTERNS) {
    const tm = titleText.match(pattern)
    const bm = fullText.match(pattern)
    if (tm || bm) {
      hits.push({ code, score: tm ? 80 : 45, raw: (tm ?? bm)![0] })
    }
  }
  if (hits.length === 0) return undefined
  hits.sort((a, b) => b.score - a.score)
  const ambiguous = hits.length >= 2 && hits[0].score === hits[1].score
  return {
    value: hits[0].code,
    state: ambiguous ? 'needs-review' : hits[0].score >= 80 ? 'extracted' : 'needs-review',
    source: 'program-type',
    confidence: ambiguous ? 60 : hits[0].score,
    candidates: ambiguous ? hits.map((h) => h.code) : undefined,
    warning: ambiguous
      ? `Multiple program types detected (${hits.map((h) => h.code).join(', ')}). Please confirm.`
      : hits[0].score < 80
        ? `Matched "${hits[0].raw}" in document body. Please confirm program type.`
        : undefined,
    rawMatch: hits[0].raw,
  }
}

function cleanOrg(raw: string): string {
  return cleanLine(raw)
    .replace(/\s+(?:under\s+(?:an?|the)\b|sponsored\s+by\b|funded\s+by\b|supported\s+by\b|approved\s+by\b|in\s+association\s+with\b|in\s+collaboration\s+with\b|from\s+\d|held\s+(?:on|from)|dated\b|on\s+\d).*$/i, '')
    .replace(/[,;:.\-–—]+$/, '')
    .trim()
}

function extractOrganizerAndSponsor(
  doc: DocumentExtractionResult,
  fullText: string,
  confidence?: number,
): {
  organizer?: ExtractedFieldCandidate<string>
  sponsor?: ExtractedFieldCandidate<string>
} {
  let organizer: ExtractedFieldCandidate<string> | undefined
  let sponsor: ExtractedFieldCandidate<string> | undefined

  const orgMatch = fullText.match(
    /(?:organized\s+by|organised\s+by|conducted\s+by|hosted\s+by)\s*[:\-–—]?\s*([A-Za-z\u0900-\u097F][A-Za-z0-9\u0900-\u097F&.,'’() \-]{2,199})/i,
  )
  if (orgMatch?.[1]) {
    const val = cleanOrg(orgMatch[1])
    if (val.length >= 2 && val.length <= 200) {
      const region = findRegion(doc, val)
      const scored = scoreExtractedCandidate({
        field: 'issuer',
        source: 'context',
        regionConfidence: region?.confidence,
        docConfidence: confidence,
        isDirectMatch: true,
      })
      organizer = {
        value: val,
        state: scored.state,
        source: 'organizer-phrase',
        confidence: region?.confidence ?? scored.score,
        rawMatch: orgMatch[0],
        region,
      }
    }
  }

  const sponMatch = fullText.match(
    /(?:under\s+(?:an?|the)\s+([A-Za-z0-9&.,() \-]{2,80})\s+sponsored\s+program(?:me)?|(?:sponsored|funded|supported|approved)\s+by\s+([A-Za-z0-9&.,() \-]{2,120}))/i,
  )
  const sponRaw = sponMatch?.[1] ?? sponMatch?.[2]
  if (sponRaw) {
    const val = cleanOrg(sponRaw)
    if (val.length >= 2) {
      sponsor = {
        value: val,
        state: 'needs-review',
        source: 'sponsor-phrase',
        warning: 'Sponsor/approving body kept separate from organizer.',
        rawMatch: sponMatch![0],
      }
    }
  }

  return { organizer, sponsor }
}

function extractTitle(
  doc: DocumentExtractionResult,
  lines: string[],
  confidence?: number,
): ExtractedFieldCandidate<string> | undefined {
  const fullText = lines.join('\n')
  const patterns = [
    /(?:program(?:me)?\s+title|topic|course\s+title|workshop\s+on|fdp\s+on|sttp\s+on|seminar\s+on|webinar\s+on|conference\s+on|training\s+on)\s*[:\-–—]?\s*["“]?([^\n"”]{4,160})/i,
    /(?:participated\s+in|attended|completed)\s+(?:the\s+)?["“]?([^\n"”]{4,160})/i,
  ]
  for (const pat of patterns) {
    const m = fullText.match(pat)
    if (!m?.[1]) continue
    const val = cleanLine(
      m[1]
        .replace(/\s+\b(?:organized\s+by|organised\s+by|conducted\s+by|hosted\s+by|sponsored\s+by|held\s+(?:on|from)|from\s+\d|under\s+the\s+aegis).*$/i, '')
        .replace(/^["“]+|["”.,;:]+$/g, ''),
    )
    if (val.length >= 4 && val.length <= 160) {
      const region = findRegion(doc, val)
      const scored = scoreExtractedCandidate({
        field: 'name',
        source: 'context',
        regionConfidence: region?.confidence,
        docConfidence: confidence,
        isDirectMatch: true,
      })
      return {
        value: val,
        state: scored.state,
        source: 'context',
        confidence: region?.confidence ?? scored.score,
        rawMatch: m[0],
        region,
      }
    }
  }
  return undefined
}

function extractMode(fullText: string): ExtractedFieldCandidate<FacultyProgramModeCode> | undefined {
  // Never infer ONLINE solely from URL or QR presence — require explicit mode wording
  if (/\b(?:hybrid\s+mode|blended\s+mode|\bhybrid\b)\b/i.test(fullText)) {
    return { value: 'HYBRID', state: 'needs-review', source: 'mode-phrase', warning: 'Please confirm delivery mode.' }
  }
  if (/\b(?:online\s+mode|virtual\s+mode|conducted\s+online|online\s+(?:fdp|sttp|workshop|seminar|webinar|course|program(?:me)?))\b/i.test(fullText)) {
    return { value: 'ONLINE', state: 'needs-review', source: 'mode-phrase', warning: 'Please confirm delivery mode.' }
  }
  if (/\b(?:offline\s+mode|in[\-\s]+person|physical\s+attendance|on[\-\s]+campus)\b/i.test(fullText)) {
    return { value: 'OFFLINE', state: 'needs-review', source: 'mode-phrase', warning: 'Please confirm delivery mode.' }
  }
  return undefined
}

function extractRole(fullText: string): ExtractedFieldCandidate<string> | undefined {
  const rolePatterns: Array<{ pat: RegExp; label: string }> = [
    { pat: /\bkeynote\s+speaker\b/i, label: 'Keynote Speaker' },
    { pat: /\bresource\s+person\b/i, label: 'Resource Person' },
    { pat: /\bsession\s+chair\b/i, label: 'Session Chair' },
    { pat: /\b(?:invited\s+)?speaker\b/i, label: 'Speaker' },
    { pat: /\btrainer\b/i, label: 'Trainer' },
    { pat: /\breviewer\b/i, label: 'Reviewer' },
    { pat: /\b(?:participated|participant|attendee)\b/i, label: 'Participant' },
  ]
  for (const { pat, label } of rolePatterns) {
    const m = fullText.match(pat)
    if (m) {
      return {
        value: label,
        state: 'needs-review',
        source: 'role-phrase',
        warning: 'Please confirm your participation role.',
        rawMatch: m[0],
      }
    }
  }
  return undefined
}

function extractFacultyRecipientName(fullText: string): ExtractedFieldCandidate<string> | undefined {
  const m = fullText.match(
    /(?:[Tt]his\s+(?:is\s+to\s+certify|certifies)\s+that|[Pp]resented\s+to|[Aa]warded\s+to)\s*[:\-–—\n]?\s*(?:(?:Dr|Prof|Professor|Mr|Mrs|Ms)\.?\s+)?([A-Z][A-Za-z.'\-]+(?:[ \t]+[A-Z][A-Za-z.'\-]+){1,4})/,
  )
  if (!m?.[1]) return undefined
  const name = cleanLine(m[1])
  if (name.length < 4 || name.length > 64) return undefined
  return { value: name, state: 'needs-review', source: 'recipient-context', rawMatch: m[0] }
}

export function extractFacultyDevelopmentFields(
  doc: DocumentExtractionResult,
): FacultyDevelopmentExtractionCandidates {
  const lines = doc.text.split('\n').map(cleanLine).filter(Boolean)
  const fullText = lines.join('\n')
  const warnings = [...doc.warnings]

  const title = extractTitle(doc, lines, doc.confidence)
  const programType = extractProgramType(title?.value, fullText)
  const { organizer, sponsor } = extractOrganizerAndSponsor(doc, fullText, doc.confidence)
  const dateRes = parseFacultyDateRange(fullText)
  if (dateRes.warning) warnings.push(dateRes.warning)

  const durationDays = extractDurationDays(fullText)
  if (durationDays?.value && dateRes.startDate?.value && dateRes.endDate?.value) {
    const start = new Date(`${dateRes.startDate.value}T00:00:00Z`).getTime()
    const end = new Date(`${dateRes.endDate.value}T00:00:00Z`).getTime()
    const inclusiveDays = Math.round((end - start) / 86_400_000) + 1
    if (Math.abs(inclusiveDays - durationDays.value) > 2) {
      warnings.push(
        `Detected duration (${durationDays.value} days) differs from calendar range (${inclusiveDays} days). Please verify.`,
      )
    }
  }

  const mode = extractMode(fullText)
  const role = extractRole(fullText)
  const recipientName = extractFacultyRecipientName(fullText)

  return {
    programType,
    title,
    organizer,
    sponsor,
    mode,
    durationDays,
    startDate: dateRes.startDate,
    endDate: dateRes.endDate,
    role,
    recipientName,
    warnings,
  }
}
