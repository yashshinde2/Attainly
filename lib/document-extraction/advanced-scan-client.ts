import type { DocumentExtractionResult, ExtractionLanguageMode } from './types'

/**
 * True only when the local or remote Advanced Scan service is explicitly enabled
 * via environment configuration. Hidden completely in production when unset.
 */
export function isAdvancedScanEnabled(): boolean {
  return process.env.NEXT_PUBLIC_ADVANCED_SCAN_ENABLED === 'true'
}

export interface AdvancedScanResult {
  ok: boolean
  document?: DocumentExtractionResult
  durationMs?: number
  error?: string
}

/**
 * Shared client helper calling the authenticated server-side `/api/ocr/advanced` proxy.
 * Never exposes service tokens to the browser and never sends requests when disabled.
 */
export async function runAdvancedOcrScan(
  file: File,
  language: ExtractionLanguageMode,
  signal?: AbortSignal,
): Promise<AdvancedScanResult> {
  if (!isAdvancedScanEnabled()) {
    return { ok: false, error: 'Advanced Scan is not enabled.' }
  }

  try {
    const fd = new FormData()
    fd.append('file', file)
    const res = await fetch('/api/ocr/advanced', { method: 'POST', body: fd, signal })
    const json = (await res.json()) as {
      error?: string
      text?: string
      durationMs?: number
      truncated?: boolean
      pages?: Array<{ page_number: number; text: string }>
    }

    if (!res.ok || typeof json.text !== 'string') {
      return {
        ok: false,
        error: json.error || 'Advanced Scan is currently unavailable. Standard browser scan remains active.',
      }
    }

    const pages = (json.pages ?? [{ page_number: 1, text: json.text }]).map((p) => ({
      pageNumber: p.page_number,
      text: p.text,
      method: 'ocr' as const,
      durationMs: json.durationMs ?? 0,
    }))

    return {
      ok: true,
      durationMs: json.durationMs ?? 0,
      document: {
        text: json.text,
        pages,
        method: file.type === 'application/pdf' ? 'ocr-pdf' : 'ocr-image',
        language,
        confidence: 92,
        durationMs: json.durationMs ?? 0,
        warnings: json.truncated ? ['Advanced Scan output reached the length limit; review details carefully.'] : [],
        mimeType: file.type,
        fileName: file.name,
        totalPages: pages.length,
        processedPages: pages.length,
        truncatedPages: Boolean(json.truncated),
      },
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { ok: false, error: 'Advanced Scan cancelled.' }
    }
    return {
      ok: false,
      error: 'Could not reach Advanced Scan. Standard browser scan remains active.',
    }
  }
}
