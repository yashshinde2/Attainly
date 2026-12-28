'use client'

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { useSession } from 'next-auth/react'
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  FileUp,
  FolderSearch,
  Loader2,
  RefreshCw,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { DocumentPreviewLink, studentLabelClass } from '@/components/student/shared-ui'
import { ProgressBar } from '@/components/shared/attainly-ui'

interface RecentDocumentItem {
  id: string
  pathname: string
  originalFilename: string
  mimeType: string
  sizeBytes: number
  version: number
  createdAt: string
}

interface DuplicateMatch {
  id: string
  pathname: string
  originalFilename: string
  version: number
}

const MAX_BYTES = 10 * 1024 * 1024
const ALLOWED_MIMES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp'])

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

async function computeFileSha256(file: File): Promise<string | null> {
  try {
    if (!globalThis.crypto?.subtle) return null
    const buf = await file.arrayBuffer()
    const hashBuf = await globalThis.crypto.subtle.digest('SHA-256', buf)
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  } catch {
    return null
  }
}

function validateFileClient(file: File): string | null {
  if (file.size < 1 || file.size > MAX_BYTES) {
    return 'File must be between 1 byte and 10 MB.'
  }
  if (!ALLOWED_MIMES.has(file.type)) {
    return 'Only PDF, PNG, JPG/JPEG, and WebP files are supported.'
  }
  return null
}

export type EvidenceUploadStatus =
  | 'IDLE'
  | 'UPLOADING'
  | 'DUPLICATE_REVIEW'
  | 'UPLOADED'
  | 'FAILED'
  | 'CANCELLED'

export interface EvidenceUploadSnapshot {
  status: EvidenceUploadStatus
  fileUrl: string
  fileName?: string
  fileSize?: number
  mimeType?: string
  progress: number
  error: string
  duplicateMatch: { id: string; pathname: string; originalFilename: string; version: number } | null
}

export interface SmartUploadActionHandle {
  retry: () => void
  cancel: () => void
  clear: () => void
  openPicker: () => void
  openFileChooser: () => void
}

function uploadWithXhr(
  file: File,
  allowDuplicate: boolean,
  onProgress: (pct: number) => void,
  xhrRef: { current: XMLHttpRequest | null },
): Promise<{
  fileUrl?: string
  duplicateDetected?: boolean
  existingDocument?: { fileUrl: string; id: string; originalFilename: string; version: number }
}> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhrRef.current = xhr
    xhr.open('POST', '/api/documents')
    xhr.timeout = 45_000

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.min(95, Math.round((event.loaded / event.total) * 100)))
      }
    }

    xhr.onload = () => {
      xhrRef.current = null
      try {
        const data = JSON.parse(xhr.responseText || '{}')
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress(100)
          resolve(data)
        } else {
          reject(new Error(data.error || `Upload failed (${xhr.status})`))
        }
      } catch {
        reject(new Error('Unexpected server response during upload.'))
      }
    }

    xhr.onerror = () => {
      xhrRef.current = null
      reject(new Error('Network error during upload. Check your connection and retry.'))
    }

    xhr.ontimeout = () => {
      xhrRef.current = null
      reject(new Error('Upload timed out after 45 seconds. Check your connection and retry.'))
    }

    xhr.onabort = () => {
      xhrRef.current = null
      reject(new Error('UPLOAD_CANCELLED'))
    }

    const fd = new FormData()
    fd.append('file', file)
    if (allowDuplicate) fd.append('allowDuplicate', 'true')
    xhr.send(fd)
  })
}

export function DocumentHistoryPickerModal({
  open,
  onClose,
  onSelect,
}: {
  open: boolean
  onClose: () => void
  onSelect: (doc: RecentDocumentItem) => void
}) {
  const [query, setQuery] = useState('')
  const [mime, setMime] = useState<'ALL' | 'PDF' | 'IMAGE'>('ALL')
  const [items, setItems] = useState<RecentDocumentItem[]>([])
  const [loading, setLoading] = useState(false)

  const loadDocs = useCallback(async (searchText: string, mimeFilter: 'ALL' | 'PDF' | 'IMAGE') => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (searchText.trim()) params.set('q', searchText.trim())
      if (mimeFilter !== 'ALL') params.set('mime', mimeFilter)
      const res = await fetch(`/api/documents/mine?${params.toString()}`)
      if (res.ok) {
        const data = (await res.json()) as { items: RecentDocumentItem[] }
        setItems(data.items ?? [])
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    const timer = setTimeout(() => {
      loadDocs(query, mime)
    }, 180)
    return () => clearTimeout(timer)
  }, [open, query, mime, loadDocs])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/30 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Reuse Existing Document"
    >
      <div className="flex max-h-[85vh] w-full max-w-xl flex-col rounded-2xl border border-border bg-card shadow-2xl">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Reuse from My Document Library</h3>
            <p className="text-xs text-muted-foreground">
              Select an existing authorized PDF or image instead of uploading a duplicate copy.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close document picker"
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-3">
          <div className="relative flex-1 min-w-[180px]">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search your recent files…"
              className="w-full rounded-lg border border-input bg-background py-1.5 pl-8 pr-3 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
          <div className="flex gap-1">
            {(['ALL', 'PDF', 'IMAGE'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setMime(k)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                  mime === k ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'
                }`}
              >
                {k}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {loading ? (
            <div className="flex items-center justify-center py-8 text-xs text-muted-foreground">
              <Loader2 size={15} className="mr-2 animate-spin" /> Loading your documents…
            </div>
          ) : items.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">
              No matching documents found in your library.
            </p>
          ) : (
            <ul className="space-y-2">
              {items.map((doc) => (
                <li
                  key={doc.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background p-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-foreground">
                      {doc.originalFilename}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {formatBytes(doc.sizeBytes)} · v{doc.version} ·{' '}
                      {new Date(doc.createdAt).toLocaleDateString('en-GB', { timeZone: 'UTC' })}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <DocumentPreviewLink fileUrl={doc.pathname} label="Preview" />
                    <button
                      type="button"
                      onClick={() => {
                        onSelect(doc)
                        onClose()
                      }}
                      className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90"
                    >
                      Attach
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}

export function SmartSingleDocumentField({
  id,
  name,
  label = 'Supporting Document (PDF / PNG / JPG / WebP)',
  defaultValue = '',
  buttonLabel,
  hideChrome = false,
  actionRef,
  onFileSelected,
  onFileCleared,
  onStatusChange,
  onExistingDocumentSelected,
}: {
  id: string
  name: string
  label?: string
  defaultValue?: string
  buttonLabel?: string
  /** When true, hides default upload bar/messages so parent can render a unified document card. */
  hideChrome?: boolean
  actionRef?: { current: SmartUploadActionHandle | null }
  onFileSelected?: (file: File) => void
  onFileCleared?: () => void
  onStatusChange?: (snapshot: EvidenceUploadSnapshot) => void
  onExistingDocumentSelected?: (doc: RecentDocumentItem) => void
}) {
  const [fileUrl, setFileUrl] = useState(defaultValue)
  const [uploadStatus, setUploadStatus] = useState<EvidenceUploadStatus>(defaultValue ? 'UPLOADED' : 'IDLE')
  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [dragActive, setDragActive] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const [duplicateMatch, setDuplicateMatch] = useState<DuplicateMatch | null>(null)
  const xhrRef = useRef<XMLHttpRequest | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const uploadGenRef = useRef(0)

  const emitSnapshot = useCallback(
    (next: Partial<EvidenceUploadSnapshot> & { status: EvidenceUploadStatus }) => {
      setUploadStatus(next.status)
      onStatusChange?.({
        status: next.status,
        fileUrl: next.fileUrl ?? fileUrl,
        fileName: next.fileName ?? pendingFile?.name,
        fileSize: next.fileSize ?? pendingFile?.size,
        mimeType: next.mimeType ?? pendingFile?.type,
        progress: next.progress ?? progress,
        error: next.error ?? error,
        duplicateMatch: next.duplicateMatch !== undefined ? next.duplicateMatch : duplicateMatch,
      })
    },
    [onStatusChange, fileUrl, pendingFile, progress, error, duplicateMatch],
  )

  const clearSelection = useCallback(() => {
    uploadGenRef.current += 1
    xhrRef.current?.abort()
    xhrRef.current = null
    setFileUrl('')
    setUploading(false)
    setProgress(0)
    setError('')
    setPendingFile(null)
    setDuplicateMatch(null)
    emitSnapshot({ status: 'IDLE', fileUrl: '', fileName: undefined, fileSize: undefined, mimeType: undefined, progress: 0, error: '', duplicateMatch: null })
    onFileCleared?.()
  }, [emitSnapshot, onFileCleared])

  const processFile = useCallback(
    async (file: File, opts?: { allowDuplicate?: boolean; isRetry?: boolean }) => {
      const allowDuplicate = opts?.allowDuplicate === true
      const isRetry = opts?.isRetry === true
      const clientErr = validateFileClient(file)
      if (clientErr) {
        setError(clientErr)
        emitSnapshot({ status: 'FAILED', fileUrl: '', fileName: file.name, fileSize: file.size, mimeType: file.type, progress: 0, error: clientErr, duplicateMatch: null })
        return
      }

      const gen = ++uploadGenRef.current
      if (xhrRef.current) {
        xhrRef.current.abort()
        xhrRef.current = null
      }

      setPendingFile(file)
      setFileUrl('')
      setError('')
      setDuplicateMatch(null)
      if (!allowDuplicate && !isRetry) {
        onFileSelected?.(file)
      }
      setUploading(true)
      setProgress(8)
      emitSnapshot({ status: 'UPLOADING', fileUrl: '', fileName: file.name, fileSize: file.size, mimeType: file.type, progress: 8, error: '', duplicateMatch: null })

      try {
        if (!allowDuplicate) {
          const sha256 = await computeFileSha256(file)
          if (uploadGenRef.current !== gen) return
          if (sha256) {
            const chk = await fetch('/api/documents/check-checksum', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ sha256 }),
            })
            if (uploadGenRef.current !== gen) return
            if (chk.ok) {
              const { match } = (await chk.json()) as { match: DuplicateMatch | null }
              if (match) {
                setDuplicateMatch(match)
                setUploading(false)
                setProgress(0)
                emitSnapshot({ status: 'DUPLICATE_REVIEW', fileUrl: '', fileName: file.name, fileSize: file.size, mimeType: file.type, progress: 0, error: '', duplicateMatch: match })
                return
              }
            }
          }
        }

        const res = await uploadWithXhr(
          file,
          allowDuplicate,
          (pct) => {
            if (uploadGenRef.current !== gen) return
            setProgress(pct)
          },
          xhrRef,
        )
        if (uploadGenRef.current !== gen) return

        if (res.duplicateDetected && res.existingDocument) {
          const match: DuplicateMatch = {
            id: res.existingDocument.id,
            pathname: res.existingDocument.fileUrl,
            originalFilename: res.existingDocument.originalFilename,
            version: res.existingDocument.version,
          }
          setDuplicateMatch(match)
          setProgress(0)
          emitSnapshot({ status: 'DUPLICATE_REVIEW', fileUrl: '', fileName: file.name, fileSize: file.size, mimeType: file.type, progress: 0, error: '', duplicateMatch: match })
          return
        }
        if (res.fileUrl) {
          setFileUrl(res.fileUrl)
          emitSnapshot({ status: 'UPLOADED', fileUrl: res.fileUrl, fileName: file.name, fileSize: file.size, mimeType: file.type, progress: 100, error: '', duplicateMatch: null })
        } else {
          const fallbackErr = 'Upload completed without returning a file reference. Please retry.'
          setError(fallbackErr)
          setProgress(0)
          emitSnapshot({ status: 'FAILED', fileUrl: '', fileName: file.name, fileSize: file.size, mimeType: file.type, progress: 0, error: fallbackErr, duplicateMatch: null })
        }
      } catch (err) {
        if (uploadGenRef.current !== gen) return
        const msg = err instanceof Error ? err.message : 'Upload failed'
        if (msg === 'UPLOAD_CANCELLED') {
          setError('Upload cancelled.')
          emitSnapshot({ status: 'CANCELLED', fileUrl: '', fileName: file.name, fileSize: file.size, mimeType: file.type, progress: 0, error: 'Upload cancelled.', duplicateMatch: null })
        } else {
          setError(msg)
          emitSnapshot({ status: 'FAILED', fileUrl: '', fileName: file.name, fileSize: file.size, mimeType: file.type, progress: 0, error: msg, duplicateMatch: null })
        }
        setProgress(0)
      } finally {
        if (uploadGenRef.current === gen) {
          setUploading(false)
        }
      }
    },
    [emitSnapshot, onFileSelected],
  )

  useEffect(() => {
    if (!actionRef) return
    actionRef.current = {
      retry: () => {
        if (pendingFile) void processFile(pendingFile, { isRetry: true })
      },
      cancel: () => {
        xhrRef.current?.abort()
      },
      clear: clearSelection,
      openPicker: () => setPickerOpen(true),
      openFileChooser: () => fileInputRef.current?.click(),
    }
    return () => {
      actionRef.current = null
    }
  }, [actionRef, pendingFile, processFile, clearSelection])

  // Keep hidden input synced with defaultValue when parent clears form after save
  useEffect(() => {
    if (!defaultValue && uploadStatus === 'UPLOADED' && !pendingFile && !fileUrl) {
      setUploadStatus('IDLE')
    }
  }, [defaultValue, uploadStatus, pendingFile, fileUrl])

  return (
    <div className="space-y-2">
      {!hideChrome && (
        <label htmlFor={id} className={studentLabelClass}>
          {label}
        </label>
      )}
      <input type="hidden" name={name} value={fileUrl} />

      <div
        onDragOver={(e) => {
          e.preventDefault()
          setDragActive(true)
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragActive(false)
          if (uploading) return
          const f = e.dataTransfer.files?.[0]
          if (f) void processFile(f)
        }}
        className={
          hideChrome
            ? 'sr-only'
            : `rounded-xl border border-dashed p-3 transition focus-within:ring-2 focus-within:ring-ring ${
                dragActive ? 'border-primary bg-primary/5' : 'border-border bg-background/60'
              }`
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <label
            htmlFor={id}
            className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-input bg-background px-3 py-1.5 text-xs font-medium text-foreground transition hover:bg-muted focus-within:ring-2 focus-within:ring-ring"
          >
            {uploading ? <Loader2 size={14} className="animate-spin" /> : <FileUp size={14} />}
            {uploading ? 'Uploading…' : fileUrl ? 'Replace file' : (buttonLabel ?? 'Drop or choose PDF / Image')}
          </label>
          <input
            ref={fileInputRef}
            id={id}
            type="file"
            disabled={uploading}
            accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void processFile(f)
              e.target.value = ''
            }}
            className="sr-only"
          />

          <button
            type="button"
            disabled={uploading}
            onClick={() => setPickerOpen(true)}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-border bg-muted/50 px-3 py-1.5 text-xs font-medium text-foreground transition hover:bg-muted"
          >
            <FolderSearch size={14} /> Reuse existing
          </button>

          {fileUrl && <DocumentPreviewLink fileUrl={fileUrl} label="Preview file" />}
          {fileUrl && (
            <button
              type="button"
              onClick={clearSelection}
              className="text-xs font-medium text-muted-foreground hover:text-destructive"
            >
              Remove
            </button>
          )}
        </div>
      </div>

      {!hideChrome && uploading && (
        <div className="flex items-center gap-3">
          <div className="flex-1 max-w-xs">
            <ProgressBar value={progress} label={`Uploading (${progress}%)…`} />
          </div>
          <button
            type="button"
            onClick={() => xhrRef.current?.abort()}
            className="rounded-lg border border-border px-2.5 py-1 text-xs font-medium text-muted-foreground hover:text-destructive"
          >
            Cancel
          </button>
        </div>
      )}

      {duplicateMatch && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs">
          <span className="text-amber-800 dark:text-amber-200">
            Identical file already in your library: <strong>{duplicateMatch.originalFilename}</strong> (v{duplicateMatch.version}).
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setFileUrl(duplicateMatch.pathname)
                setDuplicateMatch(null)
                emitSnapshot({
                  status: 'UPLOADED',
                  fileUrl: duplicateMatch.pathname,
                  fileName: duplicateMatch.originalFilename,
                  progress: 100,
                  error: '',
                  duplicateMatch: null,
                })
              }}
              className="rounded-lg bg-primary px-2.5 py-1 font-semibold text-primary-foreground"
            >
              Reuse Existing
            </button>
            {pendingFile && (
              <button
                type="button"
                onClick={() => void processFile(pendingFile, { allowDuplicate: true })}
                className="rounded-lg border border-border bg-background px-2.5 py-1 font-medium"
              >
                Upload New Copy
              </button>
            )}
          </div>
        </div>
      )}

      {!hideChrome && error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-xs font-medium text-[var(--status-rejected)]">
          <span>{error}</span>
          {pendingFile && !uploading && (
            <button
              type="button"
              onClick={() => void processFile(pendingFile, { isRetry: true })}
              className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-foreground hover:bg-muted"
            >
              <RefreshCw size={11} /> Retry
            </button>
          )}
        </div>
      )}

      <DocumentHistoryPickerModal
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onSelect={(doc) => {
          setFileUrl(doc.pathname)
          setPendingFile(null)
          setDuplicateMatch(null)
          setError('')
          emitSnapshot({
            status: 'UPLOADED',
            fileUrl: doc.pathname,
            fileName: doc.originalFilename,
            fileSize: doc.sizeBytes,
            mimeType: doc.mimeType,
            progress: 100,
            error: '',
            duplicateMatch: null,
          })
          onExistingDocumentSelected?.(doc)
        }}
      />
    </div>
  )
}

export function SmartMultiDocumentField({
  id,
  name = 'documentUrls',
  label = 'Supporting Documents (multiple allowed)',
  defaultUrls = [],
}: {
  id: string
  name?: string
  label?: string
  defaultUrls?: string[]
}) {
  const [urls, setUrls] = useState<string[]>(defaultUrls)
  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [dragActive, setDragActive] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const xhrRef = useRef<XMLHttpRequest | null>(null)

  const processFiles = async (files: File[]) => {
    if (files.length === 0) return
    setUploading(true)
    setError('')
    setProgress(10)
    try {
      const added: string[] = []
      for (const file of files) {
        const clientErr = validateFileClient(file)
        if (clientErr) throw new Error(`${file.name}: ${clientErr}`)

        const sha256 = await computeFileSha256(file)
        if (sha256) {
          const chk = await fetch('/api/documents/check-checksum', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sha256 }),
          })
          if (chk.ok) {
            const { match } = (await chk.json()) as { match: DuplicateMatch | null }
            if (match) {
              if (!urls.includes(match.pathname) && !added.includes(match.pathname)) {
                added.push(match.pathname)
              }
              continue
            }
          }
        }

        const res = await uploadWithXhr(file, false, setProgress, xhrRef)
        const resolvedUrl = res.fileUrl ?? res.existingDocument?.fileUrl
        if (resolvedUrl && !urls.includes(resolvedUrl) && !added.includes(resolvedUrl)) {
          added.push(resolvedUrl)
        }
      }
      if (added.length > 0) setUrls((prev) => [...prev, ...added])
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed'
      setError(msg === 'UPLOAD_CANCELLED' ? 'Upload cancelled.' : msg)
      setProgress(0)
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="space-y-2">
      <label htmlFor={id} className={studentLabelClass}>
        {label}
      </label>
      <input type="hidden" name={name} value={JSON.stringify(urls)} />

      <div
        onDragOver={(e) => {
          e.preventDefault()
          setDragActive(true)
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragActive(false)
          if (uploading) return
          void processFiles(Array.from(e.dataTransfer.files ?? []))
        }}
        className={`rounded-xl border border-dashed p-3 transition focus-within:ring-2 focus-within:ring-ring ${
          dragActive ? 'border-primary bg-primary/5' : 'border-border bg-background/60'
        }`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <label
            htmlFor={id}
            className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-input bg-background px-3 py-1.5 text-xs font-medium text-foreground transition hover:bg-muted"
          >
            {uploading ? <Loader2 size={14} className="animate-spin" /> : <FileUp size={14} />}
            {uploading ? 'Uploading…' : 'Drop or attach PDF / Images'}
          </label>
          <input
            id={id}
            type="file"
            disabled={uploading}
            multiple
            accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
            onChange={(e) => {
              void processFiles(Array.from(e.target.files ?? []))
              e.target.value = ''
            }}
            className="sr-only"
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => setPickerOpen(true)}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-border bg-muted/50 px-3 py-1.5 text-xs font-medium text-foreground transition hover:bg-muted"
          >
            <FolderSearch size={14} /> Reuse existing
          </button>
        </div>
      </div>

      {uploading && (
        <div className="flex items-center gap-3">
          <div className="flex-1 max-w-xs">
            <ProgressBar value={progress} label={`Uploading (${progress}%)…`} />
          </div>
          <button
            type="button"
            onClick={() => xhrRef.current?.abort()}
            className="rounded-lg border border-border px-2.5 py-1 text-xs font-medium text-muted-foreground hover:text-destructive"
          >
            Cancel
          </button>
        </div>
      )}

      {urls.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {urls.map((u, idx) => (
            <span
              key={u}
              className="inline-flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-2.5 py-1 text-xs"
            >
              <DocumentPreviewLink fileUrl={u} label={`Document ${idx + 1}`} />
              <button
                type="button"
                aria-label={`Remove document ${idx + 1}`}
                onClick={() => setUrls((prev) => prev.filter((item) => item !== u))}
                className="text-muted-foreground hover:text-destructive"
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs font-medium text-[var(--status-rejected)]">
          {error}
        </p>
      )}

      <DocumentHistoryPickerModal
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onSelect={(doc) => {
          setUrls((prev) => (prev.includes(doc.pathname) ? prev : [...prev, doc.pathname]))
        }}
      />
    </div>
  )
}

const DRAFT_PREFIX = 'attainly-draft:'
const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000
const SENSITIVE_FIELD_RE = /password|token|secret|aadhaar|pan|ssn|cvv|pin/i

export function clearAllAttainlyDrafts(): void {
  try {
    const keysToDelete: string[] = []
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i)
      if (k && k.startsWith(DRAFT_PREFIX)) keysToDelete.push(k)
    }
    for (const k of keysToDelete) {
      localStorage.removeItem(k)
    }
  } catch {
    // Ignore storage restrictions
  }
}

export function FormDraftBanner({
  draftKey,
  recordId,
  institutionId,
  userId,
  formRef,
  clearWhenSuccess,
}: {
  draftKey: string
  recordId?: string
  institutionId?: string
  userId?: string
  formRef: RefObject<HTMLFormElement | null>
  clearWhenSuccess?: boolean
}) {
  const session = useSession()?.data
  const resolvedInstId = institutionId ?? (session?.user as { institutionId?: string } | undefined)?.institutionId ?? 'anon-inst'
  const resolvedUserId = userId ?? session?.user?.id ?? 'anon-user'
  const isAuthenticatedScope = resolvedInstId !== 'anon-inst' && resolvedUserId !== 'anon-user'
  const storageKey = `${DRAFT_PREFIX}${resolvedInstId}:${resolvedUserId}:${draftKey}${recordId ? `:${recordId}` : ''}`
  const [hasSavedDraft, setHasSavedDraft] = useState(false)
  const [statusMsg, setStatusMsg] = useState('')

  useEffect(() => {
    if (!isAuthenticatedScope) {
      setHasSavedDraft(false)
      return
    }
    try {
      const raw = localStorage.getItem(storageKey)
      if (!raw) {
        setHasSavedDraft(false)
        return
      }
      const parsed = JSON.parse(raw) as { savedAt?: number }
      if (!parsed.savedAt || Date.now() - parsed.savedAt > DRAFT_TTL_MS) {
        localStorage.removeItem(storageKey)
        setHasSavedDraft(false)
        return
      }
      setHasSavedDraft(true)
    } catch {
      setHasSavedDraft(false)
    }
  }, [storageKey, isAuthenticatedScope])

  useEffect(() => {
    if (!clearWhenSuccess) return
    try {
      localStorage.removeItem(storageKey)
      setHasSavedDraft(false)
    } catch {
      // Ignore
    }
  }, [clearWhenSuccess, storageKey])

  const saveDraft = () => {
    if (!isAuthenticatedScope) return
    const form = formRef.current
    if (!form) return
    const data: Record<string, string> = {}
    const fd = new FormData(form)
    fd.forEach((val, key) => {
      if (typeof val === 'string' && !SENSITIVE_FIELD_RE.test(key)) {
        data[key] = val
      }
    })
    try {
      localStorage.setItem(storageKey, JSON.stringify({ savedAt: Date.now(), data }))
      setHasSavedDraft(true)
      setStatusMsg('Draft saved locally (isolated to your account, 7-day expiry).')
      setTimeout(() => setStatusMsg(''), 2500)
    } catch {
      // Ignore
    }
  }

  const restoreDraft = () => {
    if (!isAuthenticatedScope) return
    const form = formRef.current
    if (!form) return
    try {
      const raw = localStorage.getItem(storageKey)
      if (!raw) return
      const parsed = JSON.parse(raw) as { savedAt?: number; data: Record<string, string> }
      if (!parsed.savedAt || Date.now() - parsed.savedAt > DRAFT_TTL_MS) {
        localStorage.removeItem(storageKey)
        setHasSavedDraft(false)
        setStatusMsg('Saved draft expired.')
        return
      }
      for (const [k, v] of Object.entries(parsed.data ?? {})) {
        if (SENSITIVE_FIELD_RE.test(k)) continue
        const el = form.elements.namedItem(k)
        if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
          if (el.type !== 'file' && el.type !== 'hidden') {
            el.value = v
          }
        }
      }
      setStatusMsg('Draft restored.')
      setTimeout(() => setStatusMsg(''), 2500)
    } catch {
      // Ignore
    }
  }

  const discardDraft = () => {
    try {
      localStorage.removeItem(storageKey)
      setHasSavedDraft(false)
      setStatusMsg('Draft discarded.')
      setTimeout(() => setStatusMsg(''), 2500)
    } catch {
      // Ignore
    }
  }

  return (
    <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/70 px-3 py-2 text-xs">
      <div className="flex items-center gap-2 text-muted-foreground">
        <FileText size={13} />
        <span>{statusMsg || (hasSavedDraft ? 'Saved draft available for this form.' : 'Save progress as a local draft anytime.')}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={saveDraft}
          className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1 font-medium text-foreground hover:bg-muted"
        >
          <Save size={12} /> Save draft
        </button>
        {hasSavedDraft && (
          <>
            <button
              type="button"
              onClick={restoreDraft}
              className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2.5 py-1 font-semibold text-primary hover:bg-primary/20"
            >
              <CheckCircle2 size={12} /> Restore
            </button>
            <button
              type="button"
              onClick={discardDraft}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-muted-foreground hover:text-destructive"
            >
              <Trash2 size={12} /> Discard
            </button>
          </>
        )}
      </div>
    </div>
  )
}

export function DuplicateRecordSuggestionBanner({
  type,
  title,
  doi,
}: {
  type: 'ACHIEVEMENT' | 'CERTIFICATION' | 'PUBLICATION'
  title: string
  doi?: string
}) {
  const [matches, setMatches] = useState<Array<{ id: string; title: string; subtitle: string; status: string }>>([])

  useEffect(() => {
    const qTitle = title.trim()
    const qDoi = doi?.trim() ?? ''
    if (qTitle.length < 4 && qDoi.length < 4) {
      setMatches([])
      return
    }
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ type })
        if (qTitle) params.set('title', qTitle)
        if (qDoi) params.set('doi', qDoi)
        const res = await fetch(`/api/records/duplicate-check?${params.toString()}`)
        if (res.ok) {
          const data = (await res.json()) as {
            suggestions: Array<{ id: string; title: string; subtitle: string; status: string }>
          }
          setMatches(data.suggestions ?? [])
        }
      } catch {
        // Ignore
      }
    }, 350)
    return () => clearTimeout(timer)
  }, [type, title, doi])

  if (matches.length === 0) return null

  return (
    <div className="sm:col-span-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs">
      <div className="flex items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-200">
        <AlertTriangle size={14} />
        <span>Possible duplicate record(s) found — review before submitting:</span>
      </div>
      <ul className="mt-1.5 space-y-1 text-amber-900/90 dark:text-amber-100/90">
        {matches.map((m) => (
          <li key={m.id}>
            • <strong>{m.title}</strong> ({m.subtitle}) — <span className="font-mono text-[11px]">{m.status}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
