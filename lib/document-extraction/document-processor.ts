import {
  DEFAULT_EXTRACTION_LIMITS,
  ExtractionCancelledError,
  ExtractionValidationError,
  SUPPORTED_EXTRACTION_MIMES,
  type CertificationExtractionOutput,
  type DocumentExtractionResult,
  type ExtractionLanguageMode,
  type ExtractionLimits,
  type ExtractionProgressEvent,
  type OcrEngine,
} from './types'
import { ocrWorkerManager } from './worker-manager'
import { prepareImageForOcr } from './image-processor'
import { extractPdfDocument } from './pdf-extractor'
import { extractCertificationFields } from './extractors/certification'
import {
  extractAchievementFields,
  type AchievementExtractionOutput,
} from './extractors/achievement'
import {
  extractFacultyDevelopmentFields,
  type FacultyDevelopmentExtractionOutput,
} from './extractors/faculty'
import type { AchievementCategoryConfigLike } from '@/lib/classifications/catalog'
import { normalizeExtractedText } from './ocr-engine'
import { detectQrVerificationUrls } from './qr-extractor'

export interface ProcessDocumentOptions {
  file: File
  language?: ExtractionLanguageMode
  limits?: ExtractionLimits
  signal?: AbortSignal
  onProgress?: (event: ExtractionProgressEvent) => void
  /** Optional bounded contrast/upscale retry for faint or low-contrast image scans. */
  enhanceScan?: boolean
  /** Optional custom OCR engine override for testing or future PaddleOCR integration. */
  ocrEngine?: OcrEngine
}

function validateInputFile(file: File, limits: ExtractionLimits): void {
  if (!file || file.size < 1) {
    throw new ExtractionValidationError('Selected file is empty.')
  }
  if (file.size > limits.maxFileBytes) {
    throw new ExtractionValidationError('File exceeds the 10 MB size limit.')
  }
  if (!SUPPORTED_EXTRACTION_MIMES.has(file.type)) {
    throw new ExtractionValidationError('Only PDF, JPG/JPEG, PNG, and WebP files are supported for reading.')
  }
}

function combineConfidence(confidences: Array<number | undefined>): number | undefined {
  const valid = confidences.filter((c): c is number => typeof c === 'number' && Number.isFinite(c))
  if (valid.length === 0) return undefined
  return Math.round(valid.reduce((acc, n) => acc + n, 0) / valid.length)
}

export async function processDocumentFile(
  options: ProcessDocumentOptions,
): Promise<DocumentExtractionResult> {
  const start = performance.now()
  const limits = options.limits ?? DEFAULT_EXTRACTION_LIMITS
  const language: ExtractionLanguageMode = options.language ?? 'eng'

  validateInputFile(options.file, limits)

  options.onProgress?.({ stage: 'preparing', message: 'Preparing document…' })

  const timeoutController = new AbortController()
  const timeoutId = setTimeout(() => {
    timeoutController.abort()
  }, limits.timeoutMs)

  const combined = new AbortController()
  const forwardAbort = () => combined.abort()
  options.signal?.addEventListener('abort', forwardAbort, { once: true })
  timeoutController.signal.addEventListener('abort', forwardAbort, { once: true })

  const getOcrEngine = async (): Promise<OcrEngine> => {
    if (options.ocrEngine) return options.ocrEngine
    return ocrWorkerManager.getEngine()
  }

  try {
    if (options.file.type === 'application/pdf') {
      const pdf = await extractPdfDocument({
        file: options.file,
        language,
        getOcrEngine,
        limits,
        signal: combined.signal,
        enhanceScan: options.enhanceScan,
        onProgress: options.onProgress,
      })

      const text = normalizeExtractedText(pdf.pages.map((p) => p.text).filter(Boolean).join('\n\n'))
      const confidence = combineConfidence(pdf.pages.map((p) => p.confidence))

      return {
        text,
        pages: pdf.pages,
        method: pdf.method,
        language,
        confidence,
        durationMs: Math.round(performance.now() - start),
        warnings: pdf.warnings,
        mimeType: options.file.type,
        fileName: options.file.name,
        totalPages: pdf.totalPages,
        processedPages: pdf.processedPages,
        truncatedPages: pdf.truncatedPages,
      }
    }

    // Image document path (JPEG / PNG / WebP)
    const prepared = await prepareImageForOcr(options.file, limits, {
      enhanceScan: options.enhanceScan,
    })
    try {
      if (combined.signal.aborted) {
        throw new ExtractionCancelledError(
          timeoutController.signal.aborted
            ? 'Reading took too long. You can retry or enter details manually.'
            : 'Document extraction was cancelled.',
        )
      }

      options.onProgress?.({
        stage: 'loading-engine',
        message: 'Loading recognition engine…',
      })

      const engine = await getOcrEngine()
      if (combined.signal.aborted) throw new ExtractionCancelledError()

      options.onProgress?.({
        stage: 'recognizing-text',
        message: 'Recognizing text…',
        currentPage: 1,
        totalPages: 1,
      })

      const ocr = await engine.recognize({
        image: prepared.canvas,
        language,
        signal: combined.signal,
        onProgress: (ratio) => {
          options.onProgress?.({
            stage: 'recognizing-text',
            message: 'Recognizing text…',
            currentPage: 1,
            totalPages: 1,
            ratio,
          })
        },
      })

      // Optional zero-dependency native QR code detection (strictly local, never auto-navigates)
      const qrUrls = await detectQrVerificationUrls(prepared.canvas)
      const qrLinks = qrUrls.length > 0 ? qrUrls : undefined

      const scaleX = prepared.originalWidth / Math.max(1, prepared.width)
      const scaleY = prepared.originalHeight / Math.max(1, prepared.height)
      const mappedRegions = ocr.regions?.map((r) => ({
        ...r,
        x: Math.round(r.x * scaleX),
        y: Math.round(r.y * scaleY),
        width: Math.round(r.width * scaleX),
        height: Math.round(r.height * scaleY),
      }))

      const warnings: string[] = []
      if (prepared.scaled) {
        warnings.push('Large image was resized temporarily for faster recognition. The original file is preserved.')
      }

      return {
        text: ocr.text,
        pages: [
          {
            pageNumber: 1,
            text: ocr.text,
            method: 'ocr',
            confidence: ocr.confidence,
            regions: mappedRegions,
            qrLinks,
            durationMs: ocr.durationMs,
          },
        ],
        method: 'ocr-image',
        language,
        confidence: ocr.confidence,
        durationMs: Math.round(performance.now() - start),
        warnings,
        mimeType: options.file.type,
        fileName: options.file.name,
        totalPages: 1,
        processedPages: 1,
        truncatedPages: false,
      }
    } finally {
      prepared.cleanup()
    }
  } catch (err) {
    if (timeoutController.signal.aborted && !options.signal?.aborted) {
      throw new ExtractionValidationError(
        'Reading timed out. You can retry with another language or enter details manually.',
      )
    }
    if (err instanceof ExtractionCancelledError || options.signal?.aborted) {
      throw new ExtractionCancelledError()
    }
    throw err
  } finally {
    clearTimeout(timeoutId)
    options.signal?.removeEventListener('abort', forwardAbort)
    timeoutController.signal.removeEventListener('abort', forwardAbort)
  }
}

export async function extractCertificationFromFile(
  options: ProcessDocumentOptions,
): Promise<CertificationExtractionOutput> {
  const controller = options.signal ? null : ocrWorkerManager.beginOperation()
  const activeSignal = options.signal ?? controller?.signal

  try {
    const start = performance.now()
    const document = await processDocumentFile({
      ...options,
      signal: activeSignal,
    })

    options.onProgress?.({
      stage: 'identifying-fields',
      message: 'Identifying certificate details…',
    })

    const fields = extractCertificationFields(document)

    options.onProgress?.({
      stage: 'ready',
      message: 'Ready for review',
      ratio: 1,
    })

    return {
      document,
      fields,
      processingMs: Math.round(performance.now() - start),
    }
  } finally {
    if (controller) {
      ocrWorkerManager.endOperation(controller)
    }
  }
}

export async function extractAchievementFromFile(
  options: ProcessDocumentOptions & {
    categories?: readonly AchievementCategoryConfigLike[]
  },
): Promise<AchievementExtractionOutput> {
  const controller = options.signal ? null : ocrWorkerManager.beginOperation()
  const activeSignal = options.signal ?? controller?.signal

  try {
    const start = performance.now()
    const document = await processDocumentFile({
      ...options,
      signal: activeSignal,
    })

    options.onProgress?.({
      stage: 'identifying-fields',
      message: 'Identifying achievement details…',
    })

    const fields = extractAchievementFields(document, options.categories ?? [])

    options.onProgress?.({
      stage: 'ready',
      message: 'Ready for review',
      ratio: 1,
    })

    return {
      document,
      fields,
      processingMs: Math.round(performance.now() - start),
    }
  } finally {
    if (controller) {
      ocrWorkerManager.endOperation(controller)
    }
  }
}

export async function extractFacultyDevelopmentFromFile(
  options: ProcessDocumentOptions,
): Promise<FacultyDevelopmentExtractionOutput> {
  const controller = options.signal ? null : ocrWorkerManager.beginOperation()
  const activeSignal = options.signal ?? controller?.signal

  try {
    const start = performance.now()
    const document = await processDocumentFile({
      ...options,
      signal: activeSignal,
    })

    options.onProgress?.({
      stage: 'identifying-fields',
      message: 'Identifying program details…',
    })

    const fields = extractFacultyDevelopmentFields(document)

    options.onProgress?.({
      stage: 'ready',
      message: 'Ready for review',
      ratio: 1,
    })

    return {
      document,
      fields,
      processingMs: Math.round(performance.now() - start),
    }
  } finally {
    if (controller) {
      ocrWorkerManager.endOperation(controller)
    }
  }
}
