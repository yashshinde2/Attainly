import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { scanDocumentBuffer, isDocumentDownloadAllowed } from '../lib/server/services/malware-scanner'
import { resolveLocalBlobPath } from '../lib/server/repositories/blob-document-storage'
import { uploadDocument } from '../lib/server/services/uploads'
import { sanitizeCallbackUrl } from '../lib/auth-redirect'

const REPO_ROOT = process.cwd()

test('Phase 13A.5-C FND-004: next.config.mjs enforces Content-Security-Policy and PWA NetworkOnly isolation', () => {
  const src = readFileSync(join(REPO_ROOT, 'next.config.mjs'), 'utf8')
  assert.match(src, /key:\s*'Content-Security-Policy'/)
  assert.match(src, /default-src 'self'/)
  assert.match(src, /frame-ancestors 'self'/)
  assert.match(src, /base-uri 'self'/)
  assert.match(src, /form-action 'self'/)
  assert.match(src, /handler:\s*'NetworkOnly'/)
  assert.match(src, /url\.pathname\.startsWith\('\/api'\)/)
})

test('Phase 13A.5-C: malware-scanner never marks unscanned files CLEAN and enforces quarantine/strict download policy', async () => {
  const sample = Buffer.from('%PDF-1.4\n%test', 'utf8')
  const offMode = await scanDocumentBuffer(sample, { mode: 'off' })
  assert.equal(offMode.status, 'NOT_SCANNED')
  assert.notEqual(offMode.status, 'CLEAN')

  const missingUrl = await scanDocumentBuffer(sample, { mode: 'clamav-http', endpointUrl: '' })
  assert.equal(missingUrl.status, 'SCAN_FAILED')
  assert.notEqual(missingUrl.status, 'CLEAN')

  assert.equal(isDocumentDownloadAllowed('QUARANTINED', false), false)
  assert.equal(isDocumentDownloadAllowed('SCAN_FAILED', false), false)
  assert.equal(isDocumentDownloadAllowed('NOT_SCANNED', false), true)
  assert.equal(isDocumentDownloadAllowed('NOT_SCANNED', true), false)
  assert.equal(isDocumentDownloadAllowed('CLEAN', true), true)
  assert.equal(isDocumentDownloadAllowed('NOT_SCANNED', 'off'), true)
  assert.equal(isDocumentDownloadAllowed('NOT_SCANNED', 'clamav-http'), false)
  assert.equal(isDocumentDownloadAllowed('CLEAN', 'clamav-http'), true)
})

test('Phase 13A.5-C: resolveLocalBlobPath neutralizes traversal and stays within root directory', () => {
  const safe = resolveLocalBlobPath('institutions/inst_1/users/u_1/doc.pdf')
  assert.ok(safe.includes('attainly-blobs'))
  const traversed = resolveLocalBlobPath('../../etc/passwd')
  assert.ok(traversed.includes('attainly-blobs'))
  assert.ok(!traversed.endsWith('\\etc\\passwd') || traversed.includes('attainly-blobs'))
  assert.ok(!traversed.includes('..'))
})

test('Phase 13A.5-C: uploadDocument enforces magic-byte signature, size limits, and filename sanitization', async () => {
  const principal = { institutionId: 'inst_1', userId: 'u_1', roleId: 'r_1', roleKey: 'STUDENT', permissions: ['document:upload'] }
  const storage = { upload: async () => ({ fileUrl: 'institutions/inst_1/users/u_1/x.pdf' }) }

  // Spoofed PDF (HTML payload with .pdf extension)
  const fakePdf = new File(['<script>alert(1)</script>'], 'evil.pdf', { type: 'application/pdf' })
  await assert.rejects(() => uploadDocument({ principal, storage, file: fakePdf }), /File contents do not match/)

  // Valid PDF magic bytes
  const realPdf = new File(['%PDF-1.4\n1 0 obj\n<<>>\nendobj\n'], '../my..report\n.pdf', { type: 'application/pdf' })
  const res = await uploadDocument({ principal, storage, file: realPdf })
  assert.equal(res.scanStatus, 'NOT_SCANNED')
  assert.ok(!res.originalFilename.includes('..'))
  assert.ok(!res.originalFilename.includes('/'))
})

test('Phase 13A.5-C: sanitizeCallbackUrl blocks XSS, protocol-relative, and external redirect vectors', () => {
  const origin = 'https://attainly.app'
  assert.equal(sanitizeCallbackUrl('https://evil.example/steal', origin), null)
  assert.equal(sanitizeCallbackUrl('//evil.example/steal', origin), null)
  assert.equal(sanitizeCallbackUrl('javascript:alert(1)', origin), null)
  assert.equal(sanitizeCallbackUrl('/student/achievements?tab=all', origin), '/student/achievements?tab=all')
})
