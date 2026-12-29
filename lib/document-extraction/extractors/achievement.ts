import type {
  DocumentExtractionResult,
  ExtractedFieldCandidate,
  ExtractedFieldState,
} from '../types'
import { parseCertificateDate } from '../field-validators'
import { scoreExtractedCandidate } from '../candidate-scoring'
import {
  buildAchievementCategoryOptions,
  type AchievementCategoryConfigLike,
} from '@/lib/classifications/catalog'

export interface AchievementExtractionCandidates {
  title?: ExtractedFieldCandidate<string>
  categoryCode?: ExtractedFieldCandidate<string>
  subcategory?: ExtractedFieldCandidate<string>
  organizer?: ExtractedFieldCandidate<string>
  awardedAt?: ExtractedFieldCandidate<string>
  status?: ExtractedFieldCandidate<'PARTICIPATION' | 'WINNER'>
  participationLevel?: ExtractedFieldCandidate<'INSTITUTIONAL' | 'STATE' | 'NATIONAL' | 'INTERNATIONAL'>
  teamType?: ExtractedFieldCandidate<'INDIVIDUAL' | 'TEAM'>
  teamName?: ExtractedFieldCandidate<string>
  result?: ExtractedFieldCandidate<string>
  description?: ExtractedFieldCandidate<string>
  recipientName?: ExtractedFieldCandidate<string>
  warnings: string[]
}

export interface AchievementExtractionOutput {
  document: DocumentExtractionResult
  fields: AchievementExtractionCandidates
  processingMs: number
}

function cleanLine(line: string): string {
  return line.replace(/\s+/g, ' ').trim()
}

function isBoilerplateLine(line: string): boolean {
  const cleaned = line.replace(/[:.\-–—]+$/g, '').trim()
  if (/^(?:certificate|e-?certificate|merit\s+certificate)$/i.test(cleaned)) return true
  return /^(?:certificate\s+of\s+(?:completion|achievement|participation|appreciation|excellence|recognition|merit|attendance)|this\s+is\s+to\s+certify|this\s+certifies\s+that|hereby\s+certif(?:y|ied|ies)|congratulations|awarded\s+to|presented\s+to|organized\s+by|organised\s+by|hosted\s+by|conducted\s+by|sponsored\s+by|date|date\s+of\s+issue|signature|director|dean|principal|coordinator|hod|head\s+of\s+department|authorized\s+signatory)$/i.test(
    cleaned,
  )
}

function isHeadingLine(line: string): boolean {
  const cleaned = line.replace(/[:.\-–—]+$/g, '').trim()
  return /^(?:(?:e-?)?certificate(?:\s+of\s+(?:completion|achievement|participation|appreciation|excellence|recognition|merit|attendance))?)$/i.test(
    cleaned,
  )
}

function isAddressOrFooter(line: string): boolean {
  return /\b(?:road|street|lane|nagar|marg|highway|pin\s*[:\-]?\s*\d{6}|maharashtra|india|tel|phone|email|www\.|https?:\/\/|signature|signatory|principal|dean|director|coordinator)\b/i.test(
    line,
  )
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

function extractRecipientName(lines: string[]): ExtractedFieldCandidate<string> | undefined {
  const fullText = lines.join('\n')
  const patterns = [
    /(?:[Tt]his\s+(?:is\s+to\s+certify|certifies)\s+that|[Pp]resented\s+to|[Aa]warded\s+to|[Gg]ranted\s+to|[Cc]onferred\s+(?:upon|on))\s*[:\-–—\n]?\s*(?:Mr\.?|Ms\.?|Mrs\.?|Miss|Dr\.?)?\s*([A-Z][A-Za-z.'\-]+(?:[ \t]+[A-Z][A-Za-z.'\-]+){1,4})/,
  ]
  for (const pat of patterns) {
    const m = fullText.match(pat)
    if (m?.[1]) {
      const val = cleanLine(m[1])
      if (val.length >= 4 && val.length <= 64 && !/\b(?:certificate|team|competition|hackathon|workshop)\b/i.test(val)) {
        return { value: val, state: 'needs-review', source: 'recipient-context', rawMatch: m[0] }
      }
    }
  }
  return undefined
}

function extractAchievementTitle(
  doc: DocumentExtractionResult,
  lines: string[],
  confidence?: number,
): ExtractedFieldCandidate<string> | undefined {
  const fullText = lines.join('\n')

  // 1. Explicit label
  for (const line of lines) {
    const m = line.match(
      /^(?:event\s+(?:name|title)|competition\s+(?:name|title)|activity\s+(?:name|title)|program(?:me)?\s+(?:name|title)|achievement\s+title|title)\s*[:\-–—]\s*(.+)$/i,
    )
    if (m?.[1]) {
      const val = cleanLine(m[1]).replace(/^["“]|["”.,;:]+$/g, '')
      if (val.length >= 4 && !isBoilerplateLine(val) && !isAddressOrFooter(val)) {
        const region = findRegion(doc, val)
        const scored = scoreExtractedCandidate({
          field: 'name',
          source: 'label',
          regionConfidence: region?.confidence,
          docConfidence: confidence,
          isDirectMatch: true,
        })
        return { value: val, state: scored.state, source: 'label', confidence: region?.confidence ?? scored.score, rawMatch: line, region }
      }
    }
  }

  // 2. Participation / winner / completion contextual phrasing
  const ctxPatterns: Array<{ pat: RegExp; isDirect: boolean }> = [
    {
      pat: /(?:for\s+(?:actively\s+|successfully\s+)?(?:participating\s+in|winning|securing\s+[^,\n]{2,40}\s+in|attending|completing|presenting\s+(?:a\s+)?(?:paper|project)\s+(?:in|at))|actively\s+participated\s+in|successfully\s+participated\s+in|participated\s+in|took\s+part\s+in|represented(?:\s+in)?)\s*[:\-–—\n]?\s*["“]?([^\n"”]{4,160})/i,
      isDirect: true,
    },
    {
      pat: /\b((?:national|international|state|inter[\-\s]?collegiate|university|district|department)?\s*(?:level\s+)?(?:hackathon|ideathon|buildathon|coding\s+competition|robotics\s+competition|project\s+exhibition|paper\s+presentation|research\s+competition|innovation\s+challenge|startup\s+pitch|quiz|olympiad|workshop|seminar|conference|bootcamp|symposium|nss\s+camp|sports\s+tournament|cultural\s+fest)[^\n,.]{0,90})/i,
      isDirect: false,
    },
  ]

  for (const { pat, isDirect } of ctxPatterns) {
    const m = fullText.match(pat)
    if (m?.[1]) {
      const candidate = cleanLine(
        m[1]
          .replace(/\s+\b(?:organized\s+by|organised\s+by|hosted\s+by|conducted\s+by|presented\s+by|sponsored\s+by|held\s+(?:on|at|from)|dated|on\s+\d{1,2}\b|from\s+\d{1,2}\b|in\s+association\s+with).*$/i, '')
          .replace(/^(?:the\s+)/i, '')
          .replace(/^["“]+|["”.,;:]+$/g, ''),
      )
      if (
        candidate.length >= 4 &&
        candidate.length <= 160 &&
        !isBoilerplateLine(candidate) &&
        !isAddressOrFooter(candidate)
      ) {
        const region = findRegion(doc, candidate)
        const scored = scoreExtractedCandidate({
          field: 'name',
          source: isDirect ? 'context' : 'keyword',
          regionConfidence: region?.confidence,
          docConfidence: confidence,
          isDirectMatch: isDirect,
        })
        return {
          value: candidate,
          state: scored.state,
          source: isDirect ? 'context' : 'keyword',
          confidence: region?.confidence ?? scored.score,
          warning: scored.state === 'needs-review' ? 'Please confirm the extracted achievement title.' : undefined,
          rawMatch: m[0],
          region,
        }
      }
    }
  }

  // 3. Heading subline (quoted or event/year-bearing line right below CERTIFICATE)
  for (let i = 0; i < lines.length; i += 1) {
    if (!isHeadingLine(lines[i])) continue
    for (let j = i + 1; j <= Math.min(i + 3, lines.length - 1); j += 1) {
      const next = cleanLine(lines[j]).replace(/^["“]|["”]$/g, '')
      if (
        next.length < 4 ||
        next.length > 140 ||
        isBoilerplateLine(next) ||
        isAddressOrFooter(next) ||
        /^(?:this\s+is|awarded\s+to|presented\s+to|mr\.?|ms\.?|mrs\.?|prof\.?|dr\.?)/i.test(next)
      ) {
        continue
      }
      if (
        /\b(?:20\d{2}|19\d{2}|hackathon|competition|exhibition|symposium|conference|workshop|seminar|olympiad|quiz|challenge|fest|techfest|tournament|championship|nss|startup|pitch|ideathon|bootcamp|event)\b/i.test(next) ||
        /^["“].+["”]$/.test(lines[j].trim())
      ) {
        return {
          value: next,
          state: 'needs-review',
          source: 'heading-subline',
          confidence,
          warning: 'Please confirm the extracted achievement title.',
          rawMatch: lines[j],
        }
      }
    }
  }

  return undefined
}

function cleanOrganizerClause(raw: string): string {
  return cleanLine(raw)
    .replace(/\s+(?:on\s+\d{1,2}\b|held\s+(?:on|at|from)\b|dated\b|from\s+\d{1,2}\b|sponsored\s+by\b|in\s+association\s+with\b|for\s+(?:successfully|participating|winning)\b|certificate\s+(?:id|no)\b).*$/i, '')
    .replace(/[,;:.\-–—]+$/, '')
    .trim()
}

function extractOrganizer(
  doc: DocumentExtractionResult,
  lines: string[],
  confidence?: number,
): ExtractedFieldCandidate<string> | undefined {
  const fullText = lines.join('\n')

  // 1. Collect ALL inline/labeled organizer phrases across the document so multiple organizers are flagged
  const ctxMatches = Array.from(
    fullText.matchAll(/(?:organized\s+by|organised\s+by|hosted\s+by|conducted\s+by|coordinated\s+by|presented\s+by)\s*[:\-–—]?\s*([A-Za-z\u0900-\u097F][A-Za-z0-9\u0900-\u097F&.,'’() \-]{2,199})/gi),
  )
  if (ctxMatches.length > 0) {
    const values = Array.from(
      new Set(
        ctxMatches
          .map((m) => cleanOrganizerClause(m[1]))
          .filter((v) => v.length >= 2 && v.length <= 200 && !/^(?:the|a|an)\s+/i.test(v)),
      ),
    )
    if (values.length > 0) {
      const primary = values[0]
      const multiple = values.length > 1
      const region = findRegion(doc, primary)
      const scored = scoreExtractedCandidate({
        field: 'issuer',
        source: 'context',
        regionConfidence: region?.confidence,
        docConfidence: confidence,
        isDirectMatch: true,
        multipleCandidates: multiple,
      })
      return {
        value: primary,
        state: scored.state,
        source: 'context',
        confidence: region?.confidence ?? scored.score,
        warning: multiple ? 'Multiple organizers found. Confirm the primary organizer.' : undefined,
        candidates: multiple ? values : undefined,
        rawMatch: ctxMatches[0][0],
        region,
      }
    }
  }

  // 2. Explicit "Organizer:" label fallback
  for (const line of lines) {
    const m = line.match(/^organizer\s*[:\-–—]\s*(.+)$/i)
    if (m?.[1]) {
      const val = cleanOrganizerClause(m[1])
      if (val.length >= 2 && val.length <= 200 && !/^(?:the|a|an)$/i.test(val)) {
        const region = findRegion(doc, val)
        const scored = scoreExtractedCandidate({
          field: 'issuer',
          source: 'label',
          regionConfidence: region?.confidence,
          docConfidence: confidence,
          isDirectMatch: true,
        })
        return { value: val, state: scored.state, source: 'label', confidence: region?.confidence ?? scored.score, rawMatch: line, region }
      }
    }
  }

  // 3. Institutional header fallback (always needs-review to distinguish from recipient college)
  const instRe = /\b([A-Za-z\u0900-\u097F][A-Za-z0-9\u0900-\u097F&.,'’() \-]{2,160}(?:Institute\s+of\s+Technology|College\s+of\s+Engineering|School\s+of\s+Engineering|University|Academy|Foundation|Polytechnic|Institute|Society|Council)(?:,\s*[A-Za-z\u0900-\u097F][A-Za-z0-9\u0900-\u097F .\-]{2,40})?)/
  for (const line of lines.slice(0, 8)) {
    const m = line.match(instRe)
    if (m?.[1] && !/this\s+is\s+to\s+certify/i.test(m[1])) {
      return {
        value: cleanOrganizerClause(m[1]),
        state: 'needs-review',
        source: 'institution-keyword',
        confidence,
        warning: 'Please confirm this is the event organizer (not your home college or sponsor).',
        rawMatch: m[0],
      }
    }
  }

  return undefined
}

function extractAchievementDate(
  doc: DocumentExtractionResult,
  lines: string[],
  confidence?: number,
): { candidate?: ExtractedFieldCandidate<string>; warning?: string } {
  // Prioritize actual event/achievement dates over certificate print dates
  const eventLabelRe = /\b(?:held\s+(?:on|from)|conducted\s+(?:on|from)|organized\s+(?:on|from)|organised\s+(?:on|from)|participated\s+on|awarded\s+on|secured\s+on|event\s+date|date\s+of\s+event)\b/i
  const genericLabelRe = /\b(?:dated|date|issued?\s+on|date\s+of\s+issue)\b/i

  const candidates: Array<{ iso: string; raw: string; isEvent: boolean; isRange: boolean }> = []
  const seenIso = new Set<string>()

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const nextLine = lines[i + 1] ?? ''
    if (eventLabelRe.test(line)) {
      const after = line.replace(eventLabelRe, '')
      const isRange = /\b(?:from\b|\bto\b|–|—)\s*\d|\d{1,2}\s*(?:st|nd|rd|th)?\s*[A-Za-z]+\s*(?:-|–|—|to)\s*\d{1,2}/i.test(after)
      const rangeEnd = after.match(/\b(?:to|and|–|—|-)\s*([A-Za-z0-9,./ \-]{6,25})$/i)?.[1]
      const parsed =
        (rangeEnd ? parseCertificateDate(rangeEnd) : null) ??
        parseCertificateDate(after) ??
        parseCertificateDate(nextLine)
      if (parsed?.iso && !seenIso.has(parsed.iso)) {
        seenIso.add(parsed.iso)
        candidates.push({ iso: parsed.iso, raw: parsed.raw, isEvent: true, isRange })
      } else if (parsed?.ambiguous) {
        return {
          candidate: {
            value: '',
            state: 'needs-review',
            source: 'event-date',
            confidence,
            warning: parsed.warning ?? 'Ambiguous event date. Please enter the exact date.',
            rawMatch: parsed.raw,
          },
          warning: parsed.warning,
        }
      }
      continue
    }

    if (genericLabelRe.test(line)) {
      const after = line.replace(genericLabelRe, '')
      const parsed = parseCertificateDate(after) ?? parseCertificateDate(nextLine)
      if (parsed?.iso && !seenIso.has(parsed.iso)) {
        seenIso.add(parsed.iso)
        candidates.push({ iso: parsed.iso, raw: parsed.raw, isEvent: false, isRange: false })
      }
      continue
    }

    const standalone = parseCertificateDate(line)
    if (standalone?.iso && !seenIso.has(standalone.iso)) {
      seenIso.add(standalone.iso)
      candidates.push({ iso: standalone.iso, raw: standalone.raw, isEvent: false, isRange: false })
    }
  }

  if (candidates.length === 0) return {}

  const eventDates = candidates.filter((c) => c.isEvent)
  const pool = eventDates.length > 0 ? eventDates : candidates
  const primary = pool[0]
  const multiple = pool.length > 1

  if (primary.isEvent && !primary.isRange && !multiple) {
    const region = findRegion(doc, primary.raw)
    const scored = scoreExtractedCandidate({
      field: 'issuedAt',
      source: 'label-issue',
      regionConfidence: region?.confidence,
      docConfidence: confidence,
      isDirectMatch: true,
    })
    return {
      candidate: {
        value: primary.iso,
        state: scored.state,
        source: 'event-date-exact',
        confidence: region?.confidence ?? scored.score,
        rawMatch: primary.raw,
        region,
      },
    }
  }

  return {
    candidate: {
      value: primary.iso,
      state: 'needs-review',
      source: primary.isRange ? 'event-date-range' : multiple ? 'multiple-dates' : 'unlabelled-date',
      confidence,
      warning: primary.isRange
        ? 'Multi-day event detected. Please confirm the achievement date.'
        : multiple
          ? `Multiple dates found (${pool.map((d) => d.raw).join(', ')}). Confirm the achievement date.`
          : 'Please confirm this is the achievement date.',
      candidates: multiple ? pool.map((d) => d.iso) : undefined,
      rawMatch: primary.raw,
    },
  }
}

function extractStatusAndResult(lines: string[]): {
  status?: ExtractedFieldCandidate<'PARTICIPATION' | 'WINNER'>
  result?: ExtractedFieldCandidate<string>
} {
  const fullText = lines.join('\n')

  // Guardrails: these NEVER automatically imply WINNER
  const nonWinnerRe = /\b(?:certificate\s+of\s+(?:participation|appreciation|attendance)|finalist|shortlisted|selected\s+for\s+(?:the\s+)?next\s+round|actively\s+participated|successfully\s+participated|participated\s+in|attended|took\s+part\s+in)\b/i

  // Explicit recipient-linked award wording (prefer full award phrase like "First Prize")
  const awardMatch = fullText.match(
    /\b((?:first|1st|second|2nd|third|3rd)\s+(?:prize|place|position|rank|runner[\-\s]?up)|runner[\-\s]?up|(?:gold|silver|bronze)\s+medal|best\s+(?:project|paper|innovation|presentation|team|prototype)(?:\s+award)?|special\s+jury\s+award|winner\s+(?:of|in)\b)\b/i,
  )

  if (awardMatch?.[1]) {
    // Reject generic mentions about "competition winners" unrelated to the awardee
    const around = fullText.slice(Math.max(0, (awardMatch.index ?? 0) - 25), (awardMatch.index ?? 0) + awardMatch[0].length + 25)
    const isGenericRule = /\b(?:winners?\s+will|winners?\s+receive|to\s+the\s+winners?)\b/i.test(around)
    if (!isGenericRule) {
      const worded = cleanLine(awardMatch[1]).replace(/\s+(?:of|in)$/i, '')
      // Always require explicit user confirmation before applying WINNER status and result!
      return {
        status: {
          value: 'WINNER',
          state: 'needs-review',
          source: 'winner-phrase',
          warning: 'Confirm that this award applies to you or your team before selecting Winner.',
          rawMatch: awardMatch[0],
        },
        result: {
          value: worded,
          state: 'needs-review',
          source: 'award-phrase',
          warning: 'Confirm the exact award/ranking wording.',
          rawMatch: awardMatch[0],
        },
      }
    }
  }

  if (nonWinnerRe.test(fullText)) {
    return {
      status: {
        value: 'PARTICIPATION',
        state: 'extracted',
        source: 'participation-phrase',
        confidence: 90,
      },
    }
  }

  return {}
}

function extractParticipationLevel(
  lines: string[],
): ExtractedFieldCandidate<'INSTITUTIONAL' | 'STATE' | 'NATIONAL' | 'INTERNATIONAL'> | undefined {
  const fullText = lines.join('\n')
  const explicitLevels: Array<{
    pat: RegExp
    value: 'INSTITUTIONAL' | 'STATE' | 'NATIONAL' | 'INTERNATIONAL'
  }> = [
    { pat: /\binternational[\-\s]+level\b/i, value: 'INTERNATIONAL' },
    { pat: /\bnational[\-\s]+level\b/i, value: 'NATIONAL' },
    { pat: /\bstate[\-\s]+level\b/i, value: 'STATE' },
    { pat: /\b(?:inter[\-\s]?collegiate|university[\-\s]+level|district[\-\s]+level|zonal[\-\s]+level|regional[\-\s]+level)\b/i, value: 'STATE' },
    { pat: /\b(?:institution[\-\s]+level|institutional[\-\s]+level|college[\-\s]+level|department[\-\s]+level|intra[\-\s]?collegiate)\b/i, value: 'INSTITUTIONAL' },
  ]

  for (const { pat, value } of explicitLevels) {
    const m = fullText.match(pat)
    if (m) {
      return {
        value,
        state: 'needs-review',
        source: 'level-phrase',
        warning: 'Please confirm the event participation level.',
        rawMatch: m[0],
      }
    }
  }
  return undefined
}

function extractTeamInfo(lines: string[]): {
  teamType?: ExtractedFieldCandidate<'INDIVIDUAL' | 'TEAM'>
  teamName?: ExtractedFieldCandidate<string>
} {
  const fullText = lines.join('\n')
  const teamNameMatch = fullText.match(
    /(?:team\s+name|representing\s+team|member\s+of\s+team|leader\s+of\s+team|team)\s*[:\-–—]\s*["“]?([A-Za-z0-9][A-Za-z0-9 &._\-]{1,60})/i,
  )
  if (teamNameMatch?.[1]) {
    const val = cleanLine(teamNameMatch[1]).replace(/[,;."”]+$/, '')
    if (val.length >= 2 && !/^(?:members?|event|award|participation|leader|type)$/i.test(val)) {
      return {
        teamType: {
          value: 'TEAM',
          state: 'needs-review',
          source: 'team-phrase',
          warning: 'Team participation detected. Please confirm.',
          rawMatch: teamNameMatch[0],
        },
        teamName: {
          value: val,
          state: 'needs-review',
          source: 'team-label',
          warning: 'Please confirm your team name.',
          rawMatch: teamNameMatch[0],
        },
      }
    }
  }

  if (/\b(?:team\s+participation|team\s+leader|group\s+award|team\s+members?)\b/i.test(fullText)) {
    return {
      teamType: {
        value: 'TEAM',
        state: 'needs-review',
        source: 'team-phrase',
        warning: 'Team participation detected. Please confirm.',
      },
    }
  }

  return {}
}

const TAXONOMY_HINTS: ReadonlyArray<{
  pattern: RegExp
  preferredCodes: string[]
  subcategoryHint?: string
}> = [
  { pattern: /\b(?:hackathon|ideathon|buildathon|smart\s+india\s+hackathon|\bsih\b)\b/i, preferredCodes: ['HACKATHON', 'TECHNICAL'], subcategoryHint: 'Hackathon' },
  { pattern: /\b(?:coding\s+competition|competitive\s+programming|code\s+sprint|algorithm|technical\s+(?:symposium|fest|event|competition))\b/i, preferredCodes: ['TECHNICAL', 'CODING'], subcategoryHint: 'Coding Competition' },
  { pattern: /\b(?:robotics|robo[\-\s]?race|robo[\-\s]?wars|autonomous\s+bot)\b/i, preferredCodes: ['TECHNICAL', 'ROBOTICS'], subcategoryHint: 'Robotics' },
  { pattern: /\b(?:paper\s+presentation|research\s+paper|technical\s+paper|conference\s+paper)\b/i, preferredCodes: ['RESEARCH', 'TECHNICAL'], subcategoryHint: 'Paper Presentation' },
  { pattern: /\b(?:quiz|olympiad|debate|academic\s+competition)\b/i, preferredCodes: ['ACADEMIC', 'NON_TECHNICAL'], subcategoryHint: 'Quiz' },
  { pattern: /\b(?:cricket|football|badminton|volleyball|chess|basketball|kabaddi|athletics|sports\s+tournament)\b/i, preferredCodes: ['SPORTS'], subcategoryHint: undefined },
  { pattern: /\b(?:dance|singing|music|drama|theatre|cultural(?:\s+fest|\s+committee|\s+club)?|drawing|painting|skit)\b/i, preferredCodes: ['CULTURAL'], subcategoryHint: undefined },
  { pattern: /\b(?:startup\s+pitch|pitch\s+competition|entrepreneurship|business\s+plan|venture)\b/i, preferredCodes: ['ENTREPRENEURSHIP', 'STARTUP', 'NON_TECHNICAL'], subcategoryHint: 'Pitch Competition' },
  { pattern: /\b(?:nss|ncc|social\s+service|community\s+service|blood\s+donation|volunteer)\b/i, preferredCodes: ['SOCIAL_SERVICE', 'NSS', 'NON_TECHNICAL'], subcategoryHint: 'NSS' },
  { pattern: /\b(?:workshop|bootcamp|seminar|webinar|training\s+program(?:me)?)\b/i, preferredCodes: ['PROFESSIONAL', 'TECHNICAL', 'NON_TECHNICAL'], subcategoryHint: 'Workshop' },
]

function matchInstitutionalCategory(
  title: string | undefined,
  fullText: string,
  categories: readonly AchievementCategoryConfigLike[],
): {
  categoryCode?: ExtractedFieldCandidate<string>
  subcategory?: ExtractedFieldCandidate<string>
} {
  const activeOptions = buildAchievementCategoryOptions(categories, { forNewRecord: true })
  if (activeOptions.length === 0) return {}

  const titleText = (title ?? '').trim()
  const bodyText = fullText.slice(0, 1200)

  // Score ALL taxonomy hints so competing signals (e.g. "Robotics Workshop during National Hackathon",
  // "Cricket Competition organized by NSS") are detected instead of blindly picking the first hit!
  const matches: Array<{
    code: string
    label: string
    subcategory?: string
    keyword: string
    score: number
    inTitle: boolean
  }> = []
  const seenCodes = new Set<string>()

  for (const hint of TAXONOMY_HINTS) {
    const titleMatch = titleText ? titleText.match(hint.pattern) : null
    const bodyMatch = bodyText.match(hint.pattern)
    const activeMatch = titleMatch ?? bodyMatch
    if (!activeMatch) continue

    for (const pref of hint.preferredCodes) {
      const matchedOpt = activeOptions.find((o) => o.code.toUpperCase() === pref)
      if (!matchedOpt || seenCodes.has(matchedOpt.code)) continue
      seenCodes.add(matchedOpt.code)

      const subs = matchedOpt.subcategories ?? []
      let matchedSub: string | undefined
      if (hint.subcategoryHint && subs.length > 0) {
        matchedSub = subs.find(
          (s) => s.toLowerCase() === hint.subcategoryHint!.toLowerCase(),
        )
      }
      if (!matchedSub && subs.length > 0) {
        const kw = activeMatch[0].toLowerCase().trim()
        matchedSub = subs.find((s) => s.toLowerCase().includes(kw))
      }

      // Title hits outweigh body hits (and organizer/surrounding-event context)
      const score = (titleMatch ? 60 : 30) + (matchedSub ? 15 : 0)
      matches.push({
        code: matchedOpt.code,
        label: matchedOpt.label,
        subcategory: matchedSub,
        keyword: activeMatch[0],
        score,
        inTitle: Boolean(titleMatch),
      })
      break
    }
  }

  if (matches.length === 0) return {}

  matches.sort((a, b) => b.score - a.score)
  const top = matches[0]
  const isAmbiguous = matches.length >= 2
  const allCandidateCodes = matches.map((m) => m.code)

  return {
    categoryCode: {
      value: top.code,
      state: isAmbiguous ? 'needs-review' : top.inTitle ? 'extracted' : 'needs-review',
      source: 'taxonomy-match',
      confidence: isAmbiguous ? 62 : top.inTitle ? 84 : 68,
      warning: isAmbiguous
        ? `Multiple possible categories detected (${allCandidateCodes.join(', ')}). Confirm the primary category.`
        : !top.inTitle
          ? `Matched "${top.keyword}" in document body to "${top.label}". Please confirm.`
          : undefined,
      candidates: isAmbiguous ? allCandidateCodes : undefined,
      rawMatch: top.keyword,
    },
    subcategory: top.subcategory
      ? {
          value: top.subcategory,
          state: isAmbiguous ? 'needs-review' : top.inTitle ? 'extracted' : 'needs-review',
          source: 'taxonomy-subcategory',
          confidence: isAmbiguous ? 60 : top.inTitle ? 82 : 66,
          warning: isAmbiguous
            ? `Suggested subcategory for "${top.label}".`
            : undefined,
          rawMatch: top.keyword,
        }
      : undefined,
  }
}

function buildDeterministicDescription(fields: {
  title?: string
  organizer?: string
  status?: 'PARTICIPATION' | 'WINNER'
  result?: string
  levelLabel?: string
}): ExtractedFieldCandidate<string> | undefined {
  if (!fields.title) return undefined
  const levelPrefix = fields.levelLabel ? `${fields.levelLabel} ` : ''
  const orgSuffix = fields.organizer ? ` organized by ${fields.organizer}` : ''
  const sentence =
    fields.status === 'WINNER' && fields.result
      ? `Secured ${fields.result} in the ${levelPrefix}${fields.title}${orgSuffix}.`
      : `Participated in the ${levelPrefix}${fields.title}${orgSuffix}.`

  return {
    value: sentence,
    state: 'needs-review',
    source: 'deterministic-summary',
    warning: 'Draft description generated from detected details. Edit or accept as needed.',
  }
}

const LEVEL_LABELS: Record<'INSTITUTIONAL' | 'STATE' | 'NATIONAL' | 'INTERNATIONAL', string> = {
  INSTITUTIONAL: 'Institutional Level',
  STATE: 'State Level',
  NATIONAL: 'National Level',
  INTERNATIONAL: 'International Level',
}

/**
 * Deterministic achievement field extractor reusing Attainly's shared OCR
 * pipeline, field validators, candidate scoring, and active institutional taxonomy.
 */
export function extractAchievementFields(
  doc: DocumentExtractionResult,
  categories: readonly AchievementCategoryConfigLike[] = [],
): AchievementExtractionCandidates {
  const lines = doc.text
    .split('\n')
    .map(cleanLine)
    .filter((l) => l.length > 0)
  const fullText = lines.join('\n')
  const warnings: string[] = [...doc.warnings]
  const confidence = doc.confidence

  const recipientName = extractRecipientName(lines)
  let title = extractAchievementTitle(doc, lines, confidence)
  const organizer = extractOrganizer(doc, lines, confidence)

  // Reject titles that accidentally match recipient or organizer verbatim
  if (title?.value) {
    const normTitle = title.value.toLowerCase().replace(/\s+/g, ' ').trim()
    const normRec = recipientName?.value?.toLowerCase().replace(/\s+/g, ' ').trim()
    const normOrg = organizer?.value?.toLowerCase().replace(/\s+/g, ' ').trim()
    if ((normRec && normTitle === normRec) || (normOrg && normTitle === normOrg)) {
      title = undefined
    }
  }

  const dateRes = extractAchievementDate(doc, lines, confidence)
  if (dateRes.warning) warnings.push(dateRes.warning)

  const { status, result } = extractStatusAndResult(lines)
  const participationLevel = extractParticipationLevel(lines)
  const { teamType, teamName } = extractTeamInfo(lines)
  const { categoryCode, subcategory } = matchInstitutionalCategory(title?.value, fullText, categories)

  const description = buildDeterministicDescription({
    title: title?.value,
    organizer: organizer?.value,
    status: status?.value,
    result: result?.value,
    levelLabel: participationLevel?.value ? LEVEL_LABELS[participationLevel.value] : undefined,
  })

  if (typeof confidence === 'number' && confidence < 65) {
    warnings.push('Low text recognition quality detected. Please review all fields carefully.')
  }

  return {
    title,
    categoryCode,
    subcategory,
    organizer,
    awardedAt: dateRes.candidate,
    status,
    participationLevel,
    teamType,
    teamName,
    result,
    description,
    recipientName,
    warnings,
  }
}
