import {
  ExtractionCancelledError,
  type ExtractionLanguageMode,
  type ExtractionRegion,
  type OcrEngine,
  type OcrRecognizeInput,
  type OcrRecognizeResult,
} from './types'
import { normalizeExtractedText } from './ocr-engine'

export const SELF_HOSTED_TESSERACT_PATHS = {
  workerPath: '/ocr/v1/tesseract-worker.min.js',
  corePath: '/ocr/v1/tesseract-core',
  langPath: '/ocr/v1/lang',
} as const

type TesseractWorkerInstance = {
  recognize: (
    image: HTMLCanvasElement | Blob | ImageData,
  ) => Promise<{
    data: {
      text: string
      confidence: number
      lines?: Array<{
        text: string
        confidence: number
        bbox: { x0: number; y0: number; x1: number; y1: number }
      }>
    }
  }>
  terminate: () => Promise<unknown>
}

export class TesseractOcrEngine implements OcrEngine {
  readonly id = 'tesseract-js-self-hosted'
  private worker: TesseractWorkerInstance | null = null
  private loadedLanguage: ExtractionLanguageMode | null = null
  private progressHandler: ((ratio: number, status: string) => void) | null = null

  private async ensureWorker(
    language: ExtractionLanguageMode,
    onProgress?: (ratio: number, status: string) => void,
  ): Promise<TesseractWorkerInstance> {
    this.progressHandler = onProgress ?? null

    if (this.worker && this.loadedLanguage === language) {
      return this.worker
    }

    if (this.worker) {
      await this.terminate()
    }

    const { createWorker } = await import('tesseract.js')

    const worker = await createWorker(language, 1, {
      workerPath: SELF_HOSTED_TESSERACT_PATHS.workerPath,
      corePath: SELF_HOSTED_TESSERACT_PATHS.corePath,
      langPath: SELF_HOSTED_TESSERACT_PATHS.langPath,
      workerBlobURL: false,
      gzip: true,
      cacheMethod: 'write',
      logger: (msg: { status?: string; progress?: number }) => {
        if (this.progressHandler && typeof msg.progress === 'number') {
          this.progressHandler(
            Math.max(0, Math.min(1, msg.progress)),
            msg.status ?? 'recognizing text',
          )
        }
      },
    })

    this.worker = worker as unknown as TesseractWorkerInstance
    this.loadedLanguage = language
    return this.worker
  }

  async recognize(input: OcrRecognizeInput): Promise<OcrRecognizeResult> {
    if (input.signal?.aborted) throw new ExtractionCancelledError()
    const start = performance.now()
    const worker = await this.ensureWorker(input.language, input.onProgress)

    if (input.signal?.aborted) throw new ExtractionCancelledError()

    let cancelled = false
    const onAbort = () => {
      cancelled = true
      void this.terminate()
    }
    input.signal?.addEventListener('abort', onAbort, { once: true })

    try {
      const result = await worker.recognize(input.image)
      if (cancelled || input.signal?.aborted) throw new ExtractionCancelledError()

      const regions: ExtractionRegion[] = (result.data.lines ?? [])
        .filter((line) => line.text?.trim())
        .map((line) => ({
          text: line.text.trim(),
          x: line.bbox.x0,
          y: line.bbox.y0,
          width: Math.max(0, line.bbox.x1 - line.bbox.x0),
          height: Math.max(0, line.bbox.y1 - line.bbox.y0),
          confidence: line.confidence,
        }))

      return {
        text: normalizeExtractedText(result.data.text ?? ''),
        confidence: typeof result.data.confidence === 'number' ? result.data.confidence : undefined,
        regions,
        durationMs: Math.round(performance.now() - start),
      }
    } catch (err) {
      if (cancelled || input.signal?.aborted) {
        throw new ExtractionCancelledError()
      }
      throw err
    } finally {
      this.progressHandler = null
      input.signal?.removeEventListener('abort', onAbort)
    }
  }

  async terminate(): Promise<void> {
    const current = this.worker
    this.worker = null
    this.loadedLanguage = null
    this.progressHandler = null
    if (current) {
      try {
        await current.terminate()
      } catch {
        // Ignore worker termination errors
      }
    }
  }
}
