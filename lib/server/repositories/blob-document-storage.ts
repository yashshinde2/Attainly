import 'server-only'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { put } from '@vercel/blob'
import { resolveBlobReadWriteToken } from '../env'
import type { DocumentStorage } from '../services/uploads'

const EXTENSIONS: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

export function resolveLocalBlobPath(pathname: string): string {
  const rootDir = resolve(join(tmpdir(), 'attainly-blobs'))
  const safeRelative = pathname.replace(/^\/+/, '').replace(/\.\.+/g, '_')
  const resolved = resolve(rootDir, safeRelative)
  if (resolved !== rootDir && !resolved.startsWith(`${rootDir}${sep}`)) {
    throw new Error('Invalid document path.')
  }
  return resolved
}

export class VercelBlobDocumentStorage implements DocumentStorage {
  async upload(input: { institutionId: string; ownerId: string; file: File }): Promise<{ fileUrl: string }> {
    const extension = EXTENSIONS[input.file.type]
    if (!extension) throw new Error('Unsupported document type.')

    const key = `institutions/${input.institutionId}/users/${input.ownerId}/${randomUUID()}.${extension}`
    const token = resolveBlobReadWriteToken()
    if (!token) {
      const isProd = process.env.NODE_ENV === 'production' || process.env.ATTAINLY_ENV === 'production'
      if (isProd) {
        throw new Error('BLOB_READ_WRITE_TOKEN or ATTAINLY_READ_WRITE_TOKEN is required for private document storage in production.')
      }
      const dest = resolveLocalBlobPath(key)
      await mkdir(dirname(dest), { recursive: true })
      const buf = Buffer.from(await input.file.arrayBuffer())
      await writeFile(dest, buf)
      return { fileUrl: key }
    }

    const blob = await put(
      key,
      input.file,
      { access: 'private', contentType: input.file.type, token },
    )

    return { fileUrl: blob.pathname }
  }
}
