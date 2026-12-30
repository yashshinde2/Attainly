import type {
  CertificationExtractionCandidates,
  DocumentExtractionResult,
  ExtractedFieldCandidate,
  ExtractedFieldState,
} from '../types'
import {
  hasConfusableIdChars,
  normalizeDuration,
  normalizeSkillsList,
  parseCertificateDate,
  sanitizeCredentialId,
  validateVerificationUrl,
} from '../field-validators'
import type { ExtractionRegion } from '../types'
import { scoreExtractedCandidate } from '../candidate-scoring'
import { extractSkillsFromText } from './skills'

const KNOWN_VERIFICATION_PROVIDER_RE =
  /^https:\/\/(?:www\.)?(?:credly\.com\/badges\/|coursera\.org\/verify\/|aws\.amazon\.com\/verification\/|ude\.my\/UC-|learn\.microsoft\.com\/.*\/credentials\/|catalog-education\.oracle\.com\/|certificates\.cs50\.io\/|credential\.net\/)/i

const KNOWN_ISSUERS: ReadonlyArray<{ pattern: RegExp; canonical: string }> = [
  { pattern: /\bamazon\s+web\s+services\b|\baws\b/i, canonical: 'Amazon Web Services (AWS)' },
  { pattern: /\bgoogle\s+cloud\b/i, canonical: 'Google Cloud' },
  { pattern: /\bmicrosoft\s+(?:learn|azure|certified|corporation)?\b/i, canonical: 'Microsoft' },
  { pattern: /\bcoursera\b/i, canonical: 'Coursera' },
  { pattern: /\bnptel\b/i, canonical: 'NPTEL' },
  { pattern: /\bswayam\b/i, canonical: 'SWAYAM' },
  { pattern: /\budemy\b/i, canonical: 'Udemy' },
  { pattern: /\bmeta\b/i, canonical: 'Meta' },
  { pattern: /\bibm\b/i, canonical: 'IBM' },
  { pattern: /\boracle\b/i, canonical: 'Oracle' },
  { pattern: /\bcisco\b/i, canonical: 'Cisco' },
  { pattern: /\binfosys\s+springboard\b/i, canonical: 'Infosys Springboard' },
  { pattern: /\blinkedin\s+learning\b/i, canonical: 'LinkedIn Learning' },
  { pattern: /\bhackerrank\b/i, canonical: 'HackerRank' },
  { pattern: /\bleetcode\b/i, canonical: 'LeetCode' },
  { pattern: /\bdeeplearning\.ai\b/i, canonical: 'DeepLearning.AI' },
  { pattern: /\bred\s*hat\b/i, canonical: 'Red Hat' },
  { pattern: /\bsalesforce\b/i, canonical: 'Salesforce' },
  { pattern: /\bnvidia\b/i, canonical: 'NVIDIA' },
  { pattern: /\bcomptia\b/i, canonical: 'CompTIA' },
  { pattern: /\bgithub\b/i, canonical: 'GitHub' },
  { pattern: /\bpostman\b/i, canonical: 'Postman' },
  { pattern: /\bedx\b/i, canonical: 'edX' },
  { pattern: /\biit\s+[a-z]+\b/i, canonical: '' },
]

function stateFromConfidence(
  confidence: number | undefined,
  base: ExtractedFieldState = 'extracted',
): ExtractedFieldState {
  if (base === 'needs-review') return 'needs-review'
  if (typeof confidence === 'number' && confidence < 72) return 'needs-review'
  return base
}

function cleanLine(line: string): string {
  return line.replace(/\s+/g, ' ').trim()
}

function isBoilerplateLine(line: string): boolean {
  const cleaned = line.replace(/[:.\-–—]+$/g, '').trim()
  if (/^(?:certificate|e-?certificate|certifications?|statement\s+of\s+accomplishment|digital\s+certificate|professional\s+certificate|skill\s+certificate|course\s+completion\s+certificate)$/i.test(cleaned)) {
    return true
  }
  return /^(?:certificat(?:e|ion)\s+of\s+(?:successful\s+)?(?:accomplishment|completion|achievement|participation|appreciation|excellence|recognition|proficiency|competency|attendance|training|merit)|this\s+is\s+to\s+certify|this\s+certifies\s+that|hereby\s+certif(?:y|ied|ies)|awarded\s+to|presented\s+to|issued\s+by|issued\s+on|credential\s+id|certificate\s+id|verify\s+at|verification\s+url|date|date\s+of\s+issue|earned\s+on|signature|director|instructor|dean|principal|coordinator|hod|head\s+of\s+department|authorized\s+signatory|valid\s+(?:until|through|thru)|expires?\s+on|expiration\s+date|page\s+\d+|scan\s+to\s+verify)$/i.test(
    cleaned,
  )
}

function isCertificateHeadingLine(line: string): boolean {
  const cleaned = line.replace(/[:.\-–—]+$/g, '').trim()
  return /^(?:(?:e-?)?certificat(?:e|ion)(?:\s+of\s+(?:successful\s+)?(?:accomplishment|completion|achievement|participation|appreciation|excellence|recognition|proficiency|competency|attendance|training|merit))?|statement\s+of\s+accomplishment|professional\s+certificate|skill\s+certificate|course\s+completion\s+certificate|digital\s+certificate)$/i.test(
    cleaned,
  )
}

/**
 * Rejects full explanatory/boilerplate sentences (e.g. "The bearer of this
 * certificate has passed the ... skill certification test") from ever being
 * selected verbatim as a certificate name.
 */
function isExplanatorySentenceLine(line: string): boolean {
  return /^(?:the\s+bearer\s+of\s+this\s+certificate|this\s+certificate\s+(?:is\s+awarded|is\s+presented|certifies|acknowledges|confirms)|this\s+is\s+to\s+certify\s+that|the\s+above[\-\s]named\s+candidate|has\s+(?:successfully\s+)?(?:passed|fulfilled\s+the\s+requirements|demonstrated\s+proficiency)|in\s+recognition\s+of\s+(?:successful|the\s+successful))/i.test(
    line.trim(),
  )
}

/**
 * Rejects visibly corrupted or nonsensical OCR title fragments (e.g. heavy
 * underscore runs, leading stray symbols like "E> ", excessive noise
 * characters, or unmatched bracket artifacts) so uncertain fields stay empty
 * instead of silently filling garbage.
 */
export function isCorruptedTitleCandidate(line: string): boolean {
  const s = cleanLine(line)
  if (s.length < 2) return true
  if (/_{2,}/.test(s)) return true
  if (/^(?:[A-Za-z0-9]?\s*>{1,}|[|~^*`\\]{1,})/.test(s)) return true
  if (/[<>|]{2,}|[^\x20-\x7E\u0900-\u097F]/.test(s)) {
    const allowedNonAscii = (s.match(/[\u0900-\u097F“”‘’–—&®™°]/g) ?? []).length
    const badChars = (s.match(/[^\x20-\x7E\u0900-\u097F“”‘’–—&®™°]/g) ?? []).length
    if (badChars > allowedNonAscii + 1) return true
  }
  const lettersDigits = (s.match(/[A-Za-z0-9\u0900-\u097F]/g) ?? []).length
  if (lettersDigits === 0 || lettersDigits / s.length < 0.6) return true
  const opens = (s.match(/\(/g) ?? []).length
  const closes = (s.match(/\)/g) ?? []).length
  if (opens !== closes && /[_~>|\\]/.test(s)) return true
  return false
}

function isLikelyAddressOrFooterLine(line: string): boolean {
  return /\b(?:road|street|lane|nagar|marg|highway|pin\s*[:\-]?\s*\d{6}|\d{6}|maharashtra|india|tel|phone|email|www\.|https?:\/\/|coordinator|principal|dean|director|signature|signatory)\b/i.test(
    line,
  )
}

function cleanIssuerClause(raw: string): string {
  // Trim trailing sentence/clause markers without ever slicing mid-word
  let value = cleanLine(raw)
  value = value.replace(
    /\s+(?:on\s+\d{1,2}\b|held\s+(?:on|at|from)\b|dated\b|issued\s+on\b|credential\s+id\b|certificate\s+(?:id|no)\b|verify\s+at\b|from\s+\d{1,2}\b|for\s+(?:successfully|completing|participating)\b|in\s+recognition\s+of\b).*$/i,
    '',
  )
  value = value.replace(/[,;:.\-–—]+$/, '').trim()
  return value
}

function extractCertificateName(
  doc: DocumentExtractionResult,
  lines: string[],
  confidence?: number,
): ExtractedFieldCandidate<string> | undefined {
  // 1. Explicit label
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const labeled = line.match(
      /^(?:certificate\s+(?:name|title)|course\s+(?:name|title)|program(?:me)?\s+(?:name|title)|certification\s+(?:name|title)|event\s+(?:name|title)|completed(?:\s+the)?\s+(?:course|program))\s*[:\-–—]\s*(.+)$/i,
    )
    if (labeled && labeled[1].trim().length >= 4) {
      const val = cleanLine(labeled[1])
      if (!isCorruptedTitleCandidate(val)) {
        return {
          value: val,
          state: stateFromConfidence(confidence),
          source: 'label',
          confidence,
          rawMatch: line,
        }
      }
    }
  }

  // 2. Contextual phrases: "has successfully completed <TITLE>" / "for participating in <TITLE>"
  const fullText = lines.join('\n')
  const completionPatterns: Array<{ pat: RegExp; defaultState: ExtractedFieldState }> = [
    {
      pat: /(?:has\s+successfully\s+completed|successfully\s+completed|has\s+completed|completed\s+the\s+(?:online\s+)?(?:course|program|certification|training|workshop)|in\s+recognition\s+of(?:\s+completing)?)\s*[:\-–—\n]?\s*["“]?([^\n"”]{4,160})/i,
      defaultState: 'extracted',
    },
    {
      pat: /(?:for\s+(?:successfully\s+)?(?:completing|participating\s+in|attending)|participated\s+in|actively\s+participated\s+in)\s*[:\-–—\n]?\s*["“]?([^\n"”]{4,160})/i,
      defaultState: 'needs-review',
    },
    {
      pat: /(?:earned\s+the\s+(?:badge|certification|credential)\s*(?:for|:)?)\s*["“]?([^\n"”]{4,160})/i,
      defaultState: 'extracted',
    },
    {
      pat: /\b((?:national|international|state|inter[\-\s]?collegiate)?\s*(?:level\s+)?(?:workshop|webinar|bootcamp|seminar|symposium|hackathon|competition|quiz|course|training|program(?:me)?)\s+(?:on|in|titled)\s+[^\n,.]{4,120})/i,
      defaultState: 'needs-review',
    },
  ]
  for (const { pat, defaultState } of completionPatterns) {
    const m = fullText.match(pat)
    if (m?.[1]) {
      const candidate = cleanLine(
        m[1]
          .replace(/\s+\b(?:offered\s+by|issued\s+by|conducted\s+by|organized\s+by|organised\s+by|held\s+(?:on|at|from)|with\s+a\s+duration|on\s+\d{1,2}\b|dated\b|credential\s+id|from\s+\d{1,2}\b).*$/i, '')
          .replace(/^(?:the\s+(?:course|program(?:me)?|certification|online\s+course|event|workshop)\s+(?:titled|on|in)\s+)/i, '')
          .replace(/^["“]+|["”.,;:]+$/g, ''),
      )
      if (
        candidate.length >= 4 &&
        candidate.length <= 160 &&
        !isBoilerplateLine(candidate) &&
        !isExplanatorySentenceLine(candidate) &&
        !isCorruptedTitleCandidate(candidate) &&
        !isLikelyAddressOrFooterLine(candidate)
      ) {
        return {
          value: candidate,
          state: stateFromConfidence(confidence, defaultState),
          source: 'context',
          confidence,
          rawMatch: m[0],
        }
      }
    }
  }

  // 3. Short skill/proficiency titles (e.g. "Python (Basic)", "SQL (Advanced)", "Problem Solving (Intermediate)", "REST API (Basic)")
  // Works even when the certificate heading wasn't recognized or sits far above a dark banner!
  const skillTitleRe = /^[A-Za-z][A-Za-z0-9+#.\-/ ]{1,42}\(\s*(?:basic|intermediate|advanced|beginner|expert|foundation|foundations|fundamentals)\s*\)$/i
  for (const line of lines) {
    const cleaned = cleanLine(line).replace(/^["“]|["”]$/g, '')
    if (
      skillTitleRe.test(cleaned) &&
      !isBoilerplateLine(cleaned) &&
      !isExplanatorySentenceLine(cleaned) &&
      !isCorruptedTitleCandidate(cleaned)
    ) {
      const region = findRegionForMatch(doc, cleaned)
      return {
        value: cleaned,
        state: 'extracted',
        source: 'skill-banner',
        confidence: region?.confidence ?? confidence ?? 86,
        rawMatch: line,
        region,
      }
    }
  }

  // 4. Prominent quoted, skill, or year-bearing title directly below a CERTIFICATE heading
  for (let i = 0; i < lines.length; i += 1) {
    if (!isCertificateHeadingLine(lines[i])) continue
    for (let j = i + 1; j <= Math.min(i + 4, lines.length - 1); j += 1) {
      const next = cleanLine(lines[j]).replace(/^["“]|["”]$/g, '')
      if (
        next.length < 2 ||
        next.length > 140 ||
        isBoilerplateLine(next) ||
        isExplanatorySentenceLine(next) ||
        isCorruptedTitleCandidate(next) ||
        isLikelyAddressOrFooterLine(next) ||
        /^(?:this\s+is|awarded\s+to|presented\s+to|earned\s+on|issued\s+on|date(?:\s+of\s+issue)?|valid\s+(?:until|through|thru)|expires?(?:\s+on)?|credential\s+id|certificate\s+(?:id|no)|id\s*[:#]|mr\.?|ms\.?|mrs\.?|prof\.?|dr\.?)/i.test(next)
      ) {
        continue
      }
      const hasKnownSkills = extractSkillsFromText(next).length > 0
      if (
        hasKnownSkills ||
        /\b(?:20\d{2}|19\d{2}|workshop|hackathon|bootcamp|seminar|symposium|conference|competition|course|program(?:me)?|training|certification|certified|fundamentals|foundations|olympiad|quiz|fest|techfest|challenge|event)\b/i.test(
          next,
        ) ||
        /^["“].+["”]$/.test(lines[j].trim())
      ) {
        return {
          value: next,
          state: hasKnownSkills ? 'extracted' : 'needs-review',
          source: 'heading-subline',
          confidence: confidence ?? 82,
          warning: hasKnownSkills ? undefined : 'Please confirm the extracted certificate title.',
          rawMatch: lines[j],
        }
      }
    }
  }

  // 5. Fallback: prominent title containing cert keywords (strictly reject boilerplate sentences!)
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (/\b(?:certified|certification|practitioner|associate|specialist|professional|developer|architect|fundamentals|foundations|bootcamp|hackathon|symposium|webinar)\b/i.test(line)) {
      if (
        line.length >= 6 &&
        line.length <= 100 &&
        !/this\s+is\s+to\s+certify/i.test(line) &&
        !/credential/i.test(line) &&
        !isBoilerplateLine(line) &&
        !isExplanatorySentenceLine(line) &&
        !isCorruptedTitleCandidate(line) &&
        !isLikelyAddressOrFooterLine(line)
      ) {
        return {
          value: cleanLine(line),
          state: 'needs-review',
          source: 'keyword',
          confidence,
          warning: 'Please confirm the extracted certificate title.',
          rawMatch: line,
        }
      }
    }
  }

  // 5. Layout-aware fallback: tallest non-boilerplate line in the upper section of the page
  const pageRegions = doc.pages[0]?.regions
  if (pageRegions?.length) {
    const maxY = Math.max(...pageRegions.map((r) => r.y + r.height), 1)
    const allHeights = pageRegions.map((r) => r.height).filter((h) => h > 0).sort((a, b) => a - b)
    const medianHeight = allHeights.length > 0 ? allHeights[Math.floor(allHeights.length / 2)] : 0
    const ranked = pageRegions
      .filter((r) => {
        const t = cleanLine(r.text).replace(/^["“]|["”]$/g, '')
        return (
          r.y <= maxY * 0.65 &&
          t.length >= 6 &&
          t.length <= 120 &&
          !isBoilerplateLine(t) &&
          !isCertificateHeadingLine(t) &&
          !isExplanatorySentenceLine(t) &&
          !isCorruptedTitleCandidate(t) &&
          !isLikelyAddressOrFooterLine(t) &&
          !/^(?:this\s+is|awarded\s+to|presented\s+to|mr\.?|ms\.?|mrs\.?|prof\.?|dr\.?)/i.test(t)
        )
      })
      .sort((a, b) => b.height - a.height)
    const secondOrMedian = ranked.length >= 2 ? ranked[1].height : medianHeight
    if (ranked.length >= 1 && secondOrMedian > 0 && ranked[0].height >= secondOrMedian * 1.15) {
      const top = cleanLine(ranked[0].text).replace(/^["“]|["”]$/g, '')
      return {
        value: top,
        state: 'needs-review',
        source: 'layout-height',
        confidence: ranked[0].confidence ?? confidence,
        warning: 'Detected from prominent heading text. Please confirm this is the certificate title.',
        rawMatch: ranked[0].text,
        region: ranked[0],
      }
    }
  }

  return undefined
}

function extractIssuer(
  lines: string[],
  confidence?: number,
): ExtractedFieldCandidate<string> | undefined {
  // 1. Explicit label (allow up to 200 chars, never cut mid-word)
  for (const line of lines) {
    const labeled = line.match(
      /^(?:issued\s+by|issuing\s+organization|organization|issuer|offered\s+by|awarded\s+by|provided\s+by|certified\s+by)\s*[:\-–—]\s*(.+)$/i,
    )
    if (labeled?.[1]) {
      const value = cleanIssuerClause(labeled[1])
      if (value.length >= 2 && value.length <= 200) {
        return {
          value,
          state: stateFromConfidence(confidence),
          source: 'label',
          confidence,
          rawMatch: line,
        }
      }
    }
  }

  // 2. Contextual inline "offered by <Org>" / "issued by <Org>" / "organized by <Org>"
  // Support full institutional names up to 200 chars including Unicode/Devanagari and multi-word city suffixes
  const fullText = lines.join('\n')
  const ctx = fullText.match(
    /(?:offered\s+by|issued\s+by|awarded\s+by|authorized\s+by|organized\s+by|organised\s+by|conducted\s+by|presented\s+by|in\s+association\s+with)\s+([A-Za-z\u0900-\u097F][A-Za-z0-9\u0900-\u097F&.,'’() \-]{2,199})/i,
  )
  if (ctx?.[1]) {
    let rawOrg = cleanIssuerClause(ctx[1])
    // Append next line when the captured org ends with a dangling separator/conjunction (multiline institutional name)
    const matchIndex = ctx.index ?? -1
    if (matchIndex >= 0 && /(?:,|&|\band|\bof)$/i.test(rawOrg)) {
      const afterMatch = fullText.slice(matchIndex + ctx[0].length)
      const nextLine = afterMatch.match(/^\s*\n\s*([^\n]{2,80})/)?.[1]
      if (nextLine && !isBoilerplateLine(nextLine) && !/\b(?:on\s+\d|held\s+on|dated|credential)\b/i.test(nextLine)) {
        rawOrg = cleanIssuerClause(`${rawOrg} ${nextLine}`)
      }
    }
    if (rawOrg.length >= 2 && rawOrg.length <= 200 && !/^(?:the|a|an)\s+/i.test(rawOrg)) {
      const isDirectIssuer = /(?:offered|issued|awarded|authorized)\s+by/i.test(ctx[0])
      return {
        value: rawOrg,
        state: stateFromConfidence(confidence, isDirectIssuer ? 'extracted' : 'needs-review'),
        source: 'context',
        confidence,
        warning: isDirectIssuer ? undefined : 'Please confirm this organizer is the issuing authority.',
        rawMatch: ctx[0],
      }
    }
  }

  // 3. Recognized issuer patterns
  for (const known of KNOWN_ISSUERS) {
    const match = fullText.match(known.pattern)
    if (match) {
      return {
        value: known.canonical || cleanLine(match[0]),
        state: stateFromConfidence(confidence, known.canonical ? 'extracted' : 'needs-review'),
        source: 'known-issuer',
        confidence,
        rawMatch: match[0],
      }
    }
  }

  // 4. General institutional header fallback (university/college/institute/academy/foundation)
  const instRe =
    /\b([A-Za-z\u0900-\u097F][A-Za-z0-9\u0900-\u097F&.,'’() \-]{2,160}(?:Institute\s+of\s+Technology|College\s+of\s+Engineering|School\s+of\s+Engineering|University|Academy|Foundation|Polytechnic|Institute|Society|Council)(?:,\s*[A-Za-z\u0900-\u097F][A-Za-z\u0900-\u097F .\-]{2,40})?)/
  for (const line of lines.slice(0, 10)) {
    const m = line.match(instRe)
    if (m?.[1] && !/this\s+is\s+to\s+certify/i.test(m[1])) {
      return {
        value: cleanIssuerClause(m[1]),
        state: 'needs-review',
        source: 'institution-keyword',
        confidence,
        warning: 'Please confirm the issuing organization.',
        rawMatch: m[0],
      }
    }
  }

  return undefined
}

function findRegionForMatch(
  doc: DocumentExtractionResult,
  needle: string | undefined,
): ExtractionRegion | undefined {
  if (!needle) return undefined
  const norm = needle.toLowerCase().replace(/\s+/g, '')
  if (norm.length < 3) return undefined
  for (const page of doc.pages) {
    if (!page.regions?.length) continue
    for (const region of page.regions) {
      const rNorm = region.text.toLowerCase().replace(/\s+/g, '')
      if (rNorm.includes(norm)) {
        return region
      }
    }
  }
  return undefined
}

function extractCredentialId(
  doc: DocumentExtractionResult,
  lines: string[],
  confidence?: number,
): { candidate?: ExtractedFieldCandidate<string>; warning?: string } {
  const fullText = lines.join('\n')
  const isRaster = doc.method === 'ocr-image' || doc.method === 'ocr-pdf'
  const patterns: RegExp[] = [
    /(?:credential\s*(?:id|no\.?|number|code)|certificate\s*(?:id|no\.?|number|code)|certification\s*(?:id|no\.?|number)|verification\s*(?:id|code)|validation\s*(?:number|id|code)|license\s*(?:no\.?|number|id)|reg(?:istration)?\s*(?:no\.?|id))\s*[:#\-–—]?\s*([A-Za-z0-9][A-Za-z0-9\-_/.]{3,64})/gi,
    /\bID\s*[:#\-–—]\s*([A-Za-z0-9][A-Za-z0-9\-_/.]{3,64})/gi,
  ]

  const found: Array<{ value: string; rawMatch: string }> = []
  const seen = new Set<string>()
  for (const pat of patterns) {
    for (const m of fullText.matchAll(pat)) {
      if (!m[1]) continue
      const id = sanitizeCredentialId(m[1])
      if (id && !seen.has(id)) {
        seen.add(id)
        found.push({ value: id, rawMatch: m[0] })
      }
    }
  }

  if (found.length === 0) return {}

  const primary = found[0]
  const region = findRegionForMatch(doc, primary.value) ?? findRegionForMatch(doc, primary.rawMatch)
  const effectiveConfidence = typeof region?.confidence === 'number' ? region.confidence : confidence
  const fromRasterOcr = isRaster || Boolean(region)
  const multiple = found.length > 1
  const confusable = hasConfusableIdChars(primary.value)

  // Always require explicit review for raster OCR IDs, multiple candidates, or low field confidence.
  const needsReview =
    multiple ||
    fromRasterOcr ||
    (typeof effectiveConfidence === 'number' && effectiveConfidence < 85)

  let warning: string | undefined
  if (multiple) {
    warning = `Multiple candidate IDs found (${found.map((f) => f.value).join(', ')}). Confirm the exact Credential ID.`
  } else if (fromRasterOcr) {
    warning = confusable
      ? 'Read from image OCR with characters prone to confusion (e.g. O/0, I/1, S/5, B/8, Z/2). Verify exact ID against the certificate.'
      : 'Read from image OCR. Confirm exact Credential ID characters against the certificate.'
  } else if (typeof effectiveConfidence === 'number' && effectiveConfidence < 85) {
    warning = 'Verify exact characters of the Credential ID against the certificate.'
  }

  return {
    candidate: {
      value: primary.value,
      state: needsReview ? 'needs-review' : 'extracted',
      source: fromRasterOcr ? 'ocr-label' : 'label',
      confidence: effectiveConfidence,
      warning,
      rawMatch: primary.rawMatch,
      region,
      candidates: multiple ? found.map((f) => f.value) : undefined,
      fromRasterOcr,
    },
    warning: multiple ? warning : undefined,
  }
}

function extractVerificationUrl(
  doc: DocumentExtractionResult,
  lines: string[],
  confidence?: number,
): { candidate?: ExtractedFieldCandidate<string>; warning?: string } {
  // 0a. Local QR code links (source: 'qr-code', distinct from PDF annotations & OCR text)
  const qrLinks = Array.from(new Set(doc.pages.flatMap((p) => p.qrLinks ?? [])))
  const verificationLinkRe = /(?:credly\.com|coursera\.org\/verify|aws\.amazon\.com\/verification|verify\.|verification|badges?\/|certificates?\/|credentials?\/|ude\.my\/)/i
  const validQrLinks = qrLinks
    .map((raw) => validateVerificationUrl(raw))
    .filter((u): u is string => Boolean(u))
  if (validQrLinks.length > 0) {
    const rankedQr = [...validQrLinks].sort((a, b) => {
      const aScore = KNOWN_VERIFICATION_PROVIDER_RE.test(a) ? 2 : verificationLinkRe.test(a) ? 1 : 0
      const bScore = KNOWN_VERIFICATION_PROVIDER_RE.test(b) ? 2 : verificationLinkRe.test(b) ? 1 : 0
      return bScore - aScore
    })
    const primaryQr = rankedQr[0]
    const isKnownProvider = KNOWN_VERIFICATION_PROVIDER_RE.test(primaryQr)
    const multipleQr = rankedQr.length > 1
    // Detect conflict against any printed URL found in text
    const printedMatches = lines
      .join('\n')
      .match(/https?:\/\/[^\s<>"{}|\\^`]+/gi)
      ?.map((u) => validateVerificationUrl(u))
      .filter((u): u is string => Boolean(u)) ?? []
    const conflictsWithPrinted = printedMatches.some(
      (p) => verificationLinkRe.test(p) && p !== primaryQr,
    )
    const scored = scoreExtractedCandidate({
      field: 'credentialUrl',
      source: 'qr-code',
      fromRasterOcr: false,
      formatValid: true,
      isKnownVerificationProvider: isKnownProvider,
      multipleCandidates: multipleQr,
      hasConflict: conflictsWithPrinted,
    })
    const warning = conflictsWithPrinted
      ? 'QR code URL differs from the printed verification URL. Confirm both manually.'
      : multipleQr
        ? 'Multiple QR codes detected. Confirm the correct verification URL.'
        : isKnownProvider
          ? undefined
          : 'Decoded from QR code. Confirm this URL belongs to the issuing authority.'
    return {
      candidate: {
        value: primaryQr,
        state: scored.state,
        source: 'qr-code',
        confidence: scored.score,
        fromRasterOcr: false,
        warning,
        candidates: multipleQr ? rankedQr : undefined,
        rawMatch: primaryQr,
      },
      warning: conflictsWithPrinted || multipleQr ? warning : undefined,
    }
  }

  // 0b. Clickable hyperlink annotations from digital PDFs (source: 'pdf-link')
  const pdfLinks = doc.pages.flatMap((p) => p.links ?? [])
  const rankedLinks = [...pdfLinks].sort((a, b) => {
    const aScore = KNOWN_VERIFICATION_PROVIDER_RE.test(a) ? 2 : verificationLinkRe.test(a) ? 1 : 0
    const bScore = KNOWN_VERIFICATION_PROVIDER_RE.test(b) ? 2 : verificationLinkRe.test(b) ? 1 : 0
    return bScore - aScore
  })
  for (const raw of rankedLinks) {
    const valid = validateVerificationUrl(raw)
    if (valid && verificationLinkRe.test(valid)) {
      const isKnownProvider = KNOWN_VERIFICATION_PROVIDER_RE.test(valid)
      const scored = scoreExtractedCandidate({
        field: 'credentialUrl',
        source: 'pdf-link',
        fromRasterOcr: false,
        formatValid: true,
        isKnownVerificationProvider: isKnownProvider,
      })
      return {
        candidate: {
          value: valid,
          state: scored.state,
          source: 'pdf-link',
          confidence: scored.score,
          fromRasterOcr: false,
          warning: isKnownProvider
            ? undefined
            : 'Link extracted from PDF annotation. Confirm this URL belongs to the issuing authority.',
          rawMatch: raw,
        },
      }
    }
  }

  const fullText = lines.join('\n')
  const isRaster = doc.method === 'ocr-image' || doc.method === 'ocr-pdf'
  const urlMatches = fullText.match(
    /(?:https?:\/\/[^\s<>"{}|\\^`]+|(?:www\.)?(?:credly\.com|coursera\.org\/verify|aws\.amazon\.com\/verification|verify\.[a-z0-9.-]+|certificates?\.[a-z0-9.-]+|ude\.my)\/[^\s<>"{}|\\^`]+)/gi,
  )
  if (urlMatches) {
    for (const raw of urlMatches) {
      const valid = validateVerificationUrl(raw)
      if (valid) {
        const hasIdSegment = /\/(?:verify|verification|badges?|certificates?|credentials?)\/[A-Za-z0-9\-_]{4,}/i.test(valid)
        const needsReview = isRaster && (hasIdSegment || hasConfusableIdChars(valid))
        return {
          candidate: {
            value: valid,
            state: needsReview ? 'needs-review' : stateFromConfidence(confidence),
            source: isRaster ? 'ocr-url' : 'url',
            confidence,
            fromRasterOcr: isRaster,
            warning: needsReview
              ? 'Read from image OCR. Confirm exact characters in this verification URL before submitting.'
              : undefined,
            rawMatch: raw,
          },
        }
      }
    }
  }

  // Detect malformed verification URL explicitly after a label
  const labeledBadUrl = fullText.match(/(?:verify\s+at|verification\s+url|credential\s+url)\s*[:\-–—]?\s*(\S+)/i)
  if (labeledBadUrl?.[1] && !validateVerificationUrl(labeledBadUrl[1])) {
    const raw = labeledBadUrl[1]
    return {
      candidate: {
        value: '',
        state: 'needs-review',
        source: 'url-malformed',
        confidence,
        warning: `Verification URL "${raw}" looks incomplete or invalid. Enter a valid https:// URL manually.`,
        rawMatch: raw,
      },
      warning: `Malformed verification URL detected ("${raw}").`,
    }
  }

  return {}
}

function extractDates(
  lines: string[],
  confidence?: number,
): {
  issuedAt?: ExtractedFieldCandidate<string>
  expiresAt?: ExtractedFieldCandidate<string>
  warnings: string[]
} {
  const warnings: string[] = []
  let issuedAt: ExtractedFieldCandidate<string> | undefined
  let expiresAt: ExtractedFieldCandidate<string> | undefined

  const issueLabelRe = /\b(?:issued?(?:\s+on|\s+date)?|date\s+of\s+issue|dated|date|completed(?:\s+on)?|awarded(?:\s+on)?|date\s+completed|earned\s+on|certified\s+on)\b/i
  const eventLabelRe = /\b(?:held\s+(?:on|from)|conducted\s+(?:on|from)|organized\s+(?:on|from)|organised\s+(?:on|from)|event\s+date)\b/i
  const expiryLabelRe = /\b(?:expir(?:es?|y|ation)(?:\s+on|\s+date)?|valid\s+(?:until|till|thru|through)|validity|renewal\s+date)\b/i

  const genericDateCandidates: Array<{ iso: string; raw: string; line: string }> = []
  let eventDateCandidate: ExtractedFieldCandidate<string> | undefined

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const nextLine = lines[i + 1] ?? ''
    const window = `${line} ${nextLine}`.trim()

    if (!expiresAt && expiryLabelRe.test(line)) {
      const afterLabel = line.replace(expiryLabelRe, '')
      const parsed = parseCertificateDate(afterLabel) ?? parseCertificateDate(nextLine)
      if (parsed) {
        if (parsed.ambiguous) {
          warnings.push(parsed.warning ?? `Ambiguous expiry date: ${parsed.raw}`)
          expiresAt = {
            value: '',
            state: 'needs-review',
            source: 'label-expiry',
            confidence,
            warning: parsed.warning,
            rawMatch: parsed.raw,
          }
        } else if (parsed.iso) {
          expiresAt = {
            value: parsed.iso,
            state: stateFromConfidence(confidence),
            source: 'label-expiry',
            confidence,
            rawMatch: parsed.raw,
          }
        }
      }
      continue
    }

    if (!issuedAt && issueLabelRe.test(line)) {
      const afterLabel = line.replace(issueLabelRe, '')
      const parsed = parseCertificateDate(afterLabel) ?? parseCertificateDate(nextLine)
      if (parsed) {
        if (parsed.ambiguous) {
          warnings.push(parsed.warning ?? `Ambiguous issue date: ${parsed.raw}`)
          issuedAt = {
            value: '',
            state: 'needs-review',
            source: 'label-issue',
            confidence,
            warning: parsed.warning,
            rawMatch: parsed.raw,
          }
        } else if (parsed.iso) {
          issuedAt = {
            value: parsed.iso,
            state: stateFromConfidence(confidence),
            source: 'label-issue',
            confidence,
            rawMatch: parsed.raw,
          }
        }
      }
      continue
    }

    if (!eventDateCandidate && eventLabelRe.test(line)) {
      const afterLabel = line.replace(eventLabelRe, '')
      const rangeEnd = afterLabel.match(/\b(?:to|and|–|—|-)\s*([A-Za-z0-9,./ \-]{6,25})$/i)?.[1]
      const parsed =
        (rangeEnd ? parseCertificateDate(rangeEnd) : null) ??
        parseCertificateDate(afterLabel) ??
        parseCertificateDate(nextLine)
      if (parsed) {
        if (parsed.ambiguous) {
          warnings.push(parsed.warning ?? `Ambiguous event date: ${parsed.raw}`)
          eventDateCandidate = {
            value: '',
            state: 'needs-review',
            source: 'event-date',
            confidence,
            warning: parsed.warning ?? 'Event date detected — please confirm the Issue Date.',
            rawMatch: parsed.raw,
          }
        } else if (parsed.iso) {
          eventDateCandidate = {
            value: parsed.iso,
            state: 'needs-review',
            source: 'event-date',
            confidence,
            warning: 'Event date detected — please confirm if this is the Issue Date.',
            rawMatch: parsed.raw,
          }
        }
      }
      continue
    }

    // Collect unlabelled dates as fallback
    const parsedStandalone = parseCertificateDate(line)
    if (parsedStandalone) {
      if (parsedStandalone.ambiguous) {
        warnings.push(parsedStandalone.warning ?? `Ambiguous date: ${parsedStandalone.raw}`)
      } else if (parsedStandalone.iso && !genericDateCandidates.some((d) => d.iso === parsedStandalone.iso)) {
        genericDateCandidates.push({ iso: parsedStandalone.iso, raw: parsedStandalone.raw, line: window })
      }
    }
  }

  if (!issuedAt && eventDateCandidate) {
    issuedAt = eventDateCandidate
  }

  if (!issuedAt && genericDateCandidates.length > 0) {
    if (genericDateCandidates.length === 1) {
      const only = genericDateCandidates[0]
      issuedAt = {
        value: only.iso,
        state: 'needs-review',
        source: 'unlabelled-date',
        confidence,
        warning: 'Please confirm this is the Issue Date.',
        rawMatch: only.raw,
      }
    } else {
      const sorted = [...genericDateCandidates].sort((a, b) => a.iso.localeCompare(b.iso))
      issuedAt = {
        value: sorted[0].iso,
        state: 'needs-review',
        source: 'multiple-dates',
        confidence,
        warning: `Multiple dates found (${sorted.map((d) => d.raw).join(', ')}). Confirm issue and expiry dates.`,
        rawMatch: sorted[0].raw,
      }
    }
  }

  return { issuedAt, expiresAt, warnings }
}

function extractDuration(
  lines: string[],
  confidence?: number,
): ExtractedFieldCandidate<string> | undefined {
  const fullText = lines.join('\n')
  const labeled = fullText.match(
    /(?:duration|course\s+length|total\s+hours?|training\s+hours?)\s*[:\-–—]?\s*(\d+(?:\.\d+)?\s*(?:hours?|hrs?|weeks?|wks?|months?|days?|minutes?|mins?))/i,
  )
  if (labeled?.[1]) {
    const value = normalizeDuration(labeled[1])
    if (value) {
      return { value, state: stateFromConfidence(confidence), source: 'label', confidence, rawMatch: labeled[0] }
    }
  }

  const inline = fullText.match(/\b(\d+(?:\.\d+)?\s*(?:hours?|hrs?|weeks?|months?))\s+(?:of\s+)?(?:training|course|study|program|learning|instruction)\b/i)
  if (inline?.[1]) {
    const value = normalizeDuration(inline[1])
    if (value) {
      return { value, state: stateFromConfidence(confidence, 'needs-review'), source: 'context', confidence, rawMatch: inline[0] }
    }
  }

  return undefined
}

function extractSkills(
  lines: string[],
  certificateTitle?: string,
  confidence?: number,
): ExtractedFieldCandidate<string[]> | undefined {
  // 1. Explicit Skills label
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const labeled = line.match(
      /^(?:skills?(?:\s+earned|\s+covered|\s+gained)?|topics?(?:\s+covered)?|key\s+competencies|technologies)\s*[:\-–—]\s*(.+)$/i,
    )
    if (labeled?.[1]) {
      const skills = normalizeSkillsList(labeled[1])
      if (skills.length > 0) {
        return {
          value: skills,
          state: stateFromConfidence(confidence),
          source: 'label',
          confidence,
          rawMatch: line,
        }
      }
    }
  }

  // 2. Derived strictly from the extracted certificate title (e.g. "Python (Basic)" -> ["Python"])
  if (certificateTitle) {
    const derived = extractSkillsFromText(certificateTitle)
    if (derived.length > 0) {
      return {
        value: derived,
        state: 'extracted',
        source: 'title-skills',
        confidence: confidence ?? 85,
        rawMatch: certificateTitle,
      }
    }
  }

  return undefined
}

function extractRecipientName(
  lines: string[],
  confidence?: number,
): ExtractedFieldCandidate<string> | undefined {
  const fullText = lines.join('\n')
  const patterns = [
    /(?:[Tt]his\s+(?:is\s+to\s+certify|certifies)\s+that|[Pp]resented\s+to|[Aa]warded\s+to|[Gg]ranted\s+to|[Cc]onferred\s+(?:upon|on))\s*[:\-–—\n]?\s*([A-Z][A-Za-z.'\-]+(?:[ \t]+[A-Z][A-Za-z.'\-]+){1,4})/,
  ]
  for (const pat of patterns) {
    const m = fullText.match(pat)
    if (m?.[1]) {
      const name = cleanLine(m[1])
      if (name.length >= 4 && name.length <= 64 && !/\b(?:certificate|course|completion|successfully)\b/i.test(name)) {
        return {
          value: name,
          state: stateFromConfidence(confidence, 'needs-review'),
          source: 'recipient-context',
          confidence,
          rawMatch: m[0],
        }
      }
    }
  }
  return undefined
}

/**
 * Deterministic certification field extractor.
 * Does NOT invent missing fields, does NOT infer accreditation criteria,
 * and NEVER modifies user identity.
 */
export function extractCertificationFields(
  doc: DocumentExtractionResult,
): CertificationExtractionCandidates {
  const lines = doc.text
    .split('\n')
    .map(cleanLine)
    .filter((l) => l.length > 0)

  const warnings: string[] = [...doc.warnings]
  const confidence = doc.confidence

  let name = extractCertificateName(doc, lines, confidence)
  const issuer = extractIssuer(lines, confidence)
  const recipientName = extractRecipientName(lines, confidence)

  // Upgrade field-level reliability using matched line/region OCR confidence rather than
  // letting noisy decorative footers drag down doc-wide mean confidence.
  if (name?.value) {
    const normTitle = name.value.toLowerCase().replace(/\s+/g, ' ').trim()
    const normRecipient = recipientName?.value?.toLowerCase().replace(/\s+/g, ' ').trim()
    const normIssuer = issuer?.value?.toLowerCase().replace(/\s+/g, ' ').trim()
    if ((normRecipient && normTitle === normRecipient) || (normIssuer && normTitle === normIssuer)) {
      name = undefined
    } else {
      const region = name.region ?? findRegionForMatch(doc, name.value)
      const scored = scoreExtractedCandidate({
        field: 'name',
        source: name.source,
        regionConfidence: region?.confidence,
        docConfidence: confidence,
        isDirectMatch: name.source === 'label' || (name.source === 'context' && name.state === 'extracted'),
      })
      name = { ...name, confidence: region?.confidence ?? scored.score, state: scored.state, region }
    }
  }

  let scoredIssuer = issuer
  if (scoredIssuer?.value) {
    const region = scoredIssuer.region ?? findRegionForMatch(doc, scoredIssuer.value)
    const isDirect = scoredIssuer.source === 'label' || scoredIssuer.source === 'known-issuer'
    const isIndirectContext = scoredIssuer.source === 'context' && scoredIssuer.state === 'needs-review'
    const scored = scoreExtractedCandidate({
      field: 'issuer',
      source: scoredIssuer.source,
      regionConfidence: region?.confidence,
      docConfidence: confidence,
      isDirectMatch: isDirect,
    })
    const finalState = isIndirectContext ? 'needs-review' : scored.state
    scoredIssuer = { ...scoredIssuer, confidence: region?.confidence ?? scored.score, state: finalState, region }
  }

  const credRes = extractCredentialId(doc, lines, confidence)
  const credentialId = credRes.candidate
  if (credRes.warning) warnings.push(credRes.warning)
  const urlRes = extractVerificationUrl(doc, lines, confidence)
  let credentialUrl = urlRes.candidate
  if (urlRes.warning) warnings.push(urlRes.warning)

  // Detect conflict between extracted credential ID and identifier inside verification URL path
  if (credentialId?.value && credentialUrl?.value) {
    const idNorm = credentialId.value.toLowerCase().replace(/[^a-z0-9]/g, '')
    try {
      const parsed = new URL(credentialUrl.value)
      const pathMatch = parsed.pathname.match(/\/(?:verify|verification|badges?|certificates?|credentials?)\/([A-Za-z0-9\-_]{5,})/i)
      if (pathMatch?.[1]) {
        const urlIdNorm = pathMatch[1].toLowerCase().replace(/[^a-z0-9]/g, '')
        if (idNorm.length >= 5 && urlIdNorm.length >= 5 && idNorm !== urlIdNorm) {
          const conflictWarning = 'The identifier inside the verification URL differs from the extracted Credential ID. Confirm both manually.'
          warnings.push(conflictWarning)
          credentialId.state = 'needs-review'
          credentialId.warning = conflictWarning
          credentialUrl = { ...credentialUrl, state: 'needs-review', warning: conflictWarning }
        }
      }
    } catch {
      // Invalid URL already handled above
    }
  }
  const dates = extractDates(lines, confidence)
  warnings.push(...dates.warnings)

  // Flag conflicting issue & expiry dates (expiry earlier than issue)
  let issuedAt = dates.issuedAt
  let expiresAt = dates.expiresAt
  if (issuedAt?.value && expiresAt?.value && expiresAt.value < issuedAt.value) {
    const conflictMsg = `Expiry date (${expiresAt.value}) is earlier than issue date (${issuedAt.value}). Please verify both dates.`
    warnings.push(conflictMsg)
    issuedAt = { ...issuedAt, state: 'needs-review', warning: conflictMsg }
    expiresAt = { ...expiresAt, state: 'needs-review', warning: conflictMsg }
  }

  const duration = extractDuration(lines, confidence)
  const skillsEarned = extractSkills(lines, name?.value, confidence)

  if (typeof confidence === 'number' && confidence < 65) {
    warnings.push('Low text recognition quality detected. Please review all fields carefully or enter them manually.')
  }

  return {
    name,
    issuer: scoredIssuer,
    credentialId,
    credentialUrl,
    issuedAt,
    expiresAt,
    duration,
    skillsEarned,
    recipientName,
    warnings,
  }
}
