import 'server-only'
import { randomUUID } from 'node:crypto'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { del, put } from '@vercel/blob'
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

function isFailClosedLocalTestStorageAllowed(): boolean {
  if (process.env.VERCEL || process.env.ATTAINLY_ENV === 'production') return false
  if (process.env.NODE_ENV !== 'production') return true
  if (process.env.ATTAINLY_TEST_ONLY_LOCAL_BLOB !== 'true') return false
  const appUrl = process.env.NEXTAUTH_URL ?? ''
  const dbUrl = process.env.DATABASE_URL ?? ''
  const isLocalApp = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)/i.test(appUrl)
  const isLocalDb = /(?:@127\.0\.0\.1:|@localhost:)/i.test(dbUrl) && !/supabase\.(?:co|com)/i.test(dbUrl)
  return isLocalApp && isLocalDb
}

export class VercelBlobDocumentStorage implements DocumentStorage {
  async upload(input: { institutionId: string; ownerId: string; file: File }): Promise<{ fileUrl: string }> {
    const extension = EXTENSIONS[input.file.type]
    if (!extension) throw new Error('Unsupported document type.')

    const key = `institutions/${input.institutionId}/users/${input.ownerId}/${randomUUID()}.${extension}`
    const token = resolveBlobReadWriteToken()
    if (!token) {
      if (!isFailClosedLocalTestStorageAllowed()) {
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

  async delete(pathname: string): Promise<void> {
    const token = resolveBlobReadWriteToken()
    if (!token) {
      if (!isFailClosedLocalTestStorageAllowed()) {
        throw new Error('BLOB_READ_WRITE_TOKEN or ATTAINLY_READ_WRITE_TOKEN is required for private document storage in production.')
      }
      const dest = resolveLocalBlobPath(pathname)
      try {
        await unlink(dest)
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err
      }
      return
    }
    try {
      await del(pathname, { token })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (!/not\s*found/i.test(msg)) throw err
    }
  }
}
