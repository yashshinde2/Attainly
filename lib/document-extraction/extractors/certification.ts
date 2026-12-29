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
  return /^(?:certificate\s+of\s+(?:completion|achievement|participation|appreciation|excellence|recognition)|this\s+is\s+to\s+certify|this\s+certifies\s+that|hereby\s+certified|awarded\s+to|presented\s+to|issued\s+by|issued\s+on|credential\s+id|certificate\s+id|verify\s+at|verification\s+url|date|signature|director|instructor|dean|principal|authorized\s+signatory|valid\s+(?:until|through|thru)|expires?\s+on|expiration\s+date|page\s+\d+|scan\s+to\s+verify)$/i.test(
    line.replace(/[:.\-–—]+$/g, '').trim(),
  )
}

function extractCertificateName(
  lines: string[],
  confidence?: number,
): ExtractedFieldCandidate<string> | undefined {
  // 1. Explicit label
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const labeled = line.match(
      /^(?:certificate\s+(?:name|title)|course\s+(?:name|title)|program(?:me)?\s+(?:name|title)|certification\s+(?:name|title)|completed(?:\s+the)?\s+(?:course|program))\s*[:\-–—]\s*(.+)$/i,
    )
    if (labeled && labeled[1].trim().length >= 4) {
      return {
        value: cleanLine(labeled[1]),
        state: stateFromConfidence(confidence),
        source: 'label',
        confidence,
        rawMatch: line,
      }
    }
  }

  // 2. Contextual phrases: "has successfully completed <TITLE>" / "for participating in <TITLE>"
  const fullText = lines.join('\n')
  const completionPatterns = [
    /(?:has\s+successfully\s+completed|successfully\s+completed|has\s+completed|completed\s+the\s+(?:online\s+)?(?:course|program|certification|training|workshop)|for\s+(?:successfully\s+)?(?:completing|participating\s+in|attending)|in\s+recognition\s+of(?:\s+completing)?)\s*[:\-–—\n]?\s*["“]?([^\n"”]{4,110})/i,
    /(?:earned\s+the\s+(?:badge|certification|credential)\s*(?:for|:)?)\s*["“]?([^\n"”]{4,110})/i,
    /\b((?:workshop|webinar|bootcamp|seminar|symposium|hackathon|course|training|program)\s+(?:on|in)\s+[^\n,.]{4,90})/i,
  ]
  for (const pat of completionPatterns) {
    const m = fullText.match(pat)
    if (m?.[1]) {
      const candidate = cleanLine(
        m[1]
          .replace(/\b(?:offered\s+by|issued\s+by|conducted\s+by|organized\s+by|held\s+(?:on|at)|with\s+a\s+duration|on\s+\d{1,2}\b|credential\s+id|from\s+\d{1,2}\b).*$/i, '')
          .replace(/^(?:the\s+(?:course|program|certification|online\s+course|event|workshop)\s+(?:titled|on|in)\s+)/i, ''),
      )
      if (candidate.length >= 4 && !isBoilerplateLine(candidate)) {
        return {
          value: candidate,
          state: stateFromConfidence(confidence, pat.source.includes('participating|attending') ? 'needs-review' : 'extracted'),
          source: 'context',
          confidence,
          rawMatch: m[0],
        }
      }
    }
  }

  // 3. Fallback: line immediately following "Certificate of ..." or a prominent title containing cert keywords
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (/\b(?:certified|certification|practitioner|associate|specialist|professional|developer|architect|fundamentals|foundations|bootcamp)\b/i.test(line)) {
      if (line.length >= 6 && line.length <= 100 && !/this\s+is\s+to\s+certify/i.test(line) && !/credential/i.test(line)) {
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

  return undefined
}

function extractIssuer(
  lines: string[],
  confidence?: number,
): ExtractedFieldCandidate<string> | undefined {
  // 1. Explicit label
  for (const line of lines) {
    const labeled = line.match(
      /^(?:issued\s+by|issuing\s+organization|organization|issuer|offered\s+by|awarded\s+by|provided\s+by|certified\s+by)\s*[:\-–—]\s*(.+)$/i,
    )
    if (labeled?.[1]) {
      const value = cleanLine(labeled[1])
      if (value.length >= 2 && value.length <= 90) {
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
  const fullText = lines.join('\n')
  const ctx = fullText.match(/(?:offered\s+by|issued\s+by|awarded\s+by|authorized\s+by|organized\s+by|organised\s+by|conducted\s+by|presented\s+by|in\s+association\s+with)\s+([A-Z][A-Za-z0-9&.,() \-]{2,70})/i)
  if (ctx?.[1]) {
    const value = cleanLine(ctx[1].replace(/[.,;]+$/, ''))
    if (value.length >= 2 && value.length <= 80 && !/^(?:the|a|an)\s+/i.test(value)) {
      const isDirectIssuer = /(?:offered|issued|awarded|authorized)\s+by/i.test(ctx[0])
      return {
        value,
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
  const instRe = /\b([A-Z][A-Za-z0-9&.,'() \-]{2,70}(?:Institute\s+of\s+Technology|College\s+of\s+Engineering|School\s+of\s+Engineering|University|Academy|Foundation|Polytechnic|Institute|Society|Council))\b/
  for (const line of lines.slice(0, 8)) {
    const m = line.match(instRe)
    if (m?.[1] && !/this\s+is\s+to\s+certify/i.test(m[1])) {
      return {
        value: cleanLine(m[1]),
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

  const issueLabelRe = /\b(?:issued?(?:\s+on|\s+date)?|date\s+of\s+issue|dated|date|completed(?:\s+on)?|awarded(?:\s+on)?|held\s+on|conducted\s+on|date\s+completed|earned\s+on|certified\s+on)\b/i
  const expiryLabelRe = /\b(?:expir(?:es?|y|ation)(?:\s+on|\s+date)?|valid\s+(?:until|till|thru|through)|validity|renewal\s+date)\b/i

  const genericDateCandidates: Array<{ iso: string; raw: string; line: string }> = []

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
  confidence?: number,
): ExtractedFieldCandidate<string[]> | undefined {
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

  const name = extractCertificateName(lines, confidence)
  const issuer = extractIssuer(lines, confidence)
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
  const skillsEarned = extractSkills(lines, confidence)
  const recipientName = extractRecipientName(lines, confidence)

  if (typeof confidence === 'number' && confidence < 65) {
    warnings.push('Low text recognition quality detected. Please review all fields carefully or enter them manually.')
  }

  return {
    name,
    issuer,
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
