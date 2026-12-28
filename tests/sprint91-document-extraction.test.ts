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
})
