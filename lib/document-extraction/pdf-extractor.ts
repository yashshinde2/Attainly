import {
  DEFAULT_EXTRACTION_LIMITS,
  ExtractionCancelledError,
  ExtractionValidationError,
  type ExtractedPage,
  type ExtractionLanguageMode,
  type ExtractionLimits,
  type ExtractionProgressEvent,
  type OcrEngine,
} from './types'
import { normalizeExtractedText } from './ocr-engine'
import { computeBoundedImageDimensions, enhanceCanvasContrast, releaseCanvas } from './image-processor'
import { detectQrVerificationUrls } from './qr-extractor'

export const SELF_HOSTED_PDF_WORKER_SRC = '/ocr/v1/pdf.worker.min.mjs'

interface PdfTextItem {
  str?: string
  transform?: number[]
  hasEOL?: boolean
}

function reconstructLinesFromItems(items: PdfTextItem[]): string {
  const rows: Array<{ y: number; items: Array<{ x: number; text: string }> }> = []

  for (const item of items) {
    const str = (item.str ?? '').trim()
    if (!str) continue
    const x = Array.isArray(item.transform) ? Number(item.transform[4] ?? 0) : 0
    const y = Array.isArray(item.transform) ? Number(item.transform[5] ?? 0) : 0

    let targetRow = rows.find((r) => Math.abs(r.y - y) <= 4)
    if (!targetRow) {
      targetRow = { y, items: [] }
      rows.push(targetRow)
    }
    targetRow.items.push({ x, text: str })
  }

  rows.sort((a, b) => b.y - a.y)
  return normalizeExtractedText(
    rows
      .map((row) =>
        row.items
          .sort((a, b) => a.x - b.x)
          .map((it) => it.text)
          .join(' '),
      )
      .join('\n'),
  )
}

export function isEmbeddedTextUsable(text: string, minChars = DEFAULT_EXTRACTION_LIMITS.minDigitalTextChars): boolean {
  const compact = text.replace(/\s+/g, '')
  if (compact.length < minChars) return false
  // Ensure there is real alphanumeric or Devanagari content rather than garbage glyphs
  const meaningful = compact.match(/[A-Za-z0-9\u0900-\u097F]/g) ?? []
  return meaningful.length >= Math.min(minChars, Math.ceil(compact.length * 0.55))
}

/**
 * Real-world graphic/Canva PDFs sometimes embed only a short footer or URL (e.g. 80–180 chars)
 * while baking the certificate title/issuer/date into an image. When embedded text is sparse,
 * run OCR as a supplement and merge unique lines so exact embedded URLs/IDs are preserved.
 */
function shouldSupplementWithOcr(digitalText: string): boolean {
  const trimmed = digitalText.trim()
  if (trimmed.length < 220) {
    const hasCoreStructure =
      /\b20\d{2}\b/.test(trimmed) &&
      /\b(certif|complet|participat|workshop|course|program|award|present|issued)\b/i.test(trimmed)
    return !hasCoreStructure
  }
  return false
}

export interface PdfExtractionOutput {
  pages: ExtractedPage[]
  totalPages: number
  processedPages: number
  truncatedPages: boolean
  method: 'digital-pdf' | 'ocr-pdf' | 'mixed-pdf'
  warnings: string[]
}

export async function extractPdfDocument(input: {
  file: File
  language: ExtractionLanguageMode
  getOcrEngine: () => Promise<OcrEngine>
  limits?: ExtractionLimits
  signal?: AbortSignal
  enhanceScan?: boolean
  onProgress?: (event: ExtractionProgressEvent) => void
}): Promise<PdfExtractionOutput> {
  const limits = input.limits ?? DEFAULT_EXTRACTION_LIMITS
  const warnings: string[] = []

  if (input.signal?.aborted) throw new ExtractionCancelledError()

  input.onProgress?.({ stage: 'reading-pdf', message: 'Reading PDF structure…' })

  const pdfjs = await import('pdfjs-dist')
  if (pdfjs.GlobalWorkerOptions && !pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = SELF_HOSTED_PDF_WORKER_SRC
  }

  const buffer = new Uint8Array(await input.file.arrayBuffer())
  if (input.signal?.aborted) throw new ExtractionCancelledError()

  let task: ReturnType<typeof pdfjs.getDocument> | null = null
  let doc: Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>
  try {
    task = pdfjs.getDocument({
      data: buffer,
      useSystemFonts: true,
    })
    doc = await task.promise
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/password/i.test(msg)) {
      throw new ExtractionValidationError(
        'This PDF is password-protected. Please upload an unlocked certificate or enter details manually.',
      )
    }
    throw new ExtractionValidationError(
      'Unable to read this PDF file. It may be corrupted or unsupported. You can still enter details manually.',
    )
  }

  const totalPages = doc.numPages
  const pagesToProcess = Math.min(totalPages, limits.maxPdfPages)
  const truncatedPages = totalPages > limits.maxPdfPages
  if (truncatedPages) {
    warnings.push(`Only the first ${limits.maxPdfPages} of ${totalPages} pages were analyzed to keep your browser responsive.`)
  }

  const pages: ExtractedPage[] = []
  let digitalCount = 0
  let ocrCount = 0

  try {
    for (let pageNumber = 1; pageNumber <= pagesToProcess; pageNumber += 1) {
      if (input.signal?.aborted) throw new ExtractionCancelledError()

      const pageStart = performance.now()
      const page = await doc.getPage(pageNumber)

      try {
        input.onProgress?.({
          stage: 'reading-pdf',
          message: `Reading PDF page ${pageNumber} of ${pagesToProcess}…`,
          currentPage: pageNumber,
          totalPages: pagesToProcess,
          ratio: (pageNumber - 0.5) / pagesToProcess,
        })

        const textContent = await page.getTextContent()
        const digitalText = reconstructLinesFromItems(textContent.items as PdfTextItem[])
        const usableDigital = isEmbeddedTextUsable(digitalText, limits.minDigitalTextChars)

        // Extract clickable hyperlink annotations (exact verification URLs, zero OCR error)
        let pageLinks: string[] = []
        try {
          const annotations = (await page.getAnnotations?.({ intent: 'display' })) as Array<{
            subtype?: string
            url?: string
            unsafeUrl?: string
          }> | undefined
          if (Array.isArray(annotations)) {
            const seen = new Set<string>()
            for (const ann of annotations) {
              const rawUrl = (ann?.url ?? ann?.unsafeUrl ?? '').trim()
              if (rawUrl && /^https?:\/\//i.test(rawUrl) && !seen.has(rawUrl)) {
                seen.add(rawUrl)
                pageLinks.push(rawUrl)
              }
            }
          }
        } catch {
          pageLinks = []
        }

        if (usableDigital && !shouldSupplementWithOcr(digitalText)) {
          digitalCount += 1
          pages.push({
            pageNumber,
            text: digitalText,
            method: 'digital',
            links: pageLinks.length > 0 ? pageLinks : undefined,
            durationMs: Math.round(performance.now() - pageStart),
          })
          continue
        }

        // Page lacks usable embedded text -> render selectively and run OCR
        input.onProgress?.({
          stage: 'loading-engine',
          message: `Loading recognition engine for scanned page ${pageNumber}…`,
          currentPage: pageNumber,
          totalPages: pagesToProcess,
        })

        const engine = await input.getOcrEngine()
        if (input.signal?.aborted) throw new ExtractionCancelledError()

        const baseViewport = page.getViewport({ scale: 1 })
        const desiredScale = input.enhanceScan ? 2.5 : 2.0
        const targetDims = computeBoundedImageDimensions(
          baseViewport.width * desiredScale,
          baseViewport.height * desiredScale,
          limits,
        )
        const scale = targetDims.width / Math.max(1, baseViewport.width)
        const viewport = page.getViewport({ scale })

        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(viewport.width))
        canvas.height = Math.max(1, Math.round(viewport.height))
        const ctx = canvas.getContext('2d')

        if (!ctx) {
          releaseCanvas(canvas)
          warnings.push(`Could not render page ${pageNumber} for text recognition.`)
          continue
        }

        try {
          ctx.fillStyle = '#ffffff'
          ctx.fillRect(0, 0, canvas.width, canvas.height)
          await page.render({ canvas, canvasContext: ctx, viewport }).promise

          if (input.enhanceScan) {
            enhanceCanvasContrast(canvas, true)
          }

          // Local native QR detection on already-rendered scanned/hybrid PDF pages
          const qrUrls = await detectQrVerificationUrls(canvas)
          const qrLinks = qrUrls.length > 0 ? qrUrls : undefined

          if (input.signal?.aborted) throw new ExtractionCancelledError()

          input.onProgress?.({
            stage: 'recognizing-text',
            message: `Recognizing text on page ${pageNumber} of ${pagesToProcess}…`,
            currentPage: pageNumber,
            totalPages: pagesToProcess,
          })

          const ocr = await engine.recognize({
            image: canvas,
            language: input.language,
            signal: input.signal,
            onProgress: (ratio) => {
              input.onProgress?.({
                stage: 'recognizing-text',
                message: `Recognizing text on page ${pageNumber} of ${pagesToProcess}…`,
                currentPage: pageNumber,
                totalPages: pagesToProcess,
                ratio,
              })
            },
          })

          const ocrText = normalizeExtractedText(ocr.text)
          const mergedText = usableDigital
            ? normalizeExtractedText(
                Array.from(
                  new Set([
                    ...digitalText.split('\n').map((l) => l.trim()).filter(Boolean),
                    ...ocrText.split('\n').map((l) => l.trim()).filter(Boolean),
                  ]),
                ).join('\n'),
              )
            : ocrText

          if (usableDigital) digitalCount += 1
          ocrCount += 1
          const invScale = 1 / Math.max(0.01, scale)
          const mappedRegions = ocr.regions?.map((r) => ({
            ...r,
            x: Math.round(r.x * invScale),
            y: Math.round(r.y * invScale),
            width: Math.round(r.width * invScale),
            height: Math.round(r.height * invScale),
          }))
          pages.push({
            pageNumber,
            text: mergedText,
            method: 'ocr',
            confidence: ocr.confidence,
            regions: mappedRegions,
            links: pageLinks.length > 0 ? pageLinks : undefined,
            qrLinks,
            durationMs: Math.round(performance.now() - pageStart),
          })
        } finally {
          releaseCanvas(canvas)
        }
      } finally {
        page.cleanup()
      }
    }
  } finally {
    if (task) {
      await task.destroy()
    }
  }

  const method =
    digitalCount > 0 && ocrCount > 0
      ? 'mixed-pdf'
      : ocrCount > 0
        ? 'ocr-pdf'
        : 'digital-pdf'

  return {
    pages,
    totalPages,
    processedPages: pages.length,
    truncatedPages,
    method,
    warnings,
  }
}
