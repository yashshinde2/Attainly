import 'server-only'
import { createHash } from 'node:crypto'
import { requirePermission, type AuthenticatedPrincipal } from '../authorization'
import { ClientError } from '../api-error'
import { resolveScanMode, scanDocumentBuffer, type DocumentScanStatus } from './malware-scanner'

const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024
const ALLOWED_TYPES: Record<string, string[]> = {
  'application/pdf': ['.pdf'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
}

export interface DocumentStorage {
  upload(input: { institutionId: string; ownerId: string; file: File }): Promise<{ fileUrl: string }>
}

export async function uploadDocument(input: {
  principal: AuthenticatedPrincipal
  storage: DocumentStorage
  file: File
}): Promise<{
  fileUrl: string
  originalFilename: string
  mimeType: string
  sizeBytes: number
  sha256: string
  scanStatus: DocumentScanStatus
  scannedAt: Date | null
}> {
  requirePermission(input.principal, 'document:upload')
  const scanMode = resolveScanMode()

  if (input.file.size < 1 || input.file.size > MAX_DOCUMENT_BYTES) {
    throw new ClientError('Document must be between 1 byte and 10 MB.')
  }
  const allowedExts = ALLOWED_TYPES[input.file.type]
  if (!allowedExts) {
    throw new ClientError('Only PDF, JPEG, PNG, and WebP documents are accepted.')
  }

  const lowerName = input.file.name.toLowerCase()
  if (!allowedExts.some((ext) => lowerName.endsWith(ext))) {
    throw new ClientError('File extension does not match the declared document type.')
  }

  const buffer = Buffer.from(await input.file.arrayBuffer())
  const signature = new Uint8Array(buffer.subarray(0, 12))
  const validSignature = input.file.type === 'application/pdf'
    ? signature[0] === 0x25 && signature[1] === 0x50 && signature[2] === 0x44 && signature[3] === 0x46
    : input.file.type === 'image/png'
      ? signature[0] === 0x89 && signature[1] === 0x50 && signature[2] === 0x4e && signature[3] === 0x47
      : input.file.type === 'image/webp'
        ? signature.length >= 12 &&
          signature[0] === 0x52 && signature[1] === 0x49 && signature[2] === 0x46 && signature[3] === 0x46 &&
          signature[8] === 0x57 && signature[9] === 0x45 && signature[10] === 0x42 && signature[11] === 0x50
        : signature[0] === 0xff && signature[1] === 0xd8 && signature[2] === 0xff
  if (!validSignature) throw new ClientError('File contents do not match the declared document type.')

  const scan = await scanDocumentBuffer(buffer, { mode: scanMode })
  if (scan.status === 'QUARANTINED') {
    throw new ClientError('Document failed security scan and was quarantined.', 422)
  }
  if (scanMode === 'clamav-http' && scan.status !== 'CLEAN') {
    throw new ClientError(`Document upload blocked: security scan status is ${scan.status}.`, 422)
  }

  const sha256 = createHash('sha256').update(buffer).digest('hex')

  const uploaded = await input.storage.upload({
    institutionId: input.principal.institutionId,
    ownerId: input.principal.userId,
    file: input.file,
  })

  const safeFilename = input.file.name
    .replace(/[\x00-\x1f\x7f/\\]+/g, '_')
    .replace(/\.{2,}/g, '.')
    .slice(0, 180) || 'document'

  return {
    fileUrl: uploaded.fileUrl,
    originalFilename: safeFilename,
    mimeType: input.file.type,
    sizeBytes: input.file.size,
    sha256,
    scanStatus: scan.status,
    scannedAt: scan.status === 'CLEAN' ? new Date() : null,
  }
}
