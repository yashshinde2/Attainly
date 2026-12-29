import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  normalizeDuration,
  normalizeSkillsList,
  parseCertificateDate,
  sanitizeCredentialId,
  validateVerificationUrl,
} from '../lib/document-extraction/field-validators'
import { extractCertificationFields } from '../lib/document-extraction/extractors/certification'
import { isEmbeddedTextUsable } from '../lib/document-extraction/pdf-extractor'
import { computeBoundedImageDimensions } from '../lib/document-extraction/image-processor'
import { extractRegionsFromTesseractBlocks } from '../lib/document-extraction/tesseract-engine'
import { extractSkillsFromText } from '../lib/document-extraction/extractors/skills'
import type { DocumentExtractionResult } from '../lib/document-extraction/types'

function makeDoc(text: string, overrides: Partial<DocumentExtractionResult> = {}): DocumentExtractionResult {
  return {
    text,
    pages: [{ pageNumber: 1, text, method: 'digital', durationMs: 5 }],
    method: 'digital-pdf',
    language: 'eng',
    durationMs: 10,
    warnings: [],
    mimeType: 'application/pdf',
    fileName: 'sample.pdf',
    totalPages: 1,
    processedPages: 1,
    truncatedPages: false,
    ...overrides,
  }
}

describe('Sprint 9.1 — Document Extraction Validators', () => {
  it('parses unambiguous date formats and flags ambiguous numeric dates', () => {
    assert.equal(parseCertificateDate('2026-04-18')?.iso, '2026-04-18')
    assert.equal(parseCertificateDate('25/11/2025')?.iso, '2025-11-25')
    assert.equal(parseCertificateDate('25-11-2025')?.iso, '2025-11-25')
    assert.equal(parseCertificateDate('12th March 2025')?.iso, '2025-03-12')
    assert.equal(parseCertificateDate('April 3rd, 2026')?.iso, '2026-04-03')
    assert.equal(parseCertificateDate('05/05/2025')?.iso, '2025-05-05')

    const amb = parseCertificateDate('04/07/2025')
    assert.ok(amb?.ambiguous)
    assert.equal(amb?.iso, undefined)

    assert.equal(parseCertificateDate('31/02/2025'), null)
  })

  it('preserves exact credential IDs without O->0 or I->1 substitutions', () => {
    assert.equal(sanitizeCredentialId('AWS-0O1I-XYZ9'), 'AWS-0O1I-XYZ9')
    assert.equal(sanitizeCredentialId(': CRED-IO0-42'), 'CRED-IO0-42')
    assert.equal(sanitizeCredentialId('Certificate'), null)
    assert.equal(sanitizeCredentialId('ab'), null)
  })

  it('validates verification URLs strictly and rejects unsafe schemes', () => {
    assert.equal(
      validateVerificationUrl('https://coursera.org/verify/ABC123.'),
      'https://coursera.org/verify/ABC123',
    )
    assert.equal(
      validateVerificationUrl('credly.com/badges/12345'),
      'https://credly.com/badges/12345',
    )
    assert.equal(validateVerificationUrl('javascript:alert(1)'), null)
    assert.equal(validateVerificationUrl('data:text/html,hi'), null)
  })

  it('normalizes durations and skills lists', () => {
    assert.equal(normalizeDuration('6 weeks.'), '6 weeks')
    assert.equal(normalizeDuration('40.5 hours'), '40.5 hours')
    assert.equal(normalizeDuration('not a duration'), null)
    assert.deepEqual(
      normalizeSkillsList('Cloud, IAM, cloud, S3; Networking • Security'),
      ['Cloud', 'IAM', 'S3', 'Networking', 'Security'],
    )
  })

  it('bounds image dimensions and detects usable embedded text', () => {
    const bounded = computeBoundedImageDimensions(6000, 4000, {
      maxImageDimension: 2400,
      maxImagePixelArea: 12_000_000,
    })
    assert.equal(bounded.scaled, true)
    assert.ok(bounded.width <= 2400 && bounded.height <= 2400)
    assert.ok(bounded.width * bounded.height <= 12_000_000)

    const small = computeBoundedImageDimensions(800, 600)
    assert.equal(small.scaled, false)
    assert.equal(small.width, 800)

    assert.equal(isEmbeddedTextUsable('Certificate of Completion awarded to Student for AWS Cloud Foundations'), true)
    assert.equal(isEmbeddedTextUsable('प्रमाणपत्र प्राप्तकर्ता: यश शिंदे यांनी वेब डेव्हलपमेंट अभ्यासक्रम पूर्ण केला'), true)
    assert.equal(isEmbeddedTextUsable('... --- :::'), false)
    assert.equal(isEmbeddedTextUsable('Page 1'), false)
  })

  it('extracts bounded regions from Tesseract v7 nested blocks/paragraphs/lines', () => {
    const regions = extractRegionsFromTesseractBlocks([
      {
        paragraphs: [
          {
            lines: [
              { text: 'Credential ID: AWS-O0I1-9988', confidence: 91, bbox: { x0: 10, y0: 20, x1: 210, y1: 50 } },
              { text: '   ', confidence: 50, bbox: { x0: 0, y0: 0, x1: 5, y1: 5 } },
            ],
          },
        ],
      },
    ])
    assert.equal(regions.length, 1)
    assert.equal(regions[0].text, 'Credential ID: AWS-O0I1-9988')
    assert.deepEqual(
      { x: regions[0].x, y: regions[0].y, w: regions[0].width, h: regions[0].height },
      { x: 10, y: 20, w: 200, h: 30 },
    )
    assert.equal(extractRegionsFromTesseractBlocks(null).length, 0)
  })
})

describe('Sprint 9.1 — Deterministic Certification Extractor', () => {
  it('extracts AWS-style digital certificate with exact credential ID and expiry', () => {
    const res = extractCertificationFields(
      makeDoc(
        [
          'Amazon Web Services',
          'AWS Certified Cloud Practitioner',
          'This is to certify that Aarav Kulkarni',
          'Issued on: 18/08/2025',
          'Expires on: 18/08/2028',
          'Credential ID: AWS-O0I1-9988',
          'Verify at: https://aws.amazon.com/verification/AWS-O0I1-9988',
          'Duration: 40 hours',
          'Skills Earned: Cloud Computing, IAM, S3, EC2',
        ].join('\n'),
      ),
    )

    assert.equal(res.name?.value, 'AWS Certified Cloud Practitioner')
    assert.equal(res.issuer?.value, 'Amazon Web Services (AWS)')
    assert.equal(res.credentialId?.value, 'AWS-O0I1-9988')
    assert.equal(res.credentialUrl?.value, 'https://aws.amazon.com/verification/AWS-O0I1-9988')
    assert.equal(res.issuedAt?.value, '2025-08-18')
    assert.equal(res.expiresAt?.value, '2028-08-18')
    assert.equal(res.duration?.value, '40 hours')
    assert.deepEqual(res.skillsEarned?.value, ['Cloud Computing', 'IAM', 'S3', 'EC2'])
    assert.equal(res.recipientName?.value, 'Aarav Kulkarni')
  })

  it('extracts Coursera-style contextual completion layout with month-name date', () => {
    const res = extractCertificationFields(
      makeDoc(
        [
          'COURSERA',
          'This certifies that Priya Deshmukh',
          'has successfully completed Foundations of User Experience Design',
          'offered by Google Cloud',
          'Completed on March 14, 2026',
          'coursera.org/verify/Z9X8C7V6',
        ].join('\n'),
      ),
    )

    assert.equal(res.name?.value, 'Foundations of User Experience Design')
    assert.equal(res.issuer?.value, 'Google Cloud')
    assert.equal(res.issuedAt?.value, '2026-03-14')
    assert.equal(res.credentialUrl?.value, 'https://coursera.org/verify/Z9X8C7V6')
    assert.equal(res.credentialId, undefined)
  })

  it('flags ambiguous dates and low-confidence OCR for manual review', () => {
    const res = extractCertificationFields(
      makeDoc(
        [
          'Certificate Title: Data Structures Bootcamp',
          'Issued by: NPTEL',
          'Issued on: 04/07/2025',
          'Duration: 8 weeks',
        ].join('\n'),
        { method: 'ocr-image', confidence: 58 },
      ),
    )

    assert.equal(res.name?.state, 'needs-review')
    assert.equal(res.issuer?.state, 'needs-review')
    assert.equal(res.issuedAt?.value, '')
    assert.equal(res.issuedAt?.state, 'needs-review')
    assert.ok(res.warnings.some((w) => /ambiguous/i.test(w)))
    assert.ok(res.warnings.some((w) => /low text recognition/i.test(w)))
  })

  it('flags multiple unlabelled dates for review without inventing an expiry date', () => {
    const res = extractCertificationFields(
      makeDoc(
        [
          'Course Name: Machine Learning Systems',
          'Issuer: DeepLearning.AI',
          '15 Jan 2025',
          '22 Mar 2025',
        ].join('\n'),
      ),
    )

    assert.equal(res.issuedAt?.state, 'needs-review')
    assert.equal(res.expiresAt, undefined)
    assert.match(res.issuedAt?.warning ?? '', /Multiple dates/i)
  })

  it('handles Sprint 9.1.1 credential ID formats, raster OCR safety, multiple candidates, and conflicting dates', () => {
    // 1. Confusable raster OCR ID must preserve exact chars AND force needs-review
    const rasterAws = extractCertificationFields(
      makeDoc('Credential ID: AWS-O0I1-9988', { method: 'ocr-image', confidence: 96 }),
    )
    assert.equal(rasterAws.credentialId?.value, 'AWS-O0I1-9988')
    assert.equal(rasterAws.credentialId?.state, 'needs-review')
    assert.equal(rasterAws.credentialId?.fromRasterOcr, true)
    assert.match(rasterAws.credentialId?.warning ?? '', /confusion/i)

    // 2. Confusable ABC-S5B8-102 exact preservation
    const sb = extractCertificationFields(makeDoc('Certificate ID: ABC-S5B8-102'))
    assert.equal(sb.credentialId?.value, 'ABC-S5B8-102')

    // 3. Numeric-only, mixed-case, hyphenated/slash-separated IDs
    assert.equal(
      extractCertificationFields(makeDoc('Certificate Number: 202508190042')).credentialId?.value,
      '202508190042',
    )
    assert.equal(
      extractCertificationFields(makeDoc('Credential ID: Cert-AbCd-99')).credentialId?.value,
      'Cert-AbCd-99',
    )
    assert.equal(
      extractCertificationFields(makeDoc('Reg No: INST/2025/042-A')).credentialId?.value,
      'INST/2025/042-A',
    )

    // 4. Multiple candidate IDs must flag for review
    const multi = extractCertificationFields(
      makeDoc('Certificate ID: CERT-1111-AAA\nVerification ID: VERIFY-2222-BBB'),
    )
    assert.equal(multi.credentialId?.state, 'needs-review')
    assert.equal(multi.credentialId?.candidates?.length, 2)

    // 5. Conflicting issue and expiry dates (expiry earlier than issue)
    const conflict = extractCertificationFields(
      makeDoc('Issued on: 2026-06-15\nExpires on: 2025-06-15'),
    )
    assert.equal(conflict.issuedAt?.state, 'needs-review')
    assert.equal(conflict.expiresAt?.state, 'needs-review')
    assert.match(conflict.expiresAt?.warning ?? '', /earlier than issue date/i)

    // 6. Malformed verification URL
    const badUrl = extractCertificationFields(
      makeDoc('Verify at: not-a-real-url'),
    )
    assert.equal(badUrl.credentialUrl?.value, '')
    assert.equal(badUrl.credentialUrl?.state, 'needs-review')

    // 7. Raster OCR verification URL with identifier segment must be flagged needs-review
    const rasterUrl = extractCertificationFields(
      makeDoc('Verify at: https://aws.amazon.com/verification/AWS-O0I1-9988', {
        method: 'ocr-image',
        confidence: 95,
      }),
    )
    assert.equal(rasterUrl.credentialUrl?.state, 'needs-review')
    assert.equal(rasterUrl.credentialUrl?.fromRasterOcr, true)

    // 8. Conflict between Credential ID and identifier inside verification URL path
    const urlConflict = extractCertificationFields(
      makeDoc('Credential ID: AWS-0011-9988\nVerify at: https://aws.amazon.com/verification/AWS-O0I1-9988'),
    )
    assert.equal(urlConflict.credentialId?.state, 'needs-review')
    assert.equal(urlConflict.credentialUrl?.state, 'needs-review')
    assert.match(urlConflict.credentialUrl?.warning ?? '', /differs/i)
  })

  it('runs a 15-document deterministic ground-truth field accuracy benchmark', () => {
    const corpus: Array<{
      id: string
      text: string
      method?: DocumentExtractionResult['method']
      confidence?: number
      expected: {
        name?: string
        issuer?: string
        credentialId?: string
        issuedAt?: string
        expiresAt?: string
        credentialUrl?: string
      }
    }> = [
      {
        id: '01-aws-digital',
        text: 'AWS Certified Cloud Practitioner\nIssued by: Amazon Web Services\nIssued on: 18/08/2025\nExpires on: 18/08/2028\nCredential ID: AWS-O0I1-9988\nVerify at: https://aws.amazon.com/verification/AWS-O0I1-9988',
        expected: { name: 'AWS Certified Cloud Practitioner', issuer: 'Amazon Web Services', credentialId: 'AWS-O0I1-9988', issuedAt: '2025-08-18', expiresAt: '2028-08-18', credentialUrl: 'https://aws.amazon.com/verification/AWS-O0I1-9988' },
      },
      {
        id: '02-coursera-google',
        text: 'has successfully completed Google Data Analytics\noffered by Google Cloud\nCompleted on March 14, 2026\ncoursera.org/verify/GDA12345',
        expected: { name: 'Google Data Analytics', issuer: 'Google Cloud', issuedAt: '2026-03-14', credentialUrl: 'https://coursera.org/verify/GDA12345' },
      },
      {
        id: '03-nptel-numeric',
        text: 'Certificate Title: Programming in Java\nIssued by: NPTEL\nCertificate Number: 202508190042\nIssued on: 2025-05-20',
        expected: { name: 'Programming in Java', issuer: 'NPTEL', credentialId: '202508190042', issuedAt: '2025-05-20' },
      },
      {
        id: '04-microsoft-azure',
        text: 'Microsoft Certified: Azure Fundamentals\nIssued by: Microsoft\nCredential ID: MS-AZ900-B8S5\nIssued on: 15th January 2026',
        expected: { name: 'Microsoft Certified: Azure Fundamentals', issuer: 'Microsoft', credentialId: 'MS-AZ900-B8S5', issuedAt: '2026-01-15' },
      },
      {
        id: '05-slash-id',
        text: 'Course Name: Embedded Systems Design\nIssuer: Cisco\nReg No: INST/2025/042-A\nIssued on: 28/02/2025',
        expected: { name: 'Embedded Systems Design', issuer: 'Cisco', credentialId: 'INST/2025/042-A', issuedAt: '2025-02-28' },
      },
      {
        id: '06-ibm-mixed-case',
        text: 'Program Title: Applied AI Engineering\nIssued by: IBM\nCredential ID: Ibm-Z2x9-Q1\nIssued on: 2025-11-30\nVerify at: https://www.credly.com/badges/ibm-z2x9',
        expected: { name: 'Applied AI Engineering', issuer: 'IBM', credentialId: 'Ibm-Z2x9-Q1', issuedAt: '2025-11-30', credentialUrl: 'https://www.credly.com/badges/ibm-z2x9' },
      },
      {
        id: '07-oracle-expiry',
        text: 'Certification Title: Oracle Cloud Infrastructure Associate\nIssued by: Oracle\nLicense No: OCI-2025-7741\nIssued on: 2025-09-01\nValid until: 2027-09-01',
        expected: { name: 'Oracle Cloud Infrastructure Associate', issuer: 'Oracle', credentialId: 'OCI-2025-7741', issuedAt: '2025-09-01', expiresAt: '2027-09-01' },
      },
      {
        id: '08-red-hat',
        text: 'Certificate Name: Red Hat System Administration\nIssued by: Red Hat\nCertificate ID: RH-2025-5501\nCompleted on 24 Oct 2025',
        expected: { name: 'Red Hat System Administration', issuer: 'Red Hat', credentialId: 'RH-2025-5501', issuedAt: '2025-10-24' },
      },
      {
        id: '09-postman-no-id',
        text: 'Course Name: Postman API Fundamentals\nOffered by: Postman\nIssued on: 2026-02-14',
        expected: { name: 'Postman API Fundamentals', issuer: 'Postman', issuedAt: '2026-02-14' },
      },
      {
        id: '10-missing-expiry',
        text: 'Certificate Title: GitHub Foundations\nIssued by: GitHub\nCredential ID: GH-FND-3321\nIssued on: 22/07/2025',
        expected: { name: 'GitHub Foundations', issuer: 'GitHub', credentialId: 'GH-FND-3321', issuedAt: '2025-07-22' },
      },
      {
        id: '11-bilingual-marathi',
        text: 'प्रमाणपत्र\nCertificate Title: Web Development Workshop\nIssued by: DYPSEM Kolhapur\nIssued on: 22/09/2025',
        method: 'ocr-image',
        confidence: 78,
        expected: { name: 'Web Development Workshop', issuer: 'DYPSEM Kolhapur', issuedAt: '2025-09-22' },
      },
      {
        id: '12-bilingual-hindi',
        text: 'प्रमाण पत्र\nCertificate Title: Cyber Security Basics\nIssued by: Infosys Springboard\nIssued on: 19/10/2025',
        method: 'ocr-image',
        confidence: 76,
        expected: { name: 'Cyber Security Basics', issuer: 'Infosys Springboard', issuedAt: '2025-10-19' },
      },
      {
        id: '13-low-contrast-ambiguous-date',
        text: 'Certificate Title: Cloud Systems Fundamentals\nIssued by: NPTEL\nIssued on: 04/07/2025',
        method: 'ocr-image',
        confidence: 58,
        expected: { name: 'Cloud Systems Fundamentals', issuer: 'NPTEL' },
      },
      {
        id: '14-empty-missing-fields',
        text: 'Certificate of Participation\nAwarded to Student',
        expected: {},
      },
      {
        id: '15-conflicting-dates',
        text: 'Certificate Name: Security Audit Lab\nIssued by: CompTIA\nIssued on: 2026-06-15\nExpires on: 2025-06-15',
        expected: { name: 'Security Audit Lab', issuer: 'CompTIA', issuedAt: '2026-06-15', expiresAt: '2025-06-15' },
      },
    ]

    const fields = ['name', 'issuer', 'credentialId', 'issuedAt', 'expiresAt', 'credentialUrl'] as const
    const stats = Object.fromEntries(fields.map((f) => [f, { hit: 0, total: 0 }])) as Record<
      (typeof fields)[number],
      { hit: number; total: number }
    >
    let incorrectHighConfidence = 0

    for (const doc of corpus) {
      const out = extractCertificationFields(
        makeDoc(doc.text, { method: doc.method ?? 'digital-pdf', confidence: doc.confidence }),
      )
      for (const f of fields) {
        const exp = doc.expected[f]
        const got = out[f]
        if (exp !== undefined) {
          stats[f].total += 1
          if (got?.value === exp) stats[f].hit += 1
        } else if (got?.value && got.state === 'extracted') {
          incorrectHighConfidence += 1
        }
      }
    }

    assert.equal(incorrectHighConfidence, 0, 'Must produce zero incorrect high-confidence suggestions on missing/ambiguous fields')
    for (const f of fields) {
      assert.equal(stats[f].hit, stats[f].total, `Field ${f} accuracy mismatch: ${JSON.stringify(stats[f])}`)
    }
  })

  it('Sprint 9.1.11 — preserves long institutional names (>71 chars) without mid-word truncation', () => {
    const longOrg =
      'Dr. D. Y. Patil School of Engineering and Management, Kolhapur (Autonomous Institute)'
    assert.ok(longOrg.length > 71, 'Fixture org name must exceed legacy 71-char limit')

    const res = extractCertificationFields(
      makeDoc(
        [
          'Certificate of Participation',
          'This is to certify that Aarav Kulkarni participated in National Hackathon 2026',
          `organized by ${longOrg}`,
          'held on 18 August 2026',
        ].join('\n'),
        { method: 'ocr-image', confidence: 86 },
      ),
    )

    assert.equal(res.issuer?.value, longOrg)
    assert.equal(res.issuer?.state, 'needs-review')
    assert.equal(res.issuedAt?.value, '2026-08-18')
    assert.equal(res.issuedAt?.state, 'needs-review')
    assert.match(res.issuedAt?.warning ?? '', /event date/i)
  })

  it('Sprint 9.1.11 — extracts titles below CERTIFICATE heading and distinguishes event vs issue dates', () => {
    const headingRes = extractCertificationFields(
      makeDoc(
        [
          'CERTIFICATE OF PARTICIPATION',
          '"National Level Coding Symposium 2026"',
          'Presented to Priya Deshmukh',
          'Organized by Institute of Technology and Science, Pune, Maharashtra',
          'Held from 12 March 2026 to 14 March 2026',
        ].join('\n'),
        { method: 'ocr-image', confidence: 88 },
      ),
    )

    assert.equal(headingRes.name?.value, 'National Level Coding Symposium 2026')
    assert.equal(headingRes.issuedAt?.value, '2026-03-14')
    assert.equal(headingRes.issuedAt?.state, 'needs-review')

    const bothDatesRes = extractCertificationFields(
      makeDoc(
        [
          'Certificate of Completion',
          'for participating in AI Systems Workshop 2026',
          'Held on 10 March 2026',
          'Issued on: 15 March 2026',
        ].join('\n'),
      ),
    )

    assert.equal(bothDatesRes.issuedAt?.value, '2026-03-15')
    assert.equal(bothDatesRes.issuedAt?.state, 'extracted')
  })

  it('Sprint 9.2 — extracts exact verification URLs from clickable PDF hyperlink annotations', () => {
    const res = extractCertificationFields(
      makeDoc('Certificate of Completion\nAwarded to Student', {
        pages: [
          {
            pageNumber: 1,
            text: 'Certificate of Completion\nAwarded to Student',
            method: 'digital',
            links: ['https://www.credly.com/badges/12345-67890-abcdef'],
            durationMs: 4,
          },
        ],
      }),
    )

    assert.equal(res.credentialUrl?.value, 'https://www.credly.com/badges/12345-67890-abcdef')
    assert.equal(res.credentialUrl?.state, 'extracted')
    assert.equal(res.credentialUrl?.source, 'pdf-link')
    assert.equal(res.credentialUrl?.fromRasterOcr, false)
  })

  it('Sprint 9.2 — uses layout-aware line height fallback when text heuristics miss title', () => {
    const res = extractCertificationFields(
      makeDoc('CERTIFICATE\nCloud Engineering Excellence\nAwarded to Student', {
        method: 'ocr-image',
        confidence: 84,
        pages: [
          {
            pageNumber: 1,
            text: 'CERTIFICATE\nCloud Engineering Excellence\nAwarded to Student',
            method: 'ocr',
            confidence: 84,
            durationMs: 120,
            regions: [
              { text: 'CERTIFICATE', x: 100, y: 40, width: 200, height: 24, confidence: 92 },
              { text: 'Cloud Engineering Excellence', x: 80, y: 120, width: 420, height: 48, confidence: 88 },
              { text: 'Awarded to Student', x: 120, y: 240, width: 220, height: 20, confidence: 90 },
            ],
          },
        ],
      }),
    )

    assert.equal(res.name?.value, 'Cloud Engineering Excellence')
    assert.equal(res.name?.state, 'needs-review')
    assert.equal(res.name?.source, 'layout-height')
  })

  it('Sprint 9.2.1 — uses region-level OCR confidence for known issuers and gates unknown PDF links', () => {
    const knownRes = extractCertificationFields(
      makeDoc('AWS Certified Cloud Practitioner\nIssued by: Amazon Web Services\nIssued on: 18/08/2025', {
        method: 'ocr-image',
        confidence: 62, // noisy decorative footer dragged doc mean down
        pages: [
          {
            pageNumber: 1,
            text: 'AWS Certified Cloud Practitioner\nIssued by: Amazon Web Services\nIssued on: 18/08/2025',
            method: 'ocr',
            confidence: 62,
            durationMs: 120,
            regions: [
              { text: 'Amazon Web Services', x: 100, y: 80, width: 260, height: 24, confidence: 94 },
            ],
          },
        ],
      }),
    )
    assert.equal(knownRes.issuer?.value, 'Amazon Web Services')
    assert.equal(knownRes.issuer?.state, 'extracted')

    // Unknown domain containing "verify" must NOT be blindly auto-filled
    const unknownLink = extractCertificationFields(
      makeDoc('Certificate of Completion\nAwarded to Student', {
        pages: [
          {
            pageNumber: 1,
            text: 'Certificate of Completion\nAwarded to Student',
            method: 'digital',
            links: ['https://verify.example-unknown-host.test/abc123'],
            durationMs: 4,
          },
        ],
      }),
    )
    assert.equal(unknownLink.credentialUrl?.state, 'needs-review')
    assert.match(unknownLink.credentialUrl?.warning ?? '', /confirm/i)
  })

  it('Sprint 9.2.2 — preserves distinct QR provenance and flags multiple or conflicting QR codes', () => {
    const qrOnly = extractCertificationFields(
      makeDoc('Certificate of Completion\nAwarded to Student', {
        method: 'ocr-image',
        pages: [
          {
            pageNumber: 1,
            text: 'Certificate of Completion\nAwarded to Student',
            method: 'ocr',
            qrLinks: ['https://www.credly.com/badges/abc-123-XYZ'],
            durationMs: 20,
          },
        ],
      }),
    )
    assert.equal(qrOnly.credentialUrl?.value, 'https://www.credly.com/badges/abc-123-XYZ')
    assert.equal(qrOnly.credentialUrl?.source, 'qr-code')
    assert.equal(qrOnly.credentialUrl?.fromRasterOcr, false)
    assert.equal(qrOnly.credentialUrl?.state, 'extracted')

    const multiQr = extractCertificationFields(
      makeDoc('Certificate of Completion\nAwarded to Student', {
        method: 'ocr-image',
        pages: [
          {
            pageNumber: 1,
            text: 'Certificate of Completion\nAwarded to Student',
            method: 'ocr',
            qrLinks: [
              'https://www.credly.com/badges/first-111',
              'https://coursera.org/verify/second-222',
            ],
            durationMs: 20,
          },
        ],
      }),
    )
    assert.equal(multiQr.credentialUrl?.source, 'qr-code')
    assert.equal(multiQr.credentialUrl?.state, 'needs-review')
    assert.equal(multiQr.credentialUrl?.candidates?.length, 2)

    const conflictQr = extractCertificationFields(
      makeDoc('Verify at: https://coursera.org/verify/PRINTED-999', {
        method: 'ocr-image',
        pages: [
          {
            pageNumber: 1,
            text: 'Verify at: https://coursera.org/verify/PRINTED-999',
            method: 'ocr',
            qrLinks: ['https://coursera.org/verify/DIFFERENT-111'],
            durationMs: 20,
          },
        ],
      }),
    )
    assert.equal(conflictQr.credentialUrl?.source, 'qr-code')
    assert.equal(conflictQr.credentialUrl?.state, 'needs-review')
    assert.match(conflictQr.credentialUrl?.warning ?? '', /differs/i)
  })

  it('Sprint 9.4.1 — extracts short skill-banner title, rejects boilerplate sentences, and derives exact skills', () => {
    const res = extractCertificationFields(
      makeDoc(
        [
          'HackerRank',
          'Certificate of Accomplishment',
          'Python (Basic)',
          'The bearer of this certificate has passed the HackerRank skill certification test',
          'Earned on 11 June 2025',
        ].join('\n'),
        { method: 'ocr-image', confidence: 86 },
      ),
    )

    assert.equal(res.name?.value, 'Python (Basic)')
    assert.equal(res.name?.state, 'extracted')
    assert.equal(res.issuer?.value, 'HackerRank')
    assert.equal(res.issuedAt?.value, '2025-06-11')
    assert.deepEqual(res.skillsEarned?.value, ['Python'])
    assert.equal(res.credentialUrl, undefined)
    assert.equal(res.duration, undefined)
    assert.equal(res.expiresAt, undefined)
  })

  it('Sprint 9.4.1 — distinguishes similar technologies and never invents unrelated skills', () => {
    assert.deepEqual(extractSkillsFromText('Python (Basic)'), ['Python'])
    assert.deepEqual(extractSkillsFromText('Java (Intermediate)'), ['Java'])
    assert.deepEqual(extractSkillsFromText('JavaScript (Basic)'), ['JavaScript'])
    assert.deepEqual(extractSkillsFromText('SQL (Advanced)'), ['SQL'])
    assert.deepEqual(extractSkillsFromText('NoSQL Databases'), ['NoSQL'])
    assert.deepEqual(extractSkillsFromText('C++ Programming'), ['C++'])
    assert.deepEqual(extractSkillsFromText('C# Fundamentals'), ['C#'])
    assert.deepEqual(extractSkillsFromText('Problem Solving (Intermediate)'), ['Problem Solving'])
    assert.deepEqual(extractSkillsFromText('Machine Learning with Python'), ['Python', 'Machine Learning'])
    assert.deepEqual(extractSkillsFromText('Docker and Kubernetes Fundamentals'), ['Docker', 'Kubernetes'])
    assert.deepEqual(extractSkillsFromText('HTML, CSS and JavaScript'), ['JavaScript', 'HTML', 'CSS'])
    assert.deepEqual(extractSkillsFromText('Microsoft Excel Essentials'), ['Microsoft Excel'])
    assert.deepEqual(extractSkillsFromText('Power BI Fundamentals'), ['Power BI'])
  })
})
